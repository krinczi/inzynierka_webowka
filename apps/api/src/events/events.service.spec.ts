import { BadRequestException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { PrismaService } from '../common/prisma/prisma.service';
import { MockDataStore } from '../common/store/mock-data.store';
import { EventStatus, SystemRole } from '../common/types';
import { DevicesService } from '../devices/devices.service';
import { EventsService } from './events.service';

describe('EventsService', () => {
  const user = {
    sub: 'operator-1',
    email: 'operator@example.com',
    systemRole: SystemRole.User
  };

  async function createService(prisma?: PrismaService) {
    const store = new MockDataStore();
    await store.ready();
    const event = store.events.find((entry) => entry.status === EventStatus.New)!;
    const devices = {
      getAuthorizedDevice: vi.fn().mockResolvedValue(store.devices[0]),
      list: vi.fn().mockResolvedValue(store.devices)
    } as unknown as DevicesService;
    return { store, event, service: new EventsService(store, devices, prisma) };
  }

  it('persists an acknowledgement before changing the in-memory event', async () => {
    const update = vi.fn().mockResolvedValue({});
    const createTransition = vi.fn().mockResolvedValue({});
    const prisma = {
      shouldUsePrisma: vi.fn().mockReturnValue(true),
      event: { update },
      eventTransition: { create: createTransition },
      $transaction: vi.fn(async (operations: Promise<unknown>[]) => Promise.all(operations))
    } as unknown as PrismaService;
    const { service, event } = await createService(prisma);

    const result = await service.acknowledge(event.id, user);

    expect(update).toHaveBeenCalledWith({
      where: { id: event.id },
      data: {
        status: EventStatus.Acknowledged,
        acknowledgedByUserId: user.sub,
        acknowledgedAt: expect.any(Date)
      }
    });
    expect(result).toMatchObject({
      status: EventStatus.Acknowledged,
      acknowledgedByUserId: user.sub,
      acknowledgedAt: expect.any(String)
    });
    expect(createTransition).toHaveBeenCalledWith({
      data: expect.objectContaining({
        eventId: event.id,
        fromStatus: EventStatus.New,
        toStatus: EventStatus.Acknowledged,
        actorUserId: user.sub
      })
    });
  });

  it('keeps memory unchanged when persistence fails', async () => {
    const prisma = {
      shouldUsePrisma: vi.fn().mockReturnValue(true),
      event: { update: vi.fn().mockRejectedValue(new Error('database unavailable')) },
      eventTransition: { create: vi.fn().mockResolvedValue({}) },
      $transaction: vi.fn(async (operations: Promise<unknown>[]) => Promise.all(operations))
    } as unknown as PrismaService;
    const { service, event } = await createService(prisma);

    await expect(service.acknowledge(event.id, user)).rejects.toThrow('database unavailable');
    expect(event.status).toBe(EventStatus.New);
    expect(event.acknowledgedAt).toBeUndefined();
  });

  it('does not acknowledge an already resolved event', async () => {
    const { service, event } = await createService();
    event.status = EventStatus.Resolved;

    await expect(service.acknowledge(event.id, user)).rejects.toBeInstanceOf(BadRequestException);
  });

  it('closes an acknowledged event and can reopen it without deleting its audit timestamps', async () => {
    const { service, event } = await createService();
    event.status = EventStatus.Acknowledged;

    const resolved = await service.resolve(event.id, user);
    const resolvedAt = resolved.resolvedAt;
    expect(resolved).toMatchObject({
      status: EventStatus.Resolved,
      resolvedByUserId: user.sub,
      resolvedAt: expect.any(String)
    });

    const reopened = await service.reopen(event.id, user);
    expect(reopened).toMatchObject({
      status: EventStatus.New,
      resolvedAt,
      reopenedByUserId: user.sub,
      reopenedAt: expect.any(String)
    });
    const history = await service.history(event.id, user);
    expect(history.map((entry) => entry.toStatus)).toEqual([
      EventStatus.New,
      EventStatus.Resolved,
      EventStatus.New
    ]);
  });
});
