import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { PrismaService } from '../common/prisma/prisma.service';
import { MockDataStore } from '../common/store/mock-data.store';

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
  private timer: NodeJS.Timeout | null = null;
  private lastRetentionRunAt: string | null = null;
  private lastRetentionError: string | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly store: MockDataStore
  ) {}

  onModuleInit() {
    if (!this.retentionEnabled) return;
    this.timer = setInterval(() => {
      void this.runRetention().catch((error) => {
        this.lastRetentionError = error instanceof Error ? error.message : String(error);
        this.logger.error(`Retention failed: ${this.lastRetentionError}`);
      });
    }, this.retentionIntervalMs);
    this.timer.unref();
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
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

  private days(raw: string | undefined, fallback: number) {
    const parsed = Number(raw);
    return Number.isInteger(parsed) && parsed >= 1 && parsed <= 3650 ? parsed : fallback;
  }

  private interval(raw: string | undefined, fallback: number) {
    const parsed = Number(raw);
    return Number.isInteger(parsed) && parsed >= 60_000 ? parsed : fallback;
  }
}
