import { BadRequestException } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AwsIotService } from '../aws/aws-iot.service';
import { MockDataStore } from '../common/store/mock-data.store';
import { ConfigurationSyncStatus } from '../common/types';
import { DevicesService } from '../devices/devices.service';
import { ConfigurationService } from './configuration.service';

describe('ConfigurationService', () => {
  let store: MockDataStore;
  let awsIotService: AwsIotService;
  let devicesService: DevicesService;
  let service: ConfigurationService;

  beforeEach(async () => {
    store = new MockDataStore();
    await store.ready();
    const device = store.devices[0];
    awsIotService = {
      updateDeviceShadow: vi.fn().mockResolvedValue({
        sentToAws: true,
        topic: `iot/dev/devices/${device.deviceId}/config/desired`
      }),
      isConfigured: vi.fn().mockReturnValue({ iotEndpointConfigured: true })
    } as unknown as AwsIotService;
    devicesService = {
      getAuthorizedDevice: vi.fn().mockResolvedValue(device)
    } as unknown as DevicesService;
    service = new ConfigurationService(store, devicesService, awsIotService);
  });

  it('publishes a complete versioned desired configuration and marks it pending after PUBACK', async () => {
    const device = store.devices[0];
    const user = store.users[0];
    const previousVersion = device.configurationVersion;
    const desired = {
      telemetry: { frequencySeconds: 45, enabledMetrics: ['temperature', 'voltage'] },
      diagnostics: {
        logLevel: device.configuration.desired.diagnostics.logLevel,
        maxMessageBytes: 256
      },
      network: { mqttKeepAliveSeconds: 90 },
      firmware: { allowRollback: true }
    };

    const result = await service.update(device.id, desired, {
      sub: user.id,
      email: user.email,
      systemRole: user.systemRole
    });

    expect(awsIotService.updateDeviceShadow).toHaveBeenCalledWith(device.deviceId, {
      deviceId: device.deviceId,
      schemaVersion: 1,
      configVersion: previousVersion + 1,
      configuration: desired
    });
    expect(result).toMatchObject({
      version: previousVersion + 1,
      sync: {
        status: ConfigurationSyncStatus.Pending,
        requestVersion: previousVersion + 1
      },
      delivery: { sentToAws: true }
    });
    expect(store.configurationHistory.at(-1)).toMatchObject({
      deviceId: device.id,
      version: previousVersion + 1,
      desired
    });
  });

  it('does not publish a configuration without enabled telemetry metrics', async () => {
    const device = store.devices[0];
    const user = store.users[0];

    await expect(
      service.update(
        device.id,
        {
          ...device.configuration.desired,
          telemetry: { frequencySeconds: 30, enabledMetrics: [] }
        },
        { sub: user.id, email: user.email, systemRole: user.systemRole }
      )
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(awsIotService.updateDeviceShadow).not.toHaveBeenCalled();
  });
});
