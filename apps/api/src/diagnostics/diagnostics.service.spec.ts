import { describe, expect, it, vi } from 'vitest';
import { MockDataStore } from '../common/store/mock-data.store';
import { DeviceAccessRole, LogLevel, SystemRole } from '../common/types';
import { DevicesService } from '../devices/devices.service';
import { DiagnosticsService } from './diagnostics.service';

describe('DiagnosticsService', () => {
  const user = {
    sub: 'admin-1',
    email: 'admin@example.com',
    systemRole: SystemRole.SystemAdmin
  };

  function createService() {
    const device = {
      id: 'device-internal-1',
      debugMode: {
        enabled: false,
        expiresAt: null,
        logLevel: LogLevel.Info
      }
    };
    const devicesService = {
      getAuthorizedDevice: vi.fn().mockResolvedValue(device),
      sendCommand: vi.fn().mockResolvedValue({
        commandId: 'cmd-interaction-1',
        status: 'SENT',
        sentToAws: true,
        topic: 'iot/dev/devices/stm32-001/cmd'
      })
    } as unknown as DevicesService;

    return {
      device,
      devicesService,
      service: new DiagnosticsService(new MockDataStore(), devicesService)
    };
  }

  it('starts interaction mode through the device command flow', async () => {
    const { service, devicesService } = createService();

    const result = await service.setDebugMode(
      'device-internal-1',
      { enabled: true, ttlMinutes: 5 },
      user
    );

    expect(devicesService.getAuthorizedDevice).toHaveBeenCalledWith(
      'device-internal-1',
      user,
      [DeviceAccessRole.Owner, DeviceAccessRole.Technician]
    );
    expect(devicesService.sendCommand).toHaveBeenCalledWith(
      'device-internal-1',
      {
        type: 'interaction.start',
        value: { durationSeconds: 300 }
      },
      user
    );
    expect(result).toMatchObject({
      enabled: false,
      requestedEnabled: true,
      commandId: 'cmd-interaction-1',
      sentToAws: true
    });
  });

  it('stops interaction mode through the device command flow', async () => {
    const { service, devicesService } = createService();

    await service.setDebugMode('device-internal-1', { enabled: false }, user);

    expect(devicesService.sendCommand).toHaveBeenCalledWith(
      'device-internal-1',
      { type: 'interaction.stop', value: true },
      user
    );
  });
});
