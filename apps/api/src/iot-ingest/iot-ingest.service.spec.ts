import { BadRequestException } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PrismaService } from '../common/prisma/prisma.service';
import { MockDataStore } from '../common/store/mock-data.store';
import {
  CommandStatus,
  ConfigurationSyncStatus,
  ConnectionStatus,
  CredentialRetirementStatus,
  CredentialState,
  DeviceAccessRole,
  DeviceLifecycleStatus,
  EventSeverity,
  EventStatus,
  LogLevel,
  ProvisioningStatus
} from '../common/types';
import { RealtimeGateway } from '../messaging/realtime.gateway';
import { IotIngestService } from './iot-ingest.service';

describe('IotIngestService', () => {
  const topicPrefix = 'iot/v1/dev/devices';

  beforeEach(() => {
    process.env.AWS_IOT_TOPIC_PREFIX = topicPrefix;
    process.env.IOT_INGEST_SECRET = '';
  });

  function createPrismaMock() {
    return {
      shouldUsePrisma: vi.fn().mockReturnValue(true),
      device: { upsert: vi.fn() },
      telemetry: { createMany: vi.fn() },
      event: { upsert: vi.fn() },
      diagnosticLog: { upsert: vi.fn() },
      command: { updateMany: vi.fn() }
    } as unknown as PrismaService;
  }

  function createService(prisma?: PrismaService) {
    const store = new MockDataStore();
    const realtime = {
      publish: vi.fn()
    } as unknown as RealtimeGateway;

    return {
      store,
      realtime,
      service: new IotIngestService(store, realtime, prisma)
    };
  }

  it('ingests status messages and creates an online device', async () => {
    const { service, store, realtime } = createService();

    const result = await service.ingest({
      topic: `${topicPrefix}/stm32-001/status`,
      payload: {
        ts: 1783281860,
        state: 'online',
        firmwareVersion: '1.0.0',
        interaction: {
          active: true,
          remainingSeconds: 300,
          telemetryIntervalSeconds: 5,
          diagnosticsIntervalSeconds: 10
        },
        provisioning: {
          state: 'UNPROVISIONED',
          credentialState: 'EMPTY',
          hardwareUid: '00112233445566778899AABB'
        }
      }
    });

    const device = store.devices.find((entry) => entry.deviceId === 'stm32-001');
    expect(result).toMatchObject({
      accepted: true,
      type: 'status',
      deviceId: 'stm32-001',
      status: ConnectionStatus.Online
    });
    expect(device).toMatchObject({
      name: 'STM32H753 stm32-001',
      awsThingName: 'stm32-001',
      connectionStatus: ConnectionStatus.Online,
      firmwareVersion: '1.0.0',
      awsIotConnected: true,
      hardwareUid: '00112233445566778899AABB',
      provisioningStatus: ProvisioningStatus.NotStarted,
      credentialState: CredentialState.Empty,
      debugMode: {
        enabled: true,
        expiresAt: expect.any(String),
        logLevel: LogLevel.Debug
      }
    });
    expect(realtime.publish).toHaveBeenCalledWith(
      'iot.status',
      expect.objectContaining({
        deviceId: 'stm32-001',
        status: ConnectionStatus.Online,
        interactionMode: expect.objectContaining({
          enabled: true,
          logLevel: LogLevel.Debug
        }),
        provisioningStatus: ProvisioningStatus.NotStarted,
        credentialState: CredentialState.Empty,
        hardwareUid: '00112233445566778899AABB'
      })
    );
  });

  it('uses the authenticated OTA image version reported by firmware', async () => {
    const { service, store } = createService();

    await service.ingest({
      topic: `${topicPrefix}/stm32-versioned/status`,
      payload: {
        state: 'online',
        firmwareVersion: '12',
        appVersion: '0.1.0',
        provisioning: {
          state: 'UNPROVISIONED',
          credentialState: 'EMPTY',
          hardwareUid: '00112233445566778899AACD'
        }
      }
    });

    expect(
      store.devices.find((entry) => entry.deviceId === 'stm32-versioned')?.firmwareVersion
    ).toBe('12');
  });

  it('tracks the persistent credential rotation state reported by the device', async () => {
    const prisma = createPrismaMock();
    const { service, store, realtime } = createService(prisma);
    await store.ready();
    const device = store.devices.find((entry) => entry.deviceId === 'stm32h753-prod-001')!;
    device.hardwareUid = '00112233445566778899AABB';
    device.activeCertificateId = 'a'.repeat(64);
    const candidateCertificateId = 'c'.repeat(64);

    const result = await service.ingest({
      topic: `${topicPrefix}/${device.deviceId}/status`,
      payload: {
        state: 'online',
        provisioning: {
          state: 'PROVISIONED',
          credentialState: 'ROTATION_VALIDATING',
          certificateId: candidateCertificateId,
          hardwareUid: device.hardwareUid
        }
      },
      receivedAt: '2026-07-15T10:00:05.000Z'
    });

    expect(result).toMatchObject({
      credentialState: CredentialState.RotationValidating,
      credentialStateUpdatedAt: '2026-07-15T10:00:05.000Z'
    });
    expect(device).toMatchObject({
      credentialState: CredentialState.RotationValidating,
      credentialStateUpdatedAt: '2026-07-15T10:00:05.000Z',
      candidateCertificateId
    });
    expect(prisma.device.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        update: expect.objectContaining({
          credentialState: CredentialState.RotationValidating,
          credentialStateUpdatedAt: new Date('2026-07-15T10:00:05.000Z')
        })
      })
    );
    expect(realtime.publish).toHaveBeenCalledWith(
      'iot.status',
      expect.objectContaining({ credentialState: CredentialState.RotationValidating })
    );

    await service.ingest({
      topic: `${topicPrefix}/${device.deviceId}/status`,
      payload: {
        state: 'online',
        provisioning: {
          state: 'PROVISIONED',
          credentialState: 'PROVISIONED',
          certificateId: candidateCertificateId,
          hardwareUid: device.hardwareUid
        }
      },
      receivedAt: '2026-07-15T10:00:40.000Z'
    });

    expect(device).toMatchObject({
      credentialState: CredentialState.Provisioned,
      activeCertificateId: candidateCertificateId,
      candidateCertificateId: null,
      previousCertificateId: 'a'.repeat(64),
      credentialRetirementStatus: CredentialRetirementStatus.Pending,
      credentialRetirementUpdatedAt: '2026-07-15T10:00:40.000Z'
    });
    expect(store.events).toContainEqual(
      expect.objectContaining({ code: 'CREDENTIAL_ROTATION_READY_FOR_RETIREMENT' })
    );
  });

  it('records a safe rollback when the STM32 resumes the previous certificate', async () => {
    const { service, store } = createService();
    await store.ready();
    const device = store.devices.find((entry) => entry.deviceId === 'stm32h753-prod-001')!;
    const activeCertificateId = 'a'.repeat(64);
    device.hardwareUid = '00112233445566778899AABB';
    device.activeCertificateId = activeCertificateId;
    device.candidateCertificateId = 'c'.repeat(64);
    device.credentialState = CredentialState.RotationValidating;

    await service.ingest({
      topic: `${topicPrefix}/${device.deviceId}/status`,
      payload: {
        state: 'online',
        provisioning: {
          state: 'PROVISIONED',
          credentialState: 'PROVISIONED',
          certificateId: activeCertificateId,
          hardwareUid: device.hardwareUid
        }
      },
      receivedAt: '2026-07-15T10:00:40.000Z'
    });

    expect(device).toMatchObject({
      activeCertificateId,
      candidateCertificateId: null,
      previousCertificateId: null,
      credentialRetirementStatus: CredentialRetirementStatus.None
    });
    expect(store.events).toContainEqual(
      expect.objectContaining({ code: 'CREDENTIAL_ROTATION_ROLLED_BACK' })
    );
  });

  it('rejects an invalid certificate id reported in provisioning status', async () => {
    const { service } = createService();

    await expect(
      service.ingest({
        topic: `${topicPrefix}/stm32-invalid-certificate/status`,
        payload: {
          state: 'online',
          provisioning: {
            state: 'PROVISIONED',
            credentialState: 'PROVISIONED',
            certificateId: 'not-an-aws-certificate-id',
            hardwareUid: '00112233445566778899AABB'
          }
        }
      })
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('does not finish an active rotation from a legacy status without credentialState', async () => {
    const { service, store } = createService();
    await store.ready();
    const device = store.devices.find((entry) => entry.deviceId === 'stm32h753-prod-001')!;
    device.hardwareUid = '00112233445566778899AABB';
    device.credentialState = CredentialState.RotationRequested;

    await service.ingest({
      topic: `${topicPrefix}/${device.deviceId}/status`,
      payload: {
        state: 'online',
        provisioning: {
          state: 'PROVISIONED',
          hardwareUid: device.hardwareUid
        }
      }
    });

    expect(device.credentialState).toBe(CredentialState.RotationRequested);
  });

  it('does not reactivate a decommissioned device from a delayed status message', async () => {
    const { service, store, realtime } = createService();
    await store.ready();
    const device = store.devices.find((entry) => entry.deviceId === 'stm32h753-prod-001')!;
    device.status = DeviceLifecycleStatus.Decommissioned;
    device.connectionStatus = ConnectionStatus.Offline;
    device.awsIotConnected = false;

    const result = await service.ingest({
      topic: `${topicPrefix}/${device.deviceId}/status`,
      payload: { state: 'online' }
    });

    expect(result).toMatchObject({
      accepted: true,
      ignored: true,
      reason: 'DEVICE_DECOMMISSIONED'
    });
    expect(device).toMatchObject({
      status: DeviceLifecycleStatus.Decommissioned,
      connectionStatus: ConnectionStatus.Offline,
      awsIotConnected: false
    });
    expect(realtime.publish).not.toHaveBeenCalled();
  });

  it('repairs the legacy synthetic AWS Thing name during ingest', async () => {
    const { service, store } = createService();
    await store.ready();
    const device = store.devices[0];
    device.deviceId = 'stm32-legacy';
    device.awsThingName = 'thing-stm32-legacy';

    await service.ingest({
      topic: `${topicPrefix}/stm32-legacy/status`,
      payload: { state: 'online' }
    });

    expect(device.awsThingName).toBe('stm32-legacy');
  });

  it('ingests telemetry with STM aliases and numeric strings', async () => {
    const { service, store, realtime } = createService();
    await store.ready();
    const telemetryCount = store.telemetry.length;

    const result = await service.ingest({
      topic: `${topicPrefix}/stm32-telemetry/telemetry`,
      payload: {
        ts: 1783281860,
        temp: '24.5 C',
        vbat: '3,30 V',
        humidity: '51%',
        rssi: -62
      }
    });

    const device = store.devices.find((entry) => entry.deviceId === 'stm32-telemetry')!;
    const newTelemetry = store.telemetry.slice(telemetryCount);

    expect(result).toMatchObject({
      accepted: true,
      type: 'telemetry',
      deviceId: 'stm32-telemetry',
      inserted: 4
    });
    expect(newTelemetry).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ deviceId: device.id, metric: 'temperature', value: 24.5 }),
        expect.objectContaining({ deviceId: device.id, metric: 'voltage', value: 3.3 }),
        expect.objectContaining({ deviceId: device.id, metric: 'humidity', value: 51 }),
        expect.objectContaining({ deviceId: device.id, metric: 'signal', value: -62 })
      ])
    );
    expect(device).toMatchObject({
      connectionStatus: ConnectionStatus.Online,
      awsIotConnected: true
    });
    expect(realtime.publish).toHaveBeenCalledWith(
      'iot.telemetry',
      expect.objectContaining({
        deviceId: 'stm32-telemetry',
        inserted: 4
      })
    );
  });

  it('stores a bounded sensor capability registry for a device', async () => {
    const { service, store, realtime } = createService();

    const result = await service.ingest({
      topic: `${topicPrefix}/stm32-capabilities/capabilities`,
      payload: {
        schemaVersion: 1,
        registryVersion: 1,
        maxSlots: 32,
        registeredMask: 35,
        metrics: [
          {
            slot: 0,
            id: 'temperature',
            label: 'MCU temperature',
            unit: 'degC',
            driver: 'stm32h753.internal',
            bus: 'INTERNAL',
            state: 'AVAILABLE',
            minimumMilli: -40000,
            maximumMilli: 150000
          },
          {
            slot: 1,
            id: 'voltage',
            label: 'Supply voltage',
            unit: 'V',
            driver: 'stm32h753.vrefint',
            bus: 'INTERNAL',
            state: 'AVAILABLE',
            minimumMilli: 1800,
            maximumMilli: 3600
          },
          {
            slot: 5,
            id: 'pressure',
            label: 'Pressure',
            unit: 'hPa',
            driver: 'bmp280',
            bus: 'I2C',
            state: 'AVAILABLE',
            minimumMilli: 300000,
            maximumMilli: 1100000
          }
        ],
        unsupportedDevices: []
      }
    });

    const device = store.devices.find((entry) => entry.deviceId === 'stm32-capabilities')!;
    expect(result).toMatchObject({
      accepted: true,
      type: 'capabilities',
      metricCount: 3,
      unsupportedCount: 0
    });
    expect(device.capabilities?.metrics).toContainEqual(
      expect.objectContaining({ slot: 5, id: 'pressure', bus: 'I2C' })
    );
    expect(realtime.publish).toHaveBeenCalledWith(
      'iot.capabilities',
      expect.objectContaining({ deviceId: 'stm32-capabilities', metricCount: 3 })
    );
  });

  it('ingests dynamic telemetry measurements without a hard-coded metric list', async () => {
    const { service, store } = createService();
    await store.ready();
    const telemetryCount = store.telemetry.length;

    const result = await service.ingest({
      topic: `${topicPrefix}/stm32-dynamic/telemetry`,
      payload: {
        schemaVersion: 2,
        measurements: [
          { slot: 5, metric: 'pressure', value: 1007.25, unit: 'hPa', quality: 'GOOD' },
          { slot: 6, metric: 'co2', value: 612, unit: 'ppm', quality: 'STALE' }
        ]
      }
    });

    expect(result).toMatchObject({ type: 'telemetry', inserted: 2 });
    expect(store.telemetry.slice(telemetryCount)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ metric: 'pressure', value: 1007.25, unit: 'hPa' }),
        expect.objectContaining({ metric: 'co2', value: 612, unit: 'ppm' })
      ])
    );
  });

  it('deduplicates a replayed offline sample and preserves its measurement time', async () => {
    const { service, store } = createService();
    await store.ready();
    const telemetryCount = store.telemetry.length;
    const topic = `${topicPrefix}/stm32-offline/telemetry`;
    const payload = {
      schemaVersion: 3,
      sampleId: 'tlm-1234abcd-00000001',
      replayed: true,
      ts: 1_783_281_860,
      measurements: [
        { slot: 0, metric: 'temperature', value: 23.75, unit: 'degC', quality: 'GOOD' },
        { slot: 1, metric: 'voltage', value: 3.3, unit: 'V', quality: 'GOOD' }
      ]
    };

    const first = await service.ingest({
      topic,
      payload,
      receivedAt: '2026-08-13T12:00:00.000Z'
    });
    const second = await service.ingest({
      topic,
      payload,
      receivedAt: '2026-08-13T12:01:00.000Z'
    });

    const device = store.devices.find((entry) => entry.deviceId === 'stm32-offline')!;
    const records = store.telemetry.slice(telemetryCount);
    expect(first).toMatchObject({ accepted: true, duplicate: false, inserted: 2 });
    expect(second).toMatchObject({ accepted: true, duplicate: true, inserted: 0 });
    expect(records).toHaveLength(2);
    expect(records.every((record) => record.recordedAt === '2026-07-05T20:04:20.000Z')).toBe(true);
    expect(device.lastSeenAt).toBe('2026-08-13T12:01:00.000Z');
  });

  it('persists telemetry samples when Prisma mode is enabled', async () => {
    const prisma = createPrismaMock();
    const { service, store, realtime } = createService(prisma);

    await service.ingest({
      topic: `${topicPrefix}/stm32-persisted/telemetry`,
      payload: {
        voltage: 3.3,
        temperature: 24.5
      }
    });

    const device = store.devices.find((entry) => entry.deviceId === 'stm32-persisted')!;
    expect(prisma.device.upsert).toHaveBeenCalledWith(
      expect.objectContaining({ where: { deviceId: device.deviceId } })
    );
    expect(prisma.telemetry.createMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.arrayContaining([
          expect.objectContaining({ metric: 'voltage', value: 3.3, unit: 'V' }),
          expect.objectContaining({ metric: 'temperature', value: 24.5, unit: 'degC' })
        ]),
        skipDuplicates: true
      })
    );
    expect(realtime.publish).toHaveBeenCalledWith(
      'iot.telemetry',
      expect.objectContaining({ deviceId: 'stm32-persisted', inserted: 2 })
    );
  });

  it('reuses the database id when an MQTT device already exists', async () => {
    const prisma = createPrismaMock();
    vi.mocked(prisma.device.upsert).mockImplementation(async (args) => ({
      ...args.create,
      id: 'database-device-id',
      serialNumber: 'DB-SERIAL-001'
    }));
    const { service, store } = createService(prisma);

    await service.ingest({
      topic: `${topicPrefix}/stm32-existing/telemetry`,
      payload: { temperature: 22.5 }
    });

    const device = store.devices.find((entry) => entry.deviceId === 'stm32-existing')!;
    expect(device).toMatchObject({
      id: 'database-device-id',
      serialNumber: 'DB-SERIAL-001'
    });
    expect(store.assignments).not.toContainEqual(
      expect.objectContaining({ deviceId: 'database-device-id' })
    );
    expect(prisma.telemetry.createMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: [expect.objectContaining({ deviceId: 'database-device-id' })]
      })
    );
  });

  it('rejects telemetry without numeric fields', async () => {
    const { service } = createService();

    await expect(
      service.ingest({
        topic: `${topicPrefix}/stm32-bad/telemetry`,
        payload: {
          temperature: 'not-a-number',
          status: 'online'
        }
      })
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects an invalid telemetry sample id instead of bypassing deduplication', async () => {
    const { service } = createService();

    await expect(
      service.ingest({
        topic: `${topicPrefix}/stm32-bad-sample/telemetry`,
        payload: { sampleId: 'invalid sample id', temperature: 21.5 }
      })
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('ingests alerts as device events', async () => {
    const { service, store, realtime } = createService();
    await store.ready();
    const eventsCount = store.events.length;

    const result = await service.ingest({
      topic: `${topicPrefix}/stm32-alert/alerts`,
      payload: {
        schemaVersion: 1,
        eventId: 'evt-test-001',
        severity: 'WARNING',
        code: 'VOLTAGE_LOW',
        message: 'Supply voltage below threshold',
        uptimeMs: 1200,
        configVersion: 2,
        suppressedCount: 3
      }
    });

    const device = store.devices.find((entry) => entry.deviceId === 'stm32-alert')!;
    const event = store.events[eventsCount];

    expect(result).toMatchObject({
      accepted: true,
      duplicate: false,
      type: 'alert',
      deviceId: 'stm32-alert',
      severity: EventSeverity.Warning
    });
    expect(event).toMatchObject({
      deviceId: device.id,
      id: `${device.id}:evt-test-001`,
      severity: EventSeverity.Warning,
      code: 'VOLTAGE_LOW',
      status: EventStatus.New
    });
    expect(event.message).toContain('3 similar events suppressed');
    expect(realtime.publish).toHaveBeenCalledWith(
      'iot.alert',
      expect.objectContaining({
        deviceId: 'stm32-alert',
        severity: EventSeverity.Warning
      })
    );

    const duplicate = await service.ingest({
      topic: `${topicPrefix}/stm32-alert/alerts`,
      payload: {
        schemaVersion: 1,
        eventId: 'evt-test-001',
        severity: 'WARNING',
        code: 'VOLTAGE_LOW',
        message: 'Supply voltage below threshold',
        uptimeMs: 1200,
        configVersion: 2
      }
    });
    expect(duplicate).toMatchObject({ accepted: true, duplicate: true });
    expect(store.events).toHaveLength(eventsCount + 1);
  });

  it('ingests diagnostics logs', async () => {
    const { service, store, realtime } = createService();
    await store.ready();
    const logsCount = store.diagnosticLogs.length;

    const result = await service.ingest({
      topic: `${topicPrefix}/stm32-diagnostic/diagnostics`,
      payload: {
        schemaVersion: 1,
        logId: 'log-test-001',
        level: 'DEBUG',
        source: 'MQTT',
        code: 'MQTT_HEARTBEAT',
        message: 'MQTT heartbeat',
        uptimeMs: 1300,
        configVersion: 2
      }
    });

    const device = store.devices.find((entry) => entry.deviceId === 'stm32-diagnostic')!;
    expect(result).toMatchObject({
      accepted: true,
      duplicate: false,
      type: 'diagnostic',
      deviceId: 'stm32-diagnostic'
    });
    expect(store.diagnosticLogs[logsCount]).toMatchObject({
      deviceId: device.id,
      id: `${device.id}:log-test-001`,
      level: LogLevel.Debug,
      message: '[MQTT/MQTT_HEARTBEAT] MQTT heartbeat'
    });
    expect(realtime.publish).toHaveBeenCalledWith(
      'iot.diagnostic',
      expect.objectContaining({
        deviceId: 'stm32-diagnostic'
      })
    );
  });

  it('uses the canonical database device id before deduplicating events and logs', async () => {
    const prisma = createPrismaMock();
    vi.mocked(prisma.device.upsert).mockImplementation(async (args) => ({
      ...args.create,
      id: 'canonical-device-id',
      serialNumber: 'DB-SERIAL-001'
    }));
    const { service, store } = createService(prisma);
    const deviceId = 'stm32h753zi-dev-01';
    const alert = {
      topic: `${topicPrefix}/${deviceId}/alerts`,
      payload: {
        schemaVersion: 1,
        eventId: 'evt-canonical-001',
        severity: 'WARNING',
        code: 'CANONICAL_ID_TEST',
        message: 'Canonical id alert',
        uptimeMs: 1400,
        configVersion: 2
      }
    };
    const diagnostic = {
      topic: `${topicPrefix}/${deviceId}/diagnostics`,
      payload: {
        schemaVersion: 1,
        logId: 'log-canonical-001',
        level: 'INFO',
        source: 'MQTT',
        code: 'CANONICAL_ID_TEST',
        message: 'Canonical id diagnostic',
        uptimeMs: 1500,
        configVersion: 2
      }
    };

    const firstAlert = await service.ingest(alert);
    const duplicateAlert = await service.ingest(alert);
    const firstDiagnostic = await service.ingest(diagnostic);
    const duplicateDiagnostic = await service.ingest(diagnostic);

    expect(firstAlert).toMatchObject({ accepted: true, duplicate: false });
    expect(duplicateAlert).toMatchObject({ accepted: true, duplicate: true });
    expect(firstDiagnostic).toMatchObject({ accepted: true, duplicate: false });
    expect(duplicateDiagnostic).toMatchObject({ accepted: true, duplicate: true });
    expect(
      store.events.filter((entry) => entry.id === 'canonical-device-id:evt-canonical-001')
    ).toHaveLength(1);
    expect(
      store.diagnosticLogs.filter((entry) => entry.id === 'canonical-device-id:log-canonical-001')
    ).toHaveLength(1);
    expect(prisma.event.upsert).toHaveBeenCalledTimes(1);
    expect(prisma.diagnosticLog.upsert).toHaveBeenCalledTimes(1);
  });

  it('rejects an unversioned alert payload without a stable eventId', async () => {
    const { service } = createService();

    await expect(
      service.ingest({
        topic: `${topicPrefix}/stm32-invalid-alert/alerts`,
        payload: {
          severity: 'WARNING',
          code: 'INVALID_ALERT',
          message: 'Missing versioned envelope'
        }
      })
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('correlates cmd/result with the command sent by the application', async () => {
    const prisma = createPrismaMock();
    const { service, store, realtime } = createService(prisma);
    await store.ready();
    const device = store.devices.find((entry) => entry.deviceId === 'stm32h753-prod-001')!;
    const user = store.users[0];

    store.commands.push({
      id: 'command-record-1',
      commandId: 'cmd-test-result-1',
      deviceId: device.id,
      type: 'set_led',
      value: true,
      topic: `${topicPrefix}/${device.deviceId}/cmd`,
      sentToAws: true,
      status: CommandStatus.Sent,
      requestedByUserId: user.id,
      requestedAt: '2026-07-15T10:00:00.000Z'
    });

    const result = await service.ingest({
      topic: `${topicPrefix}/${device.deviceId}/cmd/result`,
      payload: {
        deviceId: device.deviceId,
        commandId: 'cmd-test-result-1',
        status: 'ACKED',
        message: 'LED switched on'
      },
      receivedAt: '2026-07-15T10:00:01.000Z'
    });

    expect(result).toMatchObject({
      accepted: true,
      type: 'cmd/result',
      commandId: 'cmd-test-result-1',
      status: CommandStatus.Acked,
      commandUpdated: true
    });
    expect(store.commands[0]).toMatchObject({
      status: CommandStatus.Acked,
      resultMessage: 'LED switched on',
      executedAt: '2026-07-15T10:00:01.000Z'
    });
    expect(store.events).toContainEqual(
      expect.objectContaining({ code: 'COMMAND_ACKED', deviceId: device.id })
    );
    expect(realtime.publish).toHaveBeenCalledWith(
      'iot.command.result',
      expect.objectContaining({ commandId: 'cmd-test-result-1', status: CommandStatus.Acked })
    );
  });

  it('does not duplicate the audit event when STM replays a persisted command result', async () => {
    const { service, store } = createService();
    await store.ready();
    const device = store.devices.find((entry) => entry.deviceId === 'stm32h753-prod-001')!;
    const user = store.users[0];
    const commandId = 'cmd-persistent-replay-1';
    store.commands.push({
      id: 'command-persistent-replay-1',
      commandId,
      deviceId: device.id,
      type: 'set_led',
      value: true,
      topic: `${topicPrefix}/${device.deviceId}/cmd`,
      sentToAws: true,
      status: CommandStatus.Sent,
      requestedByUserId: user.id,
      requestedAt: '2026-08-13T12:00:00.000Z'
    });
    const message = {
      topic: `${topicPrefix}/${device.deviceId}/cmd/result`,
      payload: {
        deviceId: device.deviceId,
        commandId,
        status: 'ACKED',
        message: 'LED switched on',
        executedAt: 1_786_622_400
      },
      receivedAt: '2026-08-13T12:00:01.000Z'
    };

    await service.ingest(message);
    await service.ingest({ ...message, receivedAt: '2026-08-13T12:01:00.000Z' });

    expect(
      store.events.filter((event) => event.id.includes(`command-result:${commandId}`))
    ).toHaveLength(1);
  });

  it('marks credential rotation as requested after the STM32 acknowledges the command', async () => {
    const { service, store } = createService();
    await store.ready();
    const device = store.devices.find((entry) => entry.deviceId === 'stm32h753-prod-001')!;
    const user = store.users[0];
    store.commands.push({
      id: 'command-rotation-1',
      commandId: 'cmd-rotation-result-1',
      deviceId: device.id,
      type: 'credentials.rotate',
      value: { confirm: true, hardwareUid: '00112233445566778899AABB' },
      topic: `${topicPrefix}/${device.deviceId}/cmd`,
      sentToAws: true,
      status: CommandStatus.Sent,
      requestedByUserId: user.id,
      requestedAt: '2026-07-15T10:00:00.000Z'
    });

    await service.ingest({
      topic: `${topicPrefix}/${device.deviceId}/cmd/result`,
      payload: {
        deviceId: device.deviceId,
        commandId: 'cmd-rotation-result-1',
        status: 'ACKED',
        message: 'Credential rotation started'
      },
      receivedAt: '2026-07-15T10:00:01.000Z'
    });

    expect(device).toMatchObject({
      credentialState: CredentialState.RotationRequested,
      credentialStateUpdatedAt: '2026-07-15T10:00:01.000Z'
    });
  });

  it('marks provisioning as complete after an acknowledged device command', async () => {
    const { service, store } = createService();
    await store.ready();
    const device = store.devices.find((entry) => entry.deviceId === 'stm32h753-prod-001')!;
    const user = store.users[0];
    store.assignments = store.assignments.filter((assignment) => assignment.deviceId !== device.id);
    device.provisioningStatus = ProvisioningStatus.InProgress;
    store.commands.push({
      id: 'command-provisioning-1',
      commandId: 'cmd-provisioning-result-1',
      deviceId: device.id,
      type: 'provisioning.apply',
      value: { hardwareUid: '00112233445566778899AABB' },
      topic: `${topicPrefix}/${device.deviceId}/cmd`,
      sentToAws: true,
      status: CommandStatus.Sent,
      requestedByUserId: user.id,
      requestedAt: '2026-07-15T10:00:00.000Z'
    });
    store.provisioningTokens.push({
      id: 'activation-1',
      deviceId: device.id,
      tokenHash: 'a'.repeat(64),
      tokenHint: 'ACT-…TEST',
      expiresAt: '2026-07-15T11:00:00.000Z',
      maxAttempts: 5,
      attempts: 1,
      lastAttemptAt: '2026-07-15T09:59:59.000Z',
      nextAttemptAt: null,
      activationCommandId: 'cmd-provisioning-result-1',
      activationStartedAt: '2026-07-15T10:00:00.000Z',
      claimedByUserId: user.id,
      consumedAt: null,
      createdByUserId: user.id,
      createdAt: '2026-07-15T09:55:00.000Z'
    });

    await service.ingest({
      topic: `${topicPrefix}/${device.deviceId}/cmd/result`,
      payload: {
        deviceId: device.deviceId,
        commandId: 'cmd-provisioning-result-1',
        status: 'ACKED',
        message: 'Provisioning applied and persisted'
      },
      receivedAt: '2026-07-15T10:00:01.000Z'
    });

    expect(device.provisioningStatus).toBe(ProvisioningStatus.Provisioned);
    expect(store.provisioningTokens[0]).toMatchObject({
      consumedAt: '2026-07-15T10:00:01.000Z',
      activationCommandId: 'cmd-provisioning-result-1'
    });
    expect(store.assignments).toContainEqual(
      expect.objectContaining({
        deviceId: device.id,
        userId: user.id,
        role: DeviceAccessRole.Owner
      })
    );
  });

  it('releases a provisioning token for retry after STM rejects the command', async () => {
    const { service, store } = createService();
    await store.ready();
    const device = store.devices.find((entry) => entry.deviceId === 'stm32h753-prod-001')!;
    const user = store.users[0];
    device.provisioningStatus = ProvisioningStatus.InProgress;
    store.commands.push({
      id: 'command-provisioning-failed',
      commandId: 'cmd-provisioning-failed',
      deviceId: device.id,
      type: 'provisioning.apply',
      value: { hardwareUid: '00112233445566778899AABB' },
      topic: `${topicPrefix}/${device.deviceId}/cmd`,
      sentToAws: true,
      status: CommandStatus.Sent,
      requestedByUserId: user.id,
      requestedAt: '2026-07-15T10:00:00.000Z'
    });
    store.provisioningTokens.push({
      id: 'activation-failed',
      deviceId: device.id,
      tokenHash: 'b'.repeat(64),
      tokenHint: 'ACT-…FAIL',
      expiresAt: '2026-07-15T11:00:00.000Z',
      maxAttempts: 5,
      attempts: 1,
      lastAttemptAt: '2026-07-15T09:59:59.000Z',
      nextAttemptAt: null,
      activationCommandId: 'cmd-provisioning-failed',
      activationStartedAt: '2026-07-15T10:00:00.000Z',
      claimedByUserId: user.id,
      consumedAt: null,
      createdByUserId: user.id,
      createdAt: '2026-07-15T09:55:00.000Z'
    });

    await service.ingest({
      topic: `${topicPrefix}/${device.deviceId}/cmd/result`,
      payload: {
        deviceId: device.deviceId,
        commandId: 'cmd-provisioning-failed',
        status: 'FAILED',
        message: 'Provisioning rejected'
      },
      receivedAt: '2026-07-15T10:00:01.000Z'
    });

    expect(device.provisioningStatus).toBe(ProvisioningStatus.Failed);
    expect(store.provisioningTokens[0]).toMatchObject({
      consumedAt: null,
      activationCommandId: null,
      activationStartedAt: null,
      claimedByUserId: null,
      nextAttemptAt: expect.any(String)
    });
  });

  it('accepts a versioned reported configuration and marks it as applied', async () => {
    const { service, store, realtime } = createService();
    await store.ready();
    const device = store.devices.find((entry) => entry.deviceId === 'stm32h753-field-014')!;

    const result = await service.ingest({
      topic: `${topicPrefix}/${device.deviceId}/config/reported`,
      payload: {
        deviceId: device.deviceId,
        schemaVersion: 1,
        requestVersion: device.configurationVersion,
        configVersion: device.configurationVersion,
        status: 'APPLIED',
        message: 'Configuration applied',
        uptimeMs: 12000,
        configuration: device.configuration.desired
      },
      receivedAt: '2026-07-16T10:00:00.000Z'
    });

    expect(result).toMatchObject({
      accepted: true,
      type: 'config/reported',
      status: ConfigurationSyncStatus.Applied,
      requestVersion: device.configurationVersion,
      reportedVersion: device.configurationVersion
    });
    expect(device.configuration.reported).toEqual(device.configuration.desired);
    expect(device.configurationSync).toMatchObject({
      status: ConfigurationSyncStatus.Applied,
      reportedAt: '2026-07-16T10:00:00.000Z'
    });
    expect(store.events).toContainEqual(
      expect.objectContaining({ code: 'CONFIG_APPLIED', status: EventStatus.Resolved })
    );
    expect(realtime.publish).toHaveBeenCalledWith(
      'iot.config.reported',
      expect.objectContaining({
        deviceId: device.deviceId,
        status: ConfigurationSyncStatus.Applied
      })
    );
  });

  it('rejects malformed reported configuration payloads', async () => {
    const { service } = createService();

    await expect(
      service.ingest({
        topic: `${topicPrefix}/stm32-invalid-config/config/reported`,
        payload: {
          schemaVersion: 1,
          requestVersion: 2,
          configVersion: 1,
          status: 'APPLIED',
          message: 'Missing configuration object'
        }
      })
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects topics outside configured prefix', async () => {
    const { service } = createService();

    await expect(
      service.ingest({
        topic: 'other/devices/stm32-001/status',
        payload: {
          state: 'online'
        }
      })
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});
