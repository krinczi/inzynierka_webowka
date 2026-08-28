import { Injectable, Optional } from '@nestjs/common';
import * as argon2 from 'argon2';
import { randomUUID } from 'node:crypto';
import { PrismaService } from '../prisma/prisma.service';
import {
  ConfigurationHistoryRecord,
  ConfigurationSyncStatus,
  ConnectionStatus,
  CommandRecord,
  CommandStatus,
  CredentialRetirementStatus,
  CredentialState,
  DeviceAccessRole,
  DeviceAssignmentRecord,
  DeviceConfiguration,
  DeviceCapabilities,
  DeviceLifecycleStatus,
  DeviceRecord,
  DiagnosticLogRecord,
  EventRecord,
  EventTransitionRecord,
  EventSeverity,
  EventStatus,
  FirmwareIntegrityStatus,
  FirmwareRecord,
  FirmwareReleaseStatus,
  FirmwareStorageStatus,
  JobHistoryRecord,
  JobRecord,
  JobStatus,
  LogLevel,
  ProvisioningStatus,
  ProvisioningTokenRecord,
  SystemRole,
  TelemetryRecord,
  UserRecord
} from '../types';

@Injectable()
export class MockDataStore {
  private readyPromise?: Promise<void>;
  private syncedFromPrisma = false;

  users: UserRecord[] = [];
  devices: DeviceRecord[] = [];
  assignments: DeviceAssignmentRecord[] = [];
  telemetry: TelemetryRecord[] = [];
  events: EventRecord[] = [];
  eventTransitions: EventTransitionRecord[] = [];
  diagnosticLogs: DiagnosticLogRecord[] = [];
  commands: CommandRecord[] = [];
  configurationHistory: ConfigurationHistoryRecord[] = [];
  provisioningTokens: ProvisioningTokenRecord[] = [];
  jobs: JobRecord[] = [];
  jobHistory: JobHistoryRecord[] = [];
  firmware: FirmwareRecord[] = [];

  constructor(@Optional() private readonly prisma?: PrismaService) {}

  async ready() {
    if (!this.readyPromise) {
      this.readyPromise = this.initialize().catch((error: unknown) => {
        /*
         * A transient database/schema failure must not poison the store for
         * the lifetime of the API process.  Allow the next request to retry
         * the complete initialization after the dependency recovers.
         */
        this.readyPromise = undefined;
        this.syncedFromPrisma = false;
        throw error;
      });
    }
    await this.readyPromise;
  }

