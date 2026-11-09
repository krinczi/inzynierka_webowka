import { BadRequestException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { PrismaService } from '../common/prisma/prisma.service';
import { MockDataStore } from '../common/store/mock-data.store';
import { ProvisioningStatus, SystemRole } from '../common/types';
import { DevicesService } from '../devices/devices.service';
import { ProvisioningService } from './provisioning.service';

describe('ProvisioningService', () => {
  const user = {
    sub: 'admin-1',
    email: 'admin@example.com',
    systemRole: SystemRole.SystemAdmin
  };
  const hardwareUid = '00112233445566778899AABB';

  async function createService(prisma?: PrismaService) {
    const store = new MockDataStore();
    await store.ready();
    const device = store.devices[0];
    const devicesService = {
      list: vi.fn().mockResolvedValue(store.devices),
      getAuthorizedDevice: vi.fn().mockResolvedValue(device),
      setProvisioningState: vi.fn().mockImplementation(async (_id, status) => {
        device.provisioningStatus = status;
        return device;
      }),
      sendCommand: vi.fn().mockResolvedValue({
        commandId: 'cmd-provisioning-1',
        status: 'SENT',
        sentToAws: true,
        topic: `iot/v1/dev/devices/${device.deviceId}/cmd`
      }),
      sendClaimCommand: vi.fn().mockResolvedValue({
        commandId: 'cmd-provisioning-1',
        status: 'SENT',
        sentToAws: true,
        topic: `iot/v1/dev/devices/${device.deviceId}/cmd`
      })
    } as unknown as DevicesService;

    return {
      store,
      device,
      devicesService,
      service: new ProvisioningService(store, devicesService, prisma)
    };
  }

  it('stores only a hash and exposes the raw token once', async () => {
    const { service, store, device } = await createService();

    const created = await service.createToken({ deviceId: device.id, expiresInMinutes: 10 }, user);

    expect(created.token).toMatch(/^ACT-[A-Z0-9_-]+$/);
    expect(created.tokenHint).toMatch(/^ACT-…[A-Z0-9_-]{4}$/);
    expect(store.provisioningTokens[0]).toMatchObject({
      deviceId: device.id,
      tokenHash: expect.stringMatching(/^[a-f0-9]{64}$/),
      tokenHint: created.tokenHint,
      attempts: 0,
      maxAttempts: 5
    });
    expect(store.provisioningTokens[0]).not.toHaveProperty('token');

    const history = await service.list(user);
    expect(history[0]).not.toHaveProperty('token');
    expect(history[0]).not.toHaveProperty('tokenHash');
  });

  it('persists the token with a database-backed creator identity', async () => {
    const persistedUserId = 'persisted-admin-1';
    const prisma = {
      shouldUsePrisma: vi.fn().mockReturnValue(true),
      user: {
        upsert: vi.fn().mockResolvedValue({ id: persistedUserId })
      },
      provisioningToken: {
        upsert: vi.fn().mockResolvedValue({})
      }
    } as unknown as PrismaService;
    const { service, store, device } = await createService(prisma);
    const admin = store.users.find((entry) => entry.email === user.email)!;
    const databaseUser = {
      sub: admin.id,
      email: admin.email,
      systemRole: admin.systemRole
    };

    await service.createToken({ deviceId: device.id, expiresInMinutes: 10 }, databaseUser);

    expect(prisma.user.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { email: admin.email },
        select: { id: true }
      })
    );
    expect(prisma.provisioningToken.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({ createdByUserId: persistedUserId })
      })
    );
    expect(store.provisioningTokens[0].createdByUserId).toBe(persistedUserId);
  });

  it('publishes activation and keeps the token pending until STM confirms it', async () => {
    const { service, store, device, devicesService } = await createService();
    const created = await service.createToken({ deviceId: device.id, expiresInMinutes: 10 }, user);

    const result = await service.activate(
      {
        token: created.token,
        serialNumber: device.serialNumber,
        hardwareUid
      },
      user
    );

    expect(devicesService.sendCommand).toHaveBeenCalledWith(
      device.id,
      {
        type: 'provisioning.apply',
        value: {
          activationId: store.provisioningTokens[0].id,
          hardwareUid
        }
      },
      user
    );
    expect(store.provisioningTokens[0]).toMatchObject({
      attempts: 1,
      activationCommandId: 'cmd-provisioning-1',
      activationStartedAt: expect.any(String),
      consumedAt: null
    });
    expect(result).toMatchObject({
      provisioningStatus: ProvisioningStatus.InProgress,
      commandId: 'cmd-provisioning-1',
      hardwareUid
    });

    await expect(
      service.activate(
        {
          token: created.token,
          serialNumber: device.serialNumber,
          hardwareUid
        },
        user
      )
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('reserves an unassigned device for the activating account until STM confirms it', async () => {
    const { service, store, device, devicesService } = await createService();
    const created = await service.createToken({ deviceId: device.id, expiresInMinutes: 10 }, user);
    store.assignments = store.assignments.filter((assignment) => assignment.deviceId !== device.id);

    const result = await service.activate(
      { token: created.token, serialNumber: device.serialNumber, hardwareUid },
      user
    );

    expect(devicesService.sendClaimCommand).toHaveBeenCalledWith(
      device.id,
      expect.objectContaining({ type: 'provisioning.apply' }),
      user
    );
    expect(store.provisioningTokens[0]).toMatchObject({
      claimedByUserId: user.sub,
      consumedAt: null
    });
    expect(result.ownershipPending).toBe(true);
  });

  it('uses a persistent distributed rate limit in Prisma mode', async () => {
    const upsert = vi.fn().mockResolvedValue({ attempts: 11 });
    const prisma = {
      shouldUsePrisma: vi.fn().mockReturnValue(true),
      user: { upsert: vi.fn().mockResolvedValue({ id: user.sub }) },
      provisioningToken: { upsert: vi.fn().mockResolvedValue({}) },
      provisioningRateLimit: {
        upsert,
        deleteMany: vi.fn().mockResolvedValue({ count: 0 })
      }
    } as unknown as PrismaService;
    const { service, device } = await createService(prisma);
    const created = await service.createToken({ deviceId: device.id, expiresInMinutes: 10 }, user);

    await expect(
      service.activate(
        { token: created.token, serialNumber: device.serialNumber, hardwareUid },
        user
      )
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(upsert).toHaveBeenCalledOnce();
  });

  it('applies backoff after an identity mismatch', async () => {
    const { service, store, device, devicesService } = await createService();
    const created = await service.createToken({ deviceId: device.id, expiresInMinutes: 10 }, user);

    await expect(
      service.activate(
        {
          token: created.token,
          serialNumber: 'WRONG-SERIAL',
          hardwareUid
        },
        user
      )
    ).rejects.toBeInstanceOf(BadRequestException);

    expect(store.provisioningTokens[0]).toMatchObject({
      attempts: 1,
      consumedAt: null,
      nextAttemptAt: expect.any(String)
    });
    expect(devicesService.sendCommand).not.toHaveBeenCalled();
  });

  it('revokes an unused token and rejects its later activation', async () => {
    const { service, store, device } = await createService();
    const created = await service.createToken({ deviceId: device.id, expiresInMinutes: 10 }, user);

    await expect(service.revokeToken(created.id, user)).resolves.toMatchObject({
      id: created.id,
      revokedAt: expect.any(String),
      revokedByUserId: user.sub
    });
    expect(store.provisioningTokens[0].revokedAt).toEqual(expect.any(String));
    await expect(
      service.activate(
        { token: created.token, serialNumber: device.serialNumber, hardwareUid },
        user
      )
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});
