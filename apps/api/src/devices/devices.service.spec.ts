import { describe, expect, it, vi } from 'vitest';
import { AwsIotService } from '../aws/aws-iot.service';
import { MockDataStore } from '../common/store/mock-data.store';
import { SystemRole } from '../common/types';
import { DevicesService } from './devices.service';

describe('DevicesService', () => {
  function createAwsIotServiceMock() {
    return {
      publishCommand: vi.fn()
    } as unknown as AwsIotService;
  }

  it('returns devices available for a regular user', async () => {
    const store = new MockDataStore();
    await store.ready();
    const operator = store.users.find((user) => user.email === 'operator@example.com');
    const service = new DevicesService(store, createAwsIotServiceMock());

    const devices = await service.list({
      sub: operator!.id,
      email: operator!.email,
      systemRole: SystemRole.User
    });

    expect(devices).toHaveLength(1);
    expect(devices[0].deviceId).toBe('stm32h753-prod-001');
  });

  it('publishes a device command and stores command history', async () => {
    const store = new MockDataStore();
    await store.ready();
    const operator = store.users.find((user) => user.email === 'operator@example.com')!;
    const device = store.devices.find((entry) => entry.deviceId === 'stm32h753-prod-001')!;
    const awsIotService = {
      publishCommand: vi.fn().mockResolvedValue({
        sentToAws: true,
        topic: `iot/dev/devices/${device.deviceId}/cmd`,
        payload: { type: 'set_led', value: true }
      })
    } as unknown as AwsIotService;
    const service = new DevicesService(store, awsIotService);

    const result = await service.sendCommand(
      device.id,
      { type: 'set_led', value: true, commandId: 'cmd-test-1' },
      {
        sub: operator.id,
        email: operator.email,
        systemRole: SystemRole.User
      }
    );

    expect(awsIotService.publishCommand).toHaveBeenCalledWith(
      device.deviceId,
      expect.objectContaining({
        commandId: 'cmd-test-1',
        type: 'set_led',
        value: true
      })
    );
    expect(result).toMatchObject({
      commandId: 'cmd-test-1',
      deviceId: device.deviceId,
      sentToAws: true,
      topic: `iot/dev/devices/${device.deviceId}/cmd`
    });
    expect(store.commands).toEqual([
      expect.objectContaining({
        commandId: 'cmd-test-1',
        deviceId: device.id,
        type: 'set_led',
        value: true,
        sentToAws: true
      })
    ]);
    expect(store.events).toContainEqual(
      expect.objectContaining({
        deviceId: device.id,
        code: 'COMMAND_SENT'
      })
    );
  });
});
