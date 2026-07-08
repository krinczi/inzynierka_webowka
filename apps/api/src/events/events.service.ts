import { Injectable, NotFoundException } from '@nestjs/common';
import { MockDataStore } from '../common/store/mock-data.store';
import { DeviceAccessRole, EventStatus, SessionUser } from '../common/types';
import { DevicesService } from '../devices/devices.service';
import { EventsFilterDto } from './dto/events-filter.dto';

@Injectable()
export class EventsService {
  constructor(
    private readonly store: MockDataStore,
    private readonly devicesService: DevicesService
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
    event.status = EventStatus.Acknowledged;
    event.acknowledgedByUserId = user.sub;
    event.acknowledgedAt = new Date().toISOString();
    return event;
  }
}
