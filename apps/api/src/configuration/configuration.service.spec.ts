import { BadRequestException, NotFoundException } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AwsIotService } from '../aws/aws-iot.service';
import { MockDataStore } from '../common/store/mock-data.store';
import { ConfigurationSyncStatus } from '../common/types';
import { DevicesService } from '../devices/devices.service';
import { PrismaService } from '../common/prisma/prisma.service';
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
        topic: `$aws/things/${device.deviceId}/shadow/name/config/update`
      }),
      isConfigured: vi.fn().mockReturnValue({ iotEndpointConfigured: true })
    } as unknown as AwsIotService;
    devicesService = {
      getAuthorizedDevice: vi.fn().mockResolvedValue(device)
    } as unknown as DevicesService;
    service = new ConfigurationService(store, devicesService, awsIotService);
  });

  it('publishes a complete versioned desired state and marks it pending after PUBACK', async () => {
    const device = store.devices[0];
    const user = store.users[0];
    const previousVersion = device.configurationVersion;
    const desired = {
      telemetry: { frequencySeconds: 45, enabledMetrics: ['temperature', 'voltage'] },
      diagnostics: {
        logLevel: device.configuration.desired.diagnostics.logLevel,
        maxMessageBytes: 256
      },
      network: {
        mqttKeepAliveSeconds: 90,
        addressingMode: 'DHCP' as const,
        dhcpFallbackEnabled: true,
        ipv4Address: '0.0.0.0',
        subnetMask: '0.0.0.0',
        gateway: '0.0.0.0',
        dnsPrimary: '0.0.0.0',
        dnsSecondary: '0.0.0.0'
      },
      firmware: { allowRollback: true }
    };

    const result = await service.update(
      device.id,
      { ...desired, baseVersion: previousVersion },
      {
        sub: user.id,
        email: user.email,
        systemRole: user.systemRole
      }
    );

    expect(awsIotService.updateDeviceShadow).toHaveBeenCalledWith(device.deviceId, {
      deviceId: device.deviceId,
      schemaVersion: 3,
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

  it('does not publish or create a new version for an unchanged configuration', async () => {
    const device = store.devices[0];
    const user = store.users[0];
    const previousVersion = device.configurationVersion;
    const previousHistoryLength = store.configurationHistory.length;

    const result = await service.update(
      device.id,
      {
        ...structuredClone(device.configuration.desired),
        baseVersion: previousVersion
      },
      {
        sub: user.id,
        email: user.email,
        systemRole: user.systemRole
      }
    );

    expect(awsIotService.updateDeviceShadow).not.toHaveBeenCalled();
    expect(device.configurationVersion).toBe(previousVersion);
    expect(store.configurationHistory).toHaveLength(previousHistoryLength);
    expect(result).toMatchObject({
      version: previousVersion,
      delivery: { sentToAws: false, unchanged: true }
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
          baseVersion: device.configurationVersion,
          telemetry: { frequencySeconds: 30, enabledMetrics: [] }
        },
        { sub: user.id, email: user.email, systemRole: user.systemRole }
      )
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(awsIotService.updateDeviceShadow).not.toHaveBeenCalled();
  });

  it('rejects a metric that is absent from the device capability registry', async () => {
    const device = store.devices[0];
    const user = store.users[0];
    device.capabilities = {
      schemaVersion: 1,
      registryVersion: 1,
      maxSlots: 32,
      registeredMask: 1,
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
        }
      ],
      unsupportedDevices: [],
      updatedAt: new Date().toISOString()
    };

    await expect(
      service.update(
        device.id,
        {
          ...device.configuration.desired,
          baseVersion: device.configurationVersion,
          telemetry: { frequencySeconds: 30, enabledMetrics: ['pressure'] }
        },
        { sub: user.id, email: user.email, systemRole: user.systemRole }
      )
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(awsIotService.updateDeviceShadow).not.toHaveBeenCalled();
  });

  it('advances past a newer configuration version reported by the device', async () => {
    const device = store.devices[0];
    const user = store.users[0];
    device.configurationVersion = 1;
    device.configurationSync.requestVersion = 2;
    device.configurationSync.reportedVersion = 3;

    const result = await service.update(
      device.id,
      {
        ...device.configuration.desired,
        baseVersion: 3,
        telemetry: {
          ...device.configuration.desired.telemetry,
          frequencySeconds: 46
        }
      },
      { sub: user.id, email: user.email, systemRole: user.systemRole }
    );

    expect(awsIotService.updateDeviceShadow).toHaveBeenCalledWith(
      device.deviceId,
      expect.objectContaining({ configVersion: 4 })
    );
    expect(result).toMatchObject({
      version: 4,
      sync: {
        status: ConfigurationSyncStatus.Pending,
        requestVersion: 4
      }
    });
  });

  it('rejects an unsafe static network before publishing Device Shadow', async () => {
    const device = store.devices[0];
    const user = store.users[0];

    await expect(
      service.update(
        device.id,
        {
          ...device.configuration.desired,
          baseVersion: device.configurationVersion,
          network: {
            mqttKeepAliveSeconds: 60,
            addressingMode: 'STATIC',
            dhcpFallbackEnabled: true,
            ipv4Address: '192.168.18.222',
            subnetMask: '255.255.255.0',
            gateway: '192.168.19.1',
            dnsPrimary: '1.1.1.1',
            dnsSecondary: '8.8.8.8'
          }
        },
        { sub: user.id, email: user.email, systemRole: user.systemRole }
      )
    ).rejects.toBeInstanceOf(BadRequestException);

    expect(awsIotService.updateDeviceShadow).not.toHaveBeenCalled();
  });

  it('does not publish for an in-memory device missing from the Prisma database', async () => {
    const device = store.devices[0];
    const user = store.users[0];
    const prisma = {
      shouldUsePrisma: vi.fn().mockReturnValue(true),
      device: { findUnique: vi.fn().mockResolvedValue(null) }
    } as unknown as PrismaService;
    service = new ConfigurationService(store, devicesService, awsIotService, prisma);

    await expect(
      service.update(
        device.id,
        { ...device.configuration.desired, baseVersion: device.configurationVersion },
        {
          sub: user.id,
          email: user.email,
          systemRole: user.systemRole
        }
      )
    ).rejects.toBeInstanceOf(NotFoundException);

    expect(awsIotService.updateDeviceShadow).not.toHaveBeenCalled();
  });
});
