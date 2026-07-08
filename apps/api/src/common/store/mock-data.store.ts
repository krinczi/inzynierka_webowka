import { Injectable } from '@nestjs/common';
import * as argon2 from 'argon2';
import { randomUUID } from 'node:crypto';
import {
  ConfigurationHistoryRecord,
  ConnectionStatus,
  DeviceAccessRole,
  DeviceAssignmentRecord,
  DeviceConfiguration,
  DeviceLifecycleStatus,
  DeviceRecord,
  DiagnosticLogRecord,
  EventRecord,
  EventSeverity,
  EventStatus,
  FirmwareIntegrityStatus,
  FirmwareRecord,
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
  private seeded = false;

  users: UserRecord[] = [];
  devices: DeviceRecord[] = [];
  assignments: DeviceAssignmentRecord[] = [];
  telemetry: TelemetryRecord[] = [];
  events: EventRecord[] = [];
  diagnosticLogs: DiagnosticLogRecord[] = [];
  configurationHistory: ConfigurationHistoryRecord[] = [];
  provisioningTokens: ProvisioningTokenRecord[] = [];
  jobs: JobRecord[] = [];
  jobHistory: JobHistoryRecord[] = [];
  firmware: FirmwareRecord[] = [];

  async ready() {
    if (this.seeded) {
      return;
    }

    this.seeded = true;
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
        mqttKeepAliveSeconds: 60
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
        debugMode: {
          enabled: false,
          expiresAt: null,
          logLevel: LogLevel.Info
        },
        currentJobId: jobId,
        provisioningStatus: ProvisioningStatus.Provisioned,
        configuration: {
          desired: defaultConfig,
          reported: defaultConfig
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
        debugMode: {
          enabled: true,
          expiresAt: iso(-45),
          logLevel: LogLevel.Debug
        },
        currentJobId: null,
        provisioningStatus: ProvisioningStatus.Provisioned,
        configuration: {
          desired: {
            ...defaultConfig,
            telemetry: { ...defaultConfig.telemetry, frequencySeconds: 15 },
            diagnostics: { ...defaultConfig.diagnostics, logLevel: LogLevel.Debug }
          },
          reported: defaultConfig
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
      createdAt: device.updatedAt
    }));

    this.jobs = [
      {
        id: jobId,
        deviceId: deviceAId,
        type: 'FIRMWARE_UPDATE',
        status: JobStatus.InProgress,
        progressPercent: 64,
        s3Key: 'firmware/stm32h753/1.4.3.bin',
        firmwareVersion: '1.4.3',
        checksum: 'sha256:2be2d0aa-demo',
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
        version: '1.4.3',
        fileName: 'stm32h753-1.4.3.bin',
        sizeBytes: 2_621_440,
        checksum: 'sha256:2be2d0aa-demo',
        s3Key: 'firmware/stm32h753/1.4.3.bin',
        createdAt: iso(60)
      }
    ];
  }
}
