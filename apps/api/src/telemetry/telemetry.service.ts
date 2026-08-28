import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { MockDataStore } from '../common/store/mock-data.store';
import { DeviceAccessRole, SessionUser } from '../common/types';
import { DevicesService } from '../devices/devices.service';
import { TelemetryFilterDto } from './dto/telemetry-filter.dto';
import { UpdateFrequencyDto } from './dto/update-frequency.dto';

@Injectable()
export class TelemetryService {
  constructor(
    private readonly store: MockDataStore,
    private readonly devicesService: DevicesService
  ) {}

  async latest(user: SessionUser, deviceId?: string) {
    await this.store.ready();
    const devices = deviceId
      ? [await this.devicesService.getAuthorizedDevice(deviceId, user)]
      : await this.devicesService.list(user);
    const allowed = new Set(devices.map((device) => device.id));
    const grouped = new Map<string, (typeof this.store.telemetry)[number]>();

    this.store.telemetry
      .filter((entry) => allowed.has(entry.deviceId))
      .sort((left, right) => right.recordedAt.localeCompare(left.recordedAt))
      .forEach((entry) => {
        const key = `${entry.deviceId}:${entry.metric}`;
        if (!grouped.has(key)) {
          grouped.set(key, entry);
        }
      });

    return Array.from(grouped.values());
  }

  async history(user: SessionUser, filter: TelemetryFilterDto) {
    await this.store.ready();
    const devices = filter.deviceId
      ? [await this.devicesService.getAuthorizedDevice(filter.deviceId, user)]
      : await this.devicesService.list(user);
    const allowed = new Set(devices.map((device) => device.id));
    const fromTime = filter.from ? new Date(filter.from).getTime() : Number.NEGATIVE_INFINITY;
    const toTime = filter.to ? new Date(filter.to).getTime() : Number.POSITIVE_INFINITY;
    const limit = filter.limit ?? 100;

    return this.store.telemetry
      .filter((entry) => allowed.has(entry.deviceId))
      .filter((entry) => !filter.type || entry.metric === filter.type)
      .filter((entry) => {
        const time = new Date(entry.recordedAt).getTime();
        return time >= fromTime && time <= toTime;
      })
      .sort((left, right) => right.recordedAt.localeCompare(left.recordedAt))
      .slice(0, limit);
  }

  async updateFrequency(deviceId: string, dto: UpdateFrequencyDto, user: SessionUser) {
    const device = await this.devicesService.getAuthorizedDevice(deviceId, user, [
      DeviceAccessRole.Owner,
      DeviceAccessRole.Technician,
      DeviceAccessRole.Operator
    ]);
    const desired = {
      ...device.configuration.desired,
      telemetry: {
        ...device.configuration.desired.telemetry,
        frequencySeconds: dto.telemetryFrequencySeconds
      }
    };

    device.configuration.desired = desired;
    device.configurationVersion += 1;
    device.updatedAt = new Date().toISOString();
    this.store.configurationHistory.push({
      id: randomUUID(),
      deviceId: device.id,
      version: device.configurationVersion,
      desired,
      changedByUserId: user.sub,
      changeReason: `Zmiana częstotliwości telemetrii na ${dto.telemetryFrequencySeconds} s.`,
      restoredFromVersion: null,
      createdAt: device.updatedAt
    });

    return device.configuration;
  }
}