  private async initialize() {
    const now = new Date();
    const iso = (minutesAgo = 0) => new Date(now.getTime() - minutesAgo * 60_000).toISOString();
    const defaultConfig: DeviceConfiguration = {
      telemetry: {
        frequencySeconds: 30,
        enabledMetrics: ['temperature', 'voltage', 'current', 'signal']
      },
      diagnostics: {
        logLevel: LogLevel.Info,
        maxMessageBytes: 512
      },
      network: {
        mqttKeepAliveSeconds: 60,
        addressingMode: 'DHCP',
        dhcpFallbackEnabled: true,
        ipv4Address: '0.0.0.0',
        subnetMask: '0.0.0.0',
        gateway: '0.0.0.0',
        dnsPrimary: '0.0.0.0',
        dnsSecondary: '0.0.0.0'
      },
      firmware: {
        allowRollback: false
      }
    };

    const adminId = randomUUID();
    const operatorId = randomUUID();
    const deviceAId = randomUUID();
    const deviceBId = randomUUID();
    const jobId = randomUUID();

    this.users = [
      {
        id: adminId,
        email: 'admin@example.com',
        name: 'Administrator',
        passwordHash: await argon2.hash('admin123'),
        systemRole: SystemRole.SystemAdmin,
        createdAt: iso(1440)
      },
      {
        id: operatorId,
        email: 'operator@example.com',
        name: 'Operator',
        passwordHash: await argon2.hash('operator123'),
        systemRole: SystemRole.User,
        createdAt: iso(720)
      }
    ];

    this.devices = [
      {
        id: deviceAId,
        deviceId: 'stm32h753-prod-001',
        serialNumber: 'STM753-2026-0001',
        name: 'Linia testowa A',
        status: DeviceLifecycleStatus.Active,
        connectionStatus: ConnectionStatus.Online,
        lastSeenAt: iso(1),
        firmwareVersion: '1.4.2',
        configurationVersion: 7,
        awsThingName: 'thing-stm32h753-prod-001',
        awsIotConnected: true,
        hardwareUid: null,
        capabilities: null,
        debugMode: {
          enabled: false,
          expiresAt: null,
          logLevel: LogLevel.Info
        },
        currentJobId: jobId,
        provisioningStatus: ProvisioningStatus.Provisioned,
        credentialState: CredentialState.Provisioned,
        credentialStateUpdatedAt: iso(10080),
        activeCertificateId: 'a'.repeat(64),
        candidateCertificateId: null,
        previousCertificateId: null,
        credentialRetirementStatus: CredentialRetirementStatus.None,
        credentialRetirementError: null,
        credentialRetirementUpdatedAt: null,
        credentialRetiredAt: null,
        decommissionedAt: null,
        decommissionReason: null,
        decommissionCloudOnly: false,
        recommissionedAt: null,
        recommissionChallengeHash: null,
        recommissionChallengeExpiresAt: null,
        recommissionChallengeCreatedByUserId: null,
        recommissionChallengeConsumedAt: null,
        configuration: {
          desired: defaultConfig,
          reported: defaultConfig
        },
        configurationSync: {
          status: ConfigurationSyncStatus.Applied,
          requestVersion: 7,
          reportedVersion: 7,
          message: 'Konfiguracja zsynchronizowana.',
          reportedAt: iso(2)
        },
        createdAt: iso(10080),
        updatedAt: iso(2)
      },
      {
        id: deviceBId,
        deviceId: 'stm32h753-field-014',
        serialNumber: 'STM753-2026-0014',
        name: 'Moduł terenowy 14',
        status: DeviceLifecycleStatus.Error,
        connectionStatus: ConnectionStatus.Offline,
        lastSeenAt: iso(180),
        firmwareVersion: '1.3.9',
        configurationVersion: 5,
        awsThingName: 'thing-stm32h753-field-014',
        awsIotConnected: false,
        hardwareUid: null,
        capabilities: null,
        debugMode: {
          enabled: true,
          expiresAt: iso(-45),
          logLevel: LogLevel.Debug
        },
        currentJobId: null,
        provisioningStatus: ProvisioningStatus.Provisioned,
        credentialState: CredentialState.Provisioned,
        credentialStateUpdatedAt: iso(20160),
        activeCertificateId: 'b'.repeat(64),
        candidateCertificateId: null,
        previousCertificateId: null,
        credentialRetirementStatus: CredentialRetirementStatus.None,
        credentialRetirementError: null,
        credentialRetirementUpdatedAt: null,
        credentialRetiredAt: null,
        decommissionedAt: null,
        decommissionReason: null,
        decommissionCloudOnly: false,
        recommissionedAt: null,
        recommissionChallengeHash: null,
        recommissionChallengeExpiresAt: null,
        recommissionChallengeCreatedByUserId: null,
        recommissionChallengeConsumedAt: null,
        configuration: {
          desired: {
            ...defaultConfig,
            telemetry: { ...defaultConfig.telemetry, frequencySeconds: 15 },
            diagnostics: { ...defaultConfig.diagnostics, logLevel: LogLevel.Debug }
          },
          reported: defaultConfig
        },
        configurationSync: {
          status: ConfigurationSyncStatus.Pending,
          requestVersion: 5,
          reportedVersion: 4,
          message: 'Oczekiwanie na potwierdzenie urządzenia.',
          reportedAt: iso(30)
        },
        createdAt: iso(9000),
        updatedAt: iso(30)
      }
    ];

    this.assignments = [
      { userId: adminId, deviceId: deviceAId, role: DeviceAccessRole.Owner, createdAt: iso(10080) },
      { userId: adminId, deviceId: deviceBId, role: DeviceAccessRole.Owner, createdAt: iso(9000) },
      {
        userId: operatorId,
        deviceId: deviceAId,
        role: DeviceAccessRole.Operator,
        createdAt: iso(600)
      }
    ];

    const metrics = ['temperature', 'voltage', 'current', 'signal'];
    for (const device of this.devices) {
      for (let index = 0; index < 48; index += 1) {
        for (const metric of metrics) {
          const base =
            metric === 'temperature'
              ? 35
              : metric === 'voltage'
                ? 24
                : metric === 'current'
                  ? 2
                  : 72;
          const unit =
            metric === 'temperature'
              ? '°C'
              : metric === 'voltage'
                ? 'V'
                : metric === 'current'
                  ? 'A'
                  : '%';
          this.telemetry.push({
            id: randomUUID(),
            deviceId: device.id,
            metric,
            value: Number((base + Math.sin(index / 4) * 3 + Math.random()).toFixed(2)),
            unit,
            recordedAt: iso(index * 10)
          });
        }
      }
    }

    this.events = [
      {
        id: randomUUID(),
        deviceId: deviceBId,
        severity: EventSeverity.Critical,
        code: 'BOOT_RECOVERY',
        message: 'Urządzenie uruchomiło tryb odzyskiwania po przerwanym transferze.',
        status: EventStatus.New,
        createdAt: iso(35)
      },
      {
        id: randomUUID(),
        deviceId: deviceAId,
        severity: EventSeverity.Alarm,
        code: 'TEMP_HIGH',
        message: 'Temperatura przekroczyła próg alarmowy.',
        status: EventStatus.Acknowledged,
        acknowledgedByUserId: adminId,
        acknowledgedAt: iso(18),
        createdAt: iso(20)
      },
      {
        id: randomUUID(),
        deviceId: deviceAId,
        severity: EventSeverity.Info,
        code: 'CONFIG_APPLIED',
        message: 'Konfiguracja została zastosowana przez urządzenie.',
        status: EventStatus.Resolved,
        createdAt: iso(8)
      }
    ];

    this.diagnosticLogs = [
      {
        id: randomUUID(),
        deviceId: deviceBId,
        level: LogLevel.Error,
        message: 'Firmware slot verification failed, retry requested.',
        createdAt: iso(32)
      },
      {
        id: randomUUID(),
        deviceId: deviceBId,
        level: LogLevel.Debug,
        message: 'MQTT reconnect attempt 2/5.',
        createdAt: iso(28)
      },
      {
        id: randomUUID(),
        deviceId: deviceAId,
        level: LogLevel.Info,
        message: 'Shadow desired state received.',
        createdAt: iso(5)
      }
    ];

    this.configurationHistory = this.devices.map((device) => ({
      id: randomUUID(),
      deviceId: device.id,
      version: device.configurationVersion,
      desired: device.configuration.desired,
      changedByUserId: adminId,
      changeReason: 'Konfiguracja początkowa środowiska demonstracyjnego.',
      restoredFromVersion: null,
      createdAt: device.updatedAt
    }));

    this.jobs = [
      {
        id: jobId,
        deviceId: deviceAId,
        type: 'FIRMWARE_UPDATE',
        status: JobStatus.InProgress,
        progressPercent: 64,
        otaPhase: 'DOWNLOADING',
        s3Key: 'firmware/stm32h753/v1/inzynierkastm-v1.ota.bin',
        firmwareVersion: '1',
        checksum: 'sha256:34041a66294cb111571cd9d2069963f05596f0f0cfdcc7da3e146a83b8571e76',
        integrityStatus: FirmwareIntegrityStatus.Pending,
        retryCount: 0,
        createdByUserId: adminId,
        createdAt: iso(12),
        updatedAt: iso(2)
      }
    ];

    this.jobHistory = [
      {
        id: randomUUID(),
        jobId,
        status: JobStatus.Queued,
        message: 'Job utworzony i wysłany do AWS IoT Jobs.',
        createdAt: iso(12)
      },
      {
        id: randomUUID(),
        jobId,
        status: JobStatus.InProgress,
        message: 'Urządzenie pobiera plik z S3.',
        createdAt: iso(6)
      }
    ];

    this.firmware = [
      {
        id: randomUUID(),
        version: '1',
        imageVersion: 1,
        fileName: 'inzynierkastm-v1.ota.bin',
        sizeBytes: 329_980,
        checksum: 'sha256:34041a66294cb111571cd9d2069963f05596f0f0cfdcc7da3e146a83b8571e76',
        payloadChecksum: 'sha256:60583f4daa4505aeca54f3c410828e03cd48a74d26c2e029be81207c0a480162',
        signingKeyFingerprint: 'be183920037d48464c18291a2174776f74420c8c0c1ba764b0de9e35bd7dab67',
        s3Key: 'firmware/stm32h753/v1/inzynierkastm-v1.ota.bin',
        storageStatus: FirmwareStorageStatus.Uploaded,
        releaseStatus: FirmwareReleaseStatus.Active,
        deprecatedAt: null,
        deprecatedByUserId: null,
        createdAt: iso(60)
      }
    ];

    await this.syncFromPrismaOnce();
  }

