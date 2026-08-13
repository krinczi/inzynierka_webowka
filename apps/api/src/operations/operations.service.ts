import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { PrismaService } from '../common/prisma/prisma.service';
import { MockDataStore } from '../common/store/mock-data.store';
import {
  CommandStatus,
  ConnectionStatus,
  CredentialRetirementStatus,
  CredentialState,
  DeviceLifecycleStatus,
  ProvisioningStatus,
  SystemRole
} from '../common/types';
import { DevicesService } from '../devices/devices.service';

const DAY_MS = 86_400_000;

@Injectable()
export class OperationsService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(OperationsService.name);
  private readonly startedAt = Date.now();
  private readonly diagnosticRetentionDays = this.days(
    process.env.DIAGNOSTIC_LOG_RETENTION_DAYS,
    30
  );
  private readonly telemetryRetentionDays = this.days(process.env.TELEMETRY_RETENTION_DAYS, 90);
  private readonly retentionIntervalMs = this.interval(
    process.env.RETENTION_INTERVAL_MS,
    21_600_000
  );
  private readonly retentionEnabled = process.env.RETENTION_ENABLED !== 'false';
  private readonly credentialRotationEnabled = process.env.CREDENTIAL_ROTATION_ENABLED === 'true';
  private readonly credentialRetirementEnabled =
    process.env.CREDENTIAL_RETIREMENT_ENABLED === 'true';
  private readonly credentialRotationAgeDays = this.days(
    process.env.CREDENTIAL_ROTATION_AGE_DAYS,
    330
  );
  private readonly credentialMaintenanceIntervalMs = this.interval(
    process.env.CREDENTIAL_MAINTENANCE_INTERVAL_MS,
    DAY_MS
  );
  private readonly credentialRetirementGraceMs = this.interval(
    process.env.CREDENTIAL_RETIREMENT_GRACE_MS,
    3_600_000
  );
  private timer: NodeJS.Timeout | null = null;
  private credentialTimer: NodeJS.Timeout | null = null;
  private credentialMaintenanceRunning = false;
  private lastRetentionRunAt: string | null = null;
  private lastRetentionError: string | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly store: MockDataStore,
    private readonly devicesService?: DevicesService
  ) {}

  onModuleInit() {
    if (this.retentionEnabled) {
      this.timer = setInterval(() => {
        void this.runRetention().catch((error) => {
          this.lastRetentionError = error instanceof Error ? error.message : String(error);
          this.logger.error(`Retention failed: ${this.lastRetentionError}`);
        });
      }, this.retentionIntervalMs);
      this.timer.unref();
    }

    if (this.credentialRotationEnabled || this.credentialRetirementEnabled) {
      void this.runCredentialMaintenance().catch((error) => {
        this.logger.error(
          `Credential maintenance startup failed: ${
            error instanceof Error ? error.message : String(error)
          }`
        );
      });
      this.credentialTimer = setInterval(() => {
        void this.runCredentialMaintenance();
      }, this.credentialMaintenanceIntervalMs);
      this.credentialTimer.unref();
    }
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
    if (this.credentialTimer) clearInterval(this.credentialTimer);
    this.timer = null;
    this.credentialTimer = null;
  }

  health() {
    return {
      status: 'ok' as const,
      service: 'iot-manager-api',
      uptimeSeconds: Math.floor((Date.now() - this.startedAt) / 1000),
      timestamp: new Date().toISOString()
    };
  }

  async readiness() {
    if (!this.prisma.shouldUsePrisma()) {
      return {
        status: 'ready' as const,
        dataMode: 'memory',
        database: 'not-required'
      };
    }

    try {
      await this.prisma.$queryRawUnsafe('SELECT 1');
      return {
        status: 'ready' as const,
        dataMode: 'prisma',
        database: 'available'
      };
    } catch {
      return {
        status: 'not-ready' as const,
        dataMode: 'prisma',
        database: 'unavailable'
      };
    }
  }

  metrics() {
    return {
      uptimeSeconds: Math.floor((Date.now() - this.startedAt) / 1000),
      devices: this.store.devices.length,
      telemetryRecordsInMemory: this.store.telemetry.length,
      diagnosticLogsInMemory: this.store.diagnosticLogs.length,
      eventsInMemory: this.store.events.length,
      retention: {
        enabled: this.retentionEnabled,
        diagnosticDays: this.diagnosticRetentionDays,
        telemetryDays: this.telemetryRetentionDays,
        intervalMs: this.retentionIntervalMs,
        lastRunAt: this.lastRetentionRunAt,
        lastError: this.lastRetentionError
      },
      credentialMaintenance: {
        rotationEnabled: this.credentialRotationEnabled,
        retirementEnabled: this.credentialRetirementEnabled,
        rotationAgeDays: this.credentialRotationAgeDays,
        intervalMs: this.credentialMaintenanceIntervalMs,
        retirementGraceMs: this.credentialRetirementGraceMs
      }
    };
  }

  async runRetention() {
    await this.store.ready();
    const now = Date.now();
    const diagnosticCutoff = new Date(now - this.diagnosticRetentionDays * DAY_MS);
    const telemetryCutoff = new Date(now - this.telemetryRetentionDays * DAY_MS);
    let deletedDiagnostics = 0;
    let deletedTelemetry = 0;

    if (this.prisma.shouldUsePrisma()) {
      const [diagnostics, telemetry] = await Promise.all([
        this.prisma.diagnosticLog.deleteMany({ where: { createdAt: { lt: diagnosticCutoff } } }),
        this.prisma.telemetry.deleteMany({ where: { recordedAt: { lt: telemetryCutoff } } })
      ]);
      deletedDiagnostics = diagnostics.count;
      deletedTelemetry = telemetry.count;
    }

    const diagnosticsBefore = this.store.diagnosticLogs.length;
    const telemetryBefore = this.store.telemetry.length;
    this.store.diagnosticLogs = this.store.diagnosticLogs.filter(
      (entry) => new Date(entry.createdAt) >= diagnosticCutoff
    );
    this.store.telemetry = this.store.telemetry.filter(
      (entry) => new Date(entry.recordedAt) >= telemetryCutoff
    );
    if (!this.prisma.shouldUsePrisma()) {
      deletedDiagnostics = diagnosticsBefore - this.store.diagnosticLogs.length;
      deletedTelemetry = telemetryBefore - this.store.telemetry.length;
    }

    this.lastRetentionRunAt = new Date().toISOString();
    this.lastRetentionError = null;
    return {
      completedAt: this.lastRetentionRunAt,
      deletedDiagnostics,
      deletedTelemetry,
      diagnosticCutoff: diagnosticCutoff.toISOString(),
      telemetryCutoff: telemetryCutoff.toISOString()
    };
  }

  async runCredentialMaintenance(now = new Date()) {
    if (this.credentialMaintenanceRunning || !this.devicesService) {
      return { rotationsRequested: 0, certificatesRetired: 0, skipped: true };
    }

    this.credentialMaintenanceRunning = true;
    let rotationsRequested = 0;
    let certificatesRetired = 0;
    const systemUser = {
      sub: 'system:credential-maintenance',
      email: 'credential-maintenance@local.invalid',
      systemRole: SystemRole.SystemAdmin
    };

    try {
      await this.store.ready();
      const rotationCutoff = now.getTime() - this.credentialRotationAgeDays * DAY_MS;
      const retirementCutoff = now.getTime() - this.credentialRetirementGraceMs;

      for (const device of this.store.devices) {
        try {
          const rotationAlreadySent = this.store.commands.some(
            (command) =>
              command.deviceId === device.id &&
              command.type === 'credentials.rotate' &&
              command.status === CommandStatus.Sent
          );
          const credentialUpdatedAt = device.credentialStateUpdatedAt
            ? Date.parse(device.credentialStateUpdatedAt)
            : Number.NaN;
          const mayRotate =
            this.credentialRotationEnabled &&
            device.status === DeviceLifecycleStatus.Active &&
            device.connectionStatus === ConnectionStatus.Online &&
            device.awsIotConnected &&
            device.provisioningStatus === ProvisioningStatus.Provisioned &&
            device.credentialState === CredentialState.Provisioned &&
            Boolean(device.hardwareUid && device.activeCertificateId) &&
            !device.candidateCertificateId &&
            !device.previousCertificateId &&
            !rotationAlreadySent &&
            Number.isFinite(credentialUpdatedAt) &&
            credentialUpdatedAt <= rotationCutoff;

          if (mayRotate) {
            await this.devicesService.sendCommand(
              device.id,
              {
                type: 'credentials.rotate',
                value: { confirm: true, hardwareUid: device.hardwareUid }
              },
              systemUser
            );
            rotationsRequested++;
            continue;
          }

          const retirementUpdatedAt = device.credentialRetirementUpdatedAt
            ? Date.parse(device.credentialRetirementUpdatedAt)
            : Number.NaN;
          const mayRetire =
            this.credentialRetirementEnabled &&
            device.credentialState === CredentialState.Provisioned &&
            device.credentialRetirementStatus === CredentialRetirementStatus.Pending &&
            Boolean(device.activeCertificateId && device.previousCertificateId) &&
            Number.isFinite(retirementUpdatedAt) &&
            retirementUpdatedAt <= retirementCutoff;

          if (mayRetire) {
            await this.devicesService.retirePreviousCertificate(
              device.id,
              {
                confirm: true,
                activeCertificateId: device.activeCertificateId!,
                previousCertificateId: device.previousCertificateId!
              },
              systemUser
            );
            certificatesRetired++;
          }
        } catch (error) {
          this.logger.error(
            `Credential maintenance failed for ${device.deviceId}: ${
              error instanceof Error ? error.message : String(error)
            }`
          );
        }
      }

      return { rotationsRequested, certificatesRetired, skipped: false };
    } finally {
      this.credentialMaintenanceRunning = false;
    }
  }

  private days(raw: string | undefined, fallback: number) {
    const parsed = Number(raw);
    return Number.isInteger(parsed) && parsed >= 1 && parsed <= 3650 ? parsed : fallback;
  }

  private interval(raw: string | undefined, fallback: number) {
    const parsed = Number(raw);
    return Number.isInteger(parsed) && parsed >= 60_000 ? parsed : fallback;
  }
}
