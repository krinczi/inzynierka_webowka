import { BadRequestException, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { PrismaService } from '../common/prisma/prisma.service';
import { MockDataStore } from '../common/store/mock-data.store';
import { DeviceAccessRole, EventStatus, EventTransitionRecord, SessionUser } from '../common/types';
import { DevicesService } from '../devices/devices.service';
import { EventsFilterDto } from './dto/events-filter.dto';

@Injectable()
export class EventsService {
  constructor(
    private readonly store: MockDataStore,
    private readonly devicesService: DevicesService,
    @Optional() private readonly prisma?: PrismaService
  ) {}

  async list(user: SessionUser, filter: EventsFilterDto) {
    await this.store.ready();
    const devices = filter.deviceId
      ? [await this.devicesService.getAuthorizedDevice(filter.deviceId, user)]
      : await this.devicesService.list(user);
    const allowed = new Set(devices.map((device) => device.id));
    const fromTime = filter.from ? new Date(filter.from).getTime() : Number.NEGATIVE_INFINITY;
    const toTime = filter.to ? new Date(filter.to).getTime() : Number.POSITIVE_INFINITY;

    return this.store.events
      .filter((event) => allowed.has(event.deviceId))
      .filter((event) => !filter.severity || event.severity === filter.severity)
      .filter((event) => !filter.status || event.status === filter.status)
      .filter(
        (event) => !filter.code || event.code.toLowerCase().includes(filter.code.toLowerCase())
      )
      .filter((event) => {
        const time = new Date(event.createdAt).getTime();
        return time >= fromTime && time <= toTime;
      })
      .sort((left, right) => right.createdAt.localeCompare(left.createdAt))
      .slice(0, filter.limit ?? 100);
  }

  async acknowledge(id: string, user: SessionUser) {
    await this.store.ready();
    const event = this.store.events.find((entry) => entry.id === id);
    if (!event) {
      throw new NotFoundException('Zdarzenie nie istnieje.');
    }

    await this.devicesService.getAuthorizedDevice(event.deviceId, user, [
      DeviceAccessRole.Owner,
      DeviceAccessRole.Technician,
      DeviceAccessRole.Operator
    ]);
    if (event.status === EventStatus.Resolved) {
      throw new BadRequestException('Rozwiązane zdarzenie nie wymaga potwierdzenia.');
    }
    if (event.status === EventStatus.Acknowledged) {
      return event;
    }

    const acknowledgedAt = new Date().toISOString();
    const transition = this.newTransition(
      event.id,
      event.status,
      EventStatus.Acknowledged,
      user.sub,
      acknowledgedAt
    );
    if (this.prisma?.shouldUsePrisma()) {
      await this.prisma.$transaction([
        this.prisma.event.update({
          where: { id: event.id },
          data: {
            status: EventStatus.Acknowledged,
            acknowledgedByUserId: user.sub,
            acknowledgedAt: new Date(acknowledgedAt)
          }
        }),
        this.prisma.eventTransition.create({ data: this.transitionData(transition) })
      ]);
    }

    event.status = EventStatus.Acknowledged;
    event.acknowledgedByUserId = user.sub;
    event.acknowledgedAt = acknowledgedAt;
    this.store.eventTransitions.push(transition);
    return event;
  }

  async resolve(id: string, user: SessionUser) {
    const event = await this.authorizedEvent(id, user);
    if (event.status === EventStatus.Resolved) {
      return event;
    }
    if (event.status !== EventStatus.Acknowledged) {
      throw new BadRequestException('Przed zamknięciem zdarzenie musi zostać potwierdzone.');
    }

    const resolvedAt = new Date().toISOString();
    const transition = this.newTransition(
      event.id,
      event.status,
      EventStatus.Resolved,
      user.sub,
      resolvedAt
    );
    if (this.prisma?.shouldUsePrisma()) {
      await this.prisma.$transaction([
        this.prisma.event.update({
          where: { id: event.id },
          data: {
            status: EventStatus.Resolved,
            resolvedByUserId: user.sub,
            resolvedAt: new Date(resolvedAt)
          }
        }),
        this.prisma.eventTransition.create({ data: this.transitionData(transition) })
      ]);
    }
    event.status = EventStatus.Resolved;
    event.resolvedByUserId = user.sub;
    event.resolvedAt = resolvedAt;
    this.store.eventTransitions.push(transition);
    return event;
  }

  async reopen(id: string, user: SessionUser) {
    const event = await this.authorizedEvent(id, user);
    if (event.status !== EventStatus.Resolved) {
      throw new BadRequestException('Ponownie otworzyć można wyłącznie zamknięte zdarzenie.');
    }

    const reopenedAt = new Date().toISOString();
    const transition = this.newTransition(
      event.id,
      event.status,
      EventStatus.New,
      user.sub,
      reopenedAt
    );
    if (this.prisma?.shouldUsePrisma()) {
      await this.prisma.$transaction([
        this.prisma.event.update({
          where: { id: event.id },
          data: {
            status: EventStatus.New,
            reopenedByUserId: user.sub,
            reopenedAt: new Date(reopenedAt)
          }
        }),
        this.prisma.eventTransition.create({ data: this.transitionData(transition) })
      ]);
    }
    event.status = EventStatus.New;
    event.reopenedByUserId = user.sub;
    event.reopenedAt = reopenedAt;
    this.store.eventTransitions.push(transition);
    return event;
  }

  async history(id: string, user: SessionUser) {
    const event = await this.authorizedEvent(id, user);
    return [
      this.newTransition(
        event.id,
        null,
        EventStatus.New,
        null,
        event.createdAt,
        `created-${event.id}`
      ),
      ...this.store.eventTransitions.filter((entry) => entry.eventId === event.id)
    ].sort((left, right) => left.createdAt.localeCompare(right.createdAt));
  }

  private newTransition(
    eventId: string,
    fromStatus: EventStatus | null,
    toStatus: EventStatus,
    actorUserId: string | null,
    createdAt: string,
    id: string = randomUUID()
  ): EventTransitionRecord {
    return { id, eventId, fromStatus, toStatus, actorUserId, createdAt };
  }

  private transitionData(transition: EventTransitionRecord) {
    return {
      id: transition.id,
      eventId: transition.eventId,
      fromStatus: transition.fromStatus,
      toStatus: transition.toStatus,
      actorUserId: transition.actorUserId,
      createdAt: new Date(transition.createdAt)
    };
  }

  private async authorizedEvent(id: string, user: SessionUser) {
    await this.store.ready();
    const event = this.store.events.find((entry) => entry.id === id);
    if (!event) {
      throw new NotFoundException('Zdarzenie nie istnieje.');
    }
    await this.devicesService.getAuthorizedDevice(event.deviceId, user, [
      DeviceAccessRole.Owner,
      DeviceAccessRole.Technician,
      DeviceAccessRole.Operator
    ]);
    return event;
  }
}
