import { beforeEach, describe, expect, it, vi } from 'vitest';
import { normalizeConfigurationShadowDocument } from '../../../worker/src/configuration-shadow';
import { AwsIotService } from '../aws/aws-iot.service';
import { MockDataStore } from '../common/store/mock-data.store';
import { ConfigurationSyncStatus } from '../common/types';
import { DevicesService } from '../devices/devices.service';
import { IotIngestService } from '../iot-ingest/iot-ingest.service';
import { RealtimeGateway } from '../messaging/realtime.gateway';
import { ConfigurationService } from './configuration.service';

describe('configuration Device Shadow integration', () => {
  const topicPrefix = 'iot/v1/dev/devices';
  const shadowName = 'config';

  beforeEach(() => {
    process.env.AWS_IOT_TOPIC_PREFIX = topicPrefix;
    process.env.IOT_INGEST_SECRET = '';
  });

  it('completes the application desired -> STM reported -> APPLIED flow', async () => {
    const store = new MockDataStore();
    await store.ready();
    const device = store.devices[0];
    const user = store.users[0];
    const previousVersion = device.configurationVersion;
    let publishedDesired: Record<string, unknown> | undefined;

    const awsIotService = {
      updateDeviceShadow: vi.fn(async (deviceId: string, desiredState: Record<string, unknown>) => {
        publishedDesired = desiredState;
        return {
          sentToAws: true,
          topic: `$aws/things/${deviceId}/shadow/name/${shadowName}/update`
        };
      }),
      isConfigured: vi.fn().mockReturnValue({ iotEndpointConfigured: true })
    } as unknown as AwsIotService;
    const devicesService = {
      getAuthorizedDevice: vi.fn().mockResolvedValue(device)
    } as unknown as DevicesService;
    const realtime = {
      publish: vi.fn()
    } as unknown as RealtimeGateway;
    const configurationService = new ConfigurationService(store, devicesService, awsIotService);
    const ingestService = new IotIngestService(store, realtime);
    const desired = {
      ...device.configuration.desired,
      telemetry: {
        ...device.configuration.desired.telemetry,
        frequencySeconds: 45
      }
    };

    const pending = await configurationService.update(
      device.id,
      { ...desired, baseVersion: previousVersion },
      {
        sub: user.id,
        email: user.email,
        systemRole: user.systemRole
      }
    );

    expect(pending.sync).toMatchObject({
      status: ConfigurationSyncStatus.Pending,
      requestVersion: previousVersion + 1
    });
    expect(publishedDesired).toEqual({
      deviceId: device.deviceId,
      schemaVersion: 3,
      configVersion: previousVersion + 1,
      configuration: desired
    });

    const normalized = normalizeConfigurationShadowDocument(
      `$aws/things/${device.deviceId}/shadow/name/${shadowName}/update/documents`,
      {
        current: {
          state: {
            desired: publishedDesired,
            reported: {
              deviceId: device.deviceId,
              schemaVersion: 1,
              requestVersion: previousVersion + 1,
              configVersion: previousVersion + 1,
              status: 'APPLIED',
              message: 'Configuration applied',
              uptimeMs: 12000,
              configuration: desired
            }
          }
        }
      },
      topicPrefix,
      shadowName
    );

    expect(normalized).not.toBeNull();
    const applied = await ingestService.ingest({
      ...normalized!,
      receivedAt: '2026-07-23T19:45:00.000Z'
    });

    expect(applied).toMatchObject({
      accepted: true,
      type: 'config/reported',
      status: ConfigurationSyncStatus.Applied,
      requestVersion: previousVersion + 1,
      reportedVersion: previousVersion + 1
    });
    expect(device.configuration.reported).toEqual(desired);
    expect(device.configurationSync).toMatchObject({
      status: ConfigurationSyncStatus.Applied,
      requestVersion: previousVersion + 1,
      reportedVersion: previousVersion + 1,
      reportedAt: '2026-07-23T19:45:00.000Z'
    });
    expect(realtime.publish).toHaveBeenCalledWith(
      'iot.config.reported',
      expect.objectContaining({
        deviceId: device.deviceId,
        status: ConfigurationSyncStatus.Applied
      })
    );
  });
});
