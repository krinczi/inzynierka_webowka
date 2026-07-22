import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { AwsIotService } from '../aws/aws-iot.service';
import { PrismaService } from '../common/prisma/prisma.service';
import { MockDataStore } from '../common/store/mock-data.store';
import { SystemRole } from '../common/types';
import { DevicesService } from './devices.service';

describe('DevicesService', () => {
  function createAwsIotServiceMock() {
    return {
      publishCommand: vi.fn()
    } as unknown as AwsIotService;
  }

  function createPrismaMock() {
    return {
      shouldUsePrisma: vi.fn().mockReturnValue(true),
      device: { upsert: vi.fn() },
      command: { upsert: vi.fn() },
      event: { upsert: vi.fn() }
    } as unknown as PrismaService;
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
    const admin = store.users.find((user) => user.email === 'admin@example.com')!;
    const device = store.devices.find((entry) => entry.deviceId === 'stm32h753-prod-001')!;
    const awsIotService = {
      publishCommand: vi.fn().mockResolvedValue({
        sentToAws: true,
        topic: `iot/dev/devices/${device.deviceId}/cmd`,
        payload: { type: 'set_led', value: true }
      })
    } as unknown as AwsIotService;
    const prisma = createPrismaMock();
    const service = new DevicesService(store, awsIotService, prisma);

    const result = await service.sendCommand(
      device.id,
      { type: 'set_led', value: true, commandId: 'cmd-test-1' },
      {
        sub: admin.id,
        email: admin.email,
        systemRole: SystemRole.SystemAdmin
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
        sentToAws: true,
        status: 'SENT'
      })
    ]);
    expect(store.events).toContainEqual(
      expect.objectContaining({
        deviceId: device.id,
        code: 'COMMAND_SENT'
      })
    );
    expect(prisma.command.upsert).toHaveBeenCalledWith(
      expect.objectContaining({ where: { commandId: 'cmd-test-1' } })
    );
    expect(prisma.event.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({ deviceId: device.id, code: 'COMMAND_SENT' })
      })
    );
  });

  it('publishes a validated interaction start command', async () => {
    const store = new MockDataStore();
    await store.ready();
    const admin = store.users.find((user) => user.email === 'admin@example.com')!;
    const device = store.devices.find((entry) => entry.deviceId === 'stm32h753-prod-001')!;
    const awsIotService = {
      publishCommand: vi.fn().mockResolvedValue({
        sentToAws: true,
        topic: `iot/dev/devices/${device.deviceId}/cmd`
      })
    } as unknown as AwsIotService;
    const service = new DevicesService(store, awsIotService);

    await service.sendCommand(
      device.id,
      {
        type: 'interaction.start',
        value: { durationSeconds: 300 },
        commandId: 'interaction-test-1'
      },
      {
        sub: admin.id,
        email: admin.email,
        systemRole: SystemRole.SystemAdmin
      }
    );

    expect(awsIotService.publishCommand).toHaveBeenCalledWith(
      device.deviceId,
      expect.objectContaining({
        commandId: 'interaction-test-1',
        type: 'interaction.start',
        value: { durationSeconds: 300 }
      })
    );
    expect(store.commands).toContainEqual(
      expect.objectContaining({
        commandId: 'interaction-test-1',
        type: 'interaction.start',
        value: { durationSeconds: 300 }
      })
    );
  });

  it('rejects an invalid interaction duration before publishing', async () => {
    const store = new MockDataStore();
    await store.ready();
    const admin = store.users.find((user) => user.email === 'admin@example.com')!;
    const device = store.devices.find((entry) => entry.deviceId === 'stm32h753-prod-001')!;
    const awsIotService = createAwsIotServiceMock();
    const service = new DevicesService(store, awsIotService);

    await expect(
      service.sendCommand(
        device.id,
        { type: 'interaction.start', value: { durationSeconds: 10 } },
        {
          sub: admin.id,
          email: admin.email,
          systemRole: SystemRole.SystemAdmin
        }
      )
    ).rejects.toBeInstanceOf(BadRequestException);

    expect(awsIotService.publishCommand).not.toHaveBeenCalled();
  });

  it('publishes a validated provisioning command with a normalized hardware UID', async () => {
    const store = new MockDataStore();
    await store.ready();
    const admin = store.users.find((user) => user.email === 'admin@example.com')!;
    const device = store.devices.find((entry) => entry.deviceId === 'stm32h753-prod-001')!;
    const awsIotService = {
      publishCommand: vi.fn().mockResolvedValue({
        sentToAws: true,
        topic: `iot/dev/devices/${device.deviceId}/cmd`
      })
    } as unknown as AwsIotService;
    const service = new DevicesService(store, awsIotService);

    await service.sendCommand(
      device.id,
      {
        type: 'provisioning.apply',
        value: {
          activationId: 'activation-test-1',
          hardwareUid: '00112233445566778899aabb'
        },
        commandId: 'provisioning-test-1'
      },
      {
        sub: admin.id,
        email: admin.email,
        systemRole: SystemRole.SystemAdmin
      }
    );

    expect(awsIotService.publishCommand).toHaveBeenCalledWith(
      device.deviceId,
      expect.objectContaining({
        commandId: 'provisioning-test-1',
        type: 'provisioning.apply',
        value: {
          activationId: 'activation-test-1',
          hardwareUid: '00112233445566778899AABB'
        }
      })
    );
  });

  it('rejects interaction commands from an operator', async () => {
    const store = new MockDataStore();
    await store.ready();
    const operator = store.users.find((user) => user.email === 'operator@example.com')!;
    const device = store.devices.find((entry) => entry.deviceId === 'stm32h753-prod-001')!;
    const awsIotService = createAwsIotServiceMock();
    const service = new DevicesService(store, awsIotService);

    await expect(
      service.sendCommand(
        device.id,
        { type: 'interaction.start', value: { durationSeconds: 300 } },
        {
          sub: operator.id,
          email: operator.email,
          systemRole: SystemRole.User
        }
      )
    ).rejects.toBeInstanceOf(ForbiddenException);

    expect(awsIotService.publishCommand).not.toHaveBeenCalled();
  });

  it('rejects a command before publishing when the user has no device assignment', async () => {
    const store = new MockDataStore();
    await store.ready();
    const device = store.devices.find((entry) => entry.deviceId === 'stm32h753-prod-001')!;
    const awsIotService = createAwsIotServiceMock();
    const service = new DevicesService(store, awsIotService);

    await expect(
      service.sendCommand(
        device.id,
        { type: 'set_led', value: true },
        {
          sub: 'unassigned-user',
          email: 'unassigned@example.com',
          systemRole: SystemRole.User
        }
      )
    ).rejects.toBeInstanceOf(ForbiddenException);

    expect(awsIotService.publishCommand).not.toHaveBeenCalled();
  });
});
