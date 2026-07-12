import { BadRequestException } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MockDataStore } from '../common/store/mock-data.store';
import {
  ConnectionStatus,
  EventSeverity,
  EventStatus,
  LogLevel
} from '../common/types';
import { RealtimeGateway } from '../messaging/realtime.gateway';
import { IotIngestService } from './iot-ingest.service';

describe('IotIngestService', () => {
  const topicPrefix = 'iot/dev/devices';

  beforeEach(() => {
    process.env.AWS_IOT_TOPIC_PREFIX = topicPrefix;
    process.env.IOT_INGEST_SECRET = '';
  });

  function createService() {
    const store = new MockDataStore();
    const realtime = {
      publish: vi.fn()
    } as unknown as RealtimeGateway;

    return {
      store,
      realtime,
      service: new IotIngestService(store, realtime)
    };
  }

  it('ingests status messages and creates an online device', async () => {
    const { service, store, realtime } = createService();

    const result = await service.ingest({
      topic: `${topicPrefix}/stm32-001/status`,
      payload: {
        ts: 1783281860,
        state: 'online',
        firmwareVersion: '1.0.0'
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
      connectionStatus: ConnectionStatus.Online,
      firmwareVersion: '1.0.0',
      awsIotConnected: true
    });
    expect(realtime.publish).toHaveBeenCalledWith(
      'iot.status',
      expect.objectContaining({
        deviceId: 'stm32-001',
        status: ConnectionStatus.Online
      })
    );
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

  it('ingests alerts as device events', async () => {
    const { service, store, realtime } = createService();
    await store.ready();
    const eventsCount = store.events.length;

    const result = await service.ingest({
      topic: `${topicPrefix}/stm32-alert/alerts`,
      payload: {
        severity: 'warning',
        code: 'VOLTAGE_LOW',
        message: 'Supply voltage below threshold',
        value: 3.05
      }
    });

    const device = store.devices.find((entry) => entry.deviceId === 'stm32-alert')!;
    const event = store.events[eventsCount];

    expect(result).toMatchObject({
      accepted: true,
      type: 'alert',
      deviceId: 'stm32-alert',
      severity: EventSeverity.Warning
    });
    expect(event).toMatchObject({
      deviceId: device.id,
      severity: EventSeverity.Warning,
      code: 'VOLTAGE_LOW',
      status: EventStatus.New
    });
    expect(event.message).toContain('3.05');
    expect(realtime.publish).toHaveBeenCalledWith(
      'iot.alert',
      expect.objectContaining({
        deviceId: 'stm32-alert',
        severity: EventSeverity.Warning
      })
    );
  });

  it('ingests diagnostics logs', async () => {
    const { service, store, realtime } = createService();
    await store.ready();
    const logsCount = store.diagnosticLogs.length;

    const result = await service.ingest({
      topic: `${topicPrefix}/stm32-diagnostic/diagnostics`,
      payload: {
        level: 'debug',
        source: 'mqtt',
        message: 'MQTT heartbeat'
      }
    });

    const device = store.devices.find((entry) => entry.deviceId === 'stm32-diagnostic')!;
    expect(result).toMatchObject({
      accepted: true,
      type: 'diagnostic',
      deviceId: 'stm32-diagnostic'
    });
    expect(store.diagnosticLogs[logsCount]).toMatchObject({
      deviceId: device.id,
      level: LogLevel.Debug,
      message: '[mqtt] MQTT heartbeat'
    });
    expect(realtime.publish).toHaveBeenCalledWith(
      'iot.diagnostic',
      expect.objectContaining({
        deviceId: 'stm32-diagnostic'
      })
    );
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