  private async syncFromPrismaOnce() {
    if (this.syncedFromPrisma || !this.prisma?.shouldUsePrisma()) {
      return;
    }

    this.syncedFromPrisma = true;
    const [
      users,
      devices,
      assignments,
      telemetry,
      events,
      eventTransitions,
      diagnosticLogs,
      commands,
      configurationHistory,
      provisioningTokens,
      jobs,
      jobHistory,
      firmware
    ] = await Promise.all([
      this.prisma.user.findMany(),
      this.prisma.device.findMany(),
      this.prisma.deviceAssignment.findMany(),
      this.prisma.telemetry.findMany({
        orderBy: { recordedAt: 'desc' },
        take: 5_000
      }),
      this.prisma.event.findMany({
        orderBy: { createdAt: 'desc' },
        take: 2_000
      }),
      this.prisma.eventTransition.findMany({
        orderBy: { createdAt: 'desc' },
        take: 5_000
      }),
      this.prisma.diagnosticLog.findMany({
        orderBy: { createdAt: 'desc' },
        take: 500
      }),
      this.prisma.command.findMany({
        orderBy: { requestedAt: 'desc' },
        take: 1_000
      }),
      this.prisma.configurationHistory.findMany({
        orderBy: { createdAt: 'desc' },
        take: 1_000
      }),
      this.prisma.provisioningToken.findMany({
        orderBy: { createdAt: 'desc' },
        take: 1_000
      }),
      this.prisma.job.findMany({
        orderBy: { createdAt: 'desc' },
        take: 1_000
      }),
      this.prisma.jobHistory.findMany({
        orderBy: { createdAt: 'desc' },
        take: 2_000
      }),
      this.prisma.firmware.findMany({
        orderBy: { createdAt: 'desc' },
        take: 500
      })
    ]);

    /*
     * In Prisma mode the database is authoritative. Demo records are useful
     * only for the explicit mock profile; mixing them with persisted rows
     * produces UI devices that cannot be updated in PostgreSQL.
     */
    this.users = [];
    this.devices = [];
    this.assignments = [];
    this.telemetry = [];
    this.events = [];
    this.eventTransitions = [];
    this.diagnosticLogs = [];
    this.commands = [];
    this.configurationHistory = [];
    this.provisioningTokens = [];
    this.jobs = [];
    this.jobHistory = [];
    this.firmware = [];

    this.upsertById(
      this.users,
      users.map((user) => ({
        id: user.id,
        email: user.email,
        name: user.name,
        passwordHash: user.passwordHash,
        refreshTokenHash: user.refreshTokenHash ?? undefined,
        systemRole: user.systemRole as SystemRole,
        createdAt: user.createdAt.toISOString()
      }))
    );

    this.upsertById(
      this.devices,
      devices.map((device) => ({
        id: device.id,
        deviceId: device.deviceId,
        serialNumber: device.serialNumber,
        name: device.name,
        status: device.status as DeviceLifecycleStatus,
        connectionStatus: device.connectionStatus as ConnectionStatus,
        lastSeenAt: this.isoOrNull(device.lastSeenAt),
        firmwareVersion: device.firmwareVersion,
        configurationVersion: device.configurationVersion,
        awsThingName: device.awsThingName,
        awsIotConnected: device.awsIotConnected,
        hardwareUid: device.hardwareUid,
        capabilities:
          device.sensorCapabilities &&
          typeof device.sensorCapabilities === 'object' &&
          !Array.isArray(device.sensorCapabilities)
            ? {
                ...(device.sensorCapabilities as unknown as Omit<DeviceCapabilities, 'updatedAt'>),
                updatedAt:
                  this.isoOrNull(device.capabilitiesUpdatedAt) ?? device.updatedAt.toISOString()
              }
            : null,
        debugMode: {
          enabled: device.debugEnabled,
          expiresAt: this.isoOrNull(device.debugExpiresAt),
          logLevel: device.debugLogLevel as LogLevel
        },
        currentJobId: device.currentJobId,
        provisioningStatus: device.provisioningStatus as ProvisioningStatus,
        credentialState:
          (device.credentialState as CredentialState | undefined) ??
          (device.provisioningStatus === ProvisioningStatus.Provisioned
            ? CredentialState.Provisioned
            : CredentialState.Empty),
        credentialStateUpdatedAt: this.isoOrNull(device.credentialStateUpdatedAt),
        activeCertificateId: device.activeCertificateId ?? null,
        candidateCertificateId: device.candidateCertificateId ?? null,
        previousCertificateId: device.previousCertificateId ?? null,
        credentialRetirementStatus:
          (device.credentialRetirementStatus as CredentialRetirementStatus | undefined) ??
          CredentialRetirementStatus.None,
        credentialRetirementError: device.credentialRetirementError ?? null,
        credentialRetirementUpdatedAt: this.isoOrNull(device.credentialRetirementUpdatedAt),
        credentialRetiredAt: this.isoOrNull(device.credentialRetiredAt),
        decommissionedAt: this.isoOrNull(device.decommissionedAt),
        decommissionReason: device.decommissionReason ?? null,
        decommissionCloudOnly: device.decommissionCloudOnly ?? false,
        recommissionedAt: this.isoOrNull(device.recommissionedAt),
        recommissionChallengeHash: device.recommissionChallengeHash ?? null,
        recommissionChallengeExpiresAt: this.isoOrNull(device.recommissionChallengeExpiresAt),
        recommissionChallengeCreatedByUserId: device.recommissionChallengeCreatedByUserId ?? null,
        recommissionChallengeConsumedAt: this.isoOrNull(device.recommissionChallengeConsumedAt),
        configuration: {
          desired: this.configurationFromValue(device.configurationDesired),
          reported: this.configurationFromValue(device.configurationReported)
        },
        configurationSync: {
          status: this.configurationSyncStatus(device.configurationSyncStatus),
          requestVersion: device.configurationRequestVersion ?? device.configurationVersion,
          reportedVersion: device.configurationReportedVersion ?? 0,
          message: device.configurationSyncMessage ?? null,
          reportedAt: this.isoOrNull(device.configurationReportedAt)
        },
        createdAt: device.createdAt.toISOString(),
        updatedAt: device.updatedAt.toISOString()
      }))
    );

    this.assignments.push(
      ...assignments.map((assignment) => ({
        userId: assignment.userId,
        deviceId: assignment.deviceId,
        role: assignment.role as DeviceAccessRole,
        createdAt: assignment.createdAt.toISOString()
      }))
    );

    this.upsertById(
      this.telemetry,
      telemetry.map((entry) => ({
        id: entry.id,
        deviceId: entry.deviceId,
        metric: entry.metric,
        value: entry.value,
        unit: entry.unit,
        recordedAt: entry.recordedAt.toISOString()
      }))
    );
    this.upsertById(
      this.events,
      events.map((event) => ({
        id: event.id,
        deviceId: event.deviceId,
        severity: event.severity as EventSeverity,
        code: event.code,
        message: event.message,
        status: event.status as EventStatus,
        acknowledgedByUserId: event.acknowledgedByUserId ?? undefined,
        acknowledgedAt: this.isoOrUndefined(event.acknowledgedAt),
        resolvedByUserId: event.resolvedByUserId ?? undefined,
        resolvedAt: this.isoOrUndefined(event.resolvedAt),
        reopenedByUserId: event.reopenedByUserId ?? undefined,
        reopenedAt: this.isoOrUndefined(event.reopenedAt),
        createdAt: event.createdAt.toISOString()
      }))
    );
    this.upsertById(
      this.eventTransitions,
      eventTransitions.map((transition) => ({
        id: transition.id,
        eventId: transition.eventId,
        fromStatus: (transition.fromStatus as EventStatus | null) ?? null,
        toStatus: transition.toStatus as EventStatus,
        actorUserId: transition.actorUserId ?? null,
        createdAt: transition.createdAt.toISOString()
      }))
    );
    this.upsertById(
      this.diagnosticLogs,
      diagnosticLogs.map((log) => ({
        id: log.id,
        deviceId: log.deviceId,
        level: log.level as LogLevel,
        message: log.message,
        createdAt: log.createdAt.toISOString()
      }))
    );
    this.upsertById(
      this.commands,
      commands.map((command) => ({
        id: command.id,
        commandId: command.commandId,
        deviceId: command.deviceId,
        type: command.type,
        value: command.value,
        topic: command.topic,
        sentToAws: command.sentToAws,
        status: command.status as CommandStatus,
        resultMessage: command.resultMessage ?? undefined,
        executedAt: this.isoOrUndefined(command.executedAt),
        requestedByUserId: command.requestedByUserId,
        requestedAt: command.requestedAt.toISOString()
      }))
    );
    this.upsertById(
      this.configurationHistory,
      configurationHistory.map((entry) => ({
        id: entry.id,
        deviceId: entry.deviceId,
        version: entry.version,
        desired: this.configurationFromValue(entry.desired),
        changedByUserId: entry.changedByUserId,
        changeReason: entry.changeReason ?? null,
        restoredFromVersion: entry.restoredFromVersion ?? null,
        createdAt: entry.createdAt.toISOString()
      }))
    );
    this.upsertById(
      this.provisioningTokens,
      provisioningTokens.map((token) => ({
        id: token.id,
        deviceId: token.deviceId,
        tokenHash: token.tokenHash,
        tokenHint: token.tokenHint,
        expiresAt: token.expiresAt.toISOString(),
        maxAttempts: token.maxAttempts,
        attempts: token.attempts,
        lastAttemptAt: this.isoOrNull(token.lastAttemptAt),
        nextAttemptAt: this.isoOrNull(token.nextAttemptAt),
        activationCommandId: token.activationCommandId ?? null,
        activationStartedAt: this.isoOrNull(token.activationStartedAt),
        activationHardwareUid: token.activationHardwareUid ?? null,
        consumedAt: this.isoOrNull(token.consumedAt),
        revokedAt: this.isoOrNull(token.revokedAt),
        revokedByUserId: token.revokedByUserId ?? null,
        revocationCommandId: token.revocationCommandId ?? null,
        revocationStartedAt: this.isoOrNull(token.revocationStartedAt),
        revocationCompletedAt: this.isoOrNull(token.revocationCompletedAt),
        createdByUserId: token.createdByUserId,
        createdAt: token.createdAt.toISOString()
      }))
    );
    this.upsertById(
      this.jobs,
      jobs.map((job) => ({
        id: job.id,
        deviceId: job.deviceId,
        type: job.type as JobRecord['type'],
        status: job.status as JobStatus,
        progressPercent: job.progressPercent,
        firmwareId: job.firmwareId ?? undefined,
        rollbackAuthorized: job.rollbackAuthorized,
        rollbackFromVersion: job.rollbackFromVersion ?? undefined,
        awsJobId: job.awsJobId ?? undefined,
        otaPhase: job.otaPhase ?? undefined,
        s3Key: job.s3Key ?? undefined,
        firmwareVersion: job.firmwareVersion ?? undefined,
        checksum: job.checksum ?? undefined,
        integrityStatus: job.integrityStatus as FirmwareIntegrityStatus,
        retryCount: job.retryCount,
        createdByUserId: job.createdByUserId,
        createdAt: job.createdAt.toISOString(),
        updatedAt: job.updatedAt.toISOString()
      }))
    );
    this.upsertById(
      this.jobHistory,
      jobHistory.map((entry) => ({
        id: entry.id,
        jobId: entry.jobId,
        status: entry.status as JobStatus,
        message: entry.message,
        createdAt: entry.createdAt.toISOString()
      }))
    );
    this.upsertById(
      this.firmware,
      firmware.map((entry) => ({
        id: entry.id,
        version: entry.version,
        imageVersion: (entry.imageVersion ?? Number.parseInt(entry.version, 10)) || 0,
        fileName: entry.fileName,
        sizeBytes: entry.sizeBytes,
        checksum: entry.checksum,
        payloadChecksum: entry.payloadChecksum || 'sha256:legacy-unverified',
        signingKeyFingerprint: entry.signingKeyFingerprint || 'legacy-unverified',
        s3Key: entry.s3Key ?? undefined,
        storageStatus: entry.storageStatus as FirmwareStorageStatus,
        releaseStatus:
          (entry.releaseStatus as FirmwareReleaseStatus | undefined) ??
          FirmwareReleaseStatus.Active,
        deprecatedAt: this.isoOrNull(entry.deprecatedAt),
        deprecatedByUserId: entry.deprecatedByUserId ?? null,
        createdAt: entry.createdAt.toISOString()
      }))
    );
  }

  private defaultConfiguration(): DeviceConfiguration {
    return {
      telemetry: {
        frequencySeconds: 30,
        enabledMetrics: ['temperature', 'voltage', 'current', 'signal', 'humidity']
      },
      diagnostics: {
        logLevel: LogLevel.Info,
        maxMessageBytes: 512
      },
      network: {
        mqttKeepAliveSeconds: 60,
        addressingMode: 'DHCP',
        dhcpFallbackEnabled: true,
        ipv4Address: '0.0.0.0',
        subnetMask: '0.0.0.0',
        gateway: '0.0.0.0',
        dnsPrimary: '0.0.0.0',
        dnsSecondary: '0.0.0.0'
      },
      firmware: {
        allowRollback: false
      }
    };
  }

  private configurationFromValue(value: unknown): DeviceConfiguration {
    const fallback = this.defaultConfiguration();
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      return fallback;
    }

    const candidate = value as Partial<DeviceConfiguration>;
    return {
      telemetry: {
        frequencySeconds:
          typeof candidate.telemetry?.frequencySeconds === 'number'
            ? candidate.telemetry.frequencySeconds
            : fallback.telemetry.frequencySeconds,
        enabledMetrics:
          Array.isArray(candidate.telemetry?.enabledMetrics) &&
          candidate.telemetry.enabledMetrics.every((entry) => typeof entry === 'string')
            ? candidate.telemetry.enabledMetrics
            : fallback.telemetry.enabledMetrics
      },
      diagnostics: {
        logLevel: Object.values(LogLevel).includes(candidate.diagnostics?.logLevel as LogLevel)
          ? (candidate.diagnostics?.logLevel as LogLevel)
          : fallback.diagnostics.logLevel,
        maxMessageBytes:
          typeof candidate.diagnostics?.maxMessageBytes === 'number'
            ? candidate.diagnostics.maxMessageBytes
            : fallback.diagnostics.maxMessageBytes
      },
      network: {
        mqttKeepAliveSeconds:
          typeof candidate.network?.mqttKeepAliveSeconds === 'number'
            ? candidate.network.mqttKeepAliveSeconds
            : fallback.network.mqttKeepAliveSeconds,
        addressingMode: candidate.network?.addressingMode === 'STATIC' ? 'STATIC' : 'DHCP',
        dhcpFallbackEnabled:
          typeof candidate.network?.dhcpFallbackEnabled === 'boolean'
            ? candidate.network.dhcpFallbackEnabled
            : fallback.network.dhcpFallbackEnabled,
        ipv4Address:
          typeof candidate.network?.ipv4Address === 'string'
            ? candidate.network.ipv4Address
            : fallback.network.ipv4Address,
        subnetMask:
          typeof candidate.network?.subnetMask === 'string'
            ? candidate.network.subnetMask
            : fallback.network.subnetMask,
        gateway:
          typeof candidate.network?.gateway === 'string'
            ? candidate.network.gateway
            : fallback.network.gateway,
        dnsPrimary:
          typeof candidate.network?.dnsPrimary === 'string'
            ? candidate.network.dnsPrimary
            : fallback.network.dnsPrimary,
        dnsSecondary:
          typeof candidate.network?.dnsSecondary === 'string'
            ? candidate.network.dnsSecondary
            : fallback.network.dnsSecondary
      },
      firmware: {
        allowRollback:
          typeof candidate.firmware?.allowRollback === 'boolean'
            ? candidate.firmware.allowRollback
            : fallback.firmware.allowRollback
      }
    };
  }

  private configurationSyncStatus(value: unknown): ConfigurationSyncStatus {
    if (value === ConfigurationSyncStatus.Applied) return ConfigurationSyncStatus.Applied;
    if (value === ConfigurationSyncStatus.Rejected) return ConfigurationSyncStatus.Rejected;
    return ConfigurationSyncStatus.Pending;
  }

  private isoOrNull(value: Date | null) {
    return value ? value.toISOString() : null;
  }

  private isoOrUndefined(value: Date | null) {
    return value ? value.toISOString() : undefined;
  }

  private upsertById<T extends { id: string }>(target: T[], entries: T[]) {
    for (const entry of entries) {
      const existingIndex = target.findIndex((item) => item.id === entry.id);
      if (existingIndex >= 0) {
        target[existingIndex] = entry;
      } else {
        target.push(entry);
      }
    }
  }
}
