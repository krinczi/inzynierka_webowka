import { Injectable } from '@nestjs/common';
import { MockDataStore } from '../common/store/mock-data.store';
import { DeviceAccessRole, SessionUser } from '../common/types';
import { DevicesService } from '../devices/devices.service';
import { DebugModeDto } from './dto/debug-mode.dto';
import { DiagnosticLogFilterDto } from './dto/diagnostic-log-filter.dto';

@Injectable()
export class DiagnosticsService {
  constructor(
    private readonly store: MockDataStore,
    private readonly devicesService: DevicesService
  ) {}

  async logs(user: SessionUser, filter: DiagnosticLogFilterDto) {
    await this.store.ready();
    const devices = filter.deviceId
      ? [await this.devicesService.getAuthorizedDevice(filter.deviceId, user)]
      : await this.devicesService.list(user);
    const allowed = new Set(devices.map((device) => device.id));
    const fromTime = filter.from ? new Date(filter.from).getTime() : Number.NEGATIVE_INFINITY;
    const toTime = filter.to ? new Date(filter.to).getTime() : Number.POSITIVE_INFINITY;

    return this.store.diagnosticLogs
      .filter((entry) => allowed.has(entry.deviceId))
      .filter((entry) => !filter.level || entry.level === filter.level)
      .filter((entry) => {
        const time = new Date(entry.createdAt).getTime();
        return time >= fromTime && time <= toTime;
      })
      .sort((left, right) => right.createdAt.localeCompare(left.createdAt))
      .slice(0, filter.limit ?? 200);
  }

  async debugStatus(deviceId: string, user: SessionUser) {
    const device = await this.devicesService.getAuthorizedDevice(deviceId, user);
    return device.debugMode;
  }

  async setDebugMode(deviceId: string, dto: DebugModeDto, user: SessionUser) {
    const device = await this.devicesService.getAuthorizedDevice(deviceId, user, [
      DeviceAccessRole.Owner,
      DeviceAccessRole.Technician
    ]);
    const now = new Date();
    device.debugMode = {
      enabled: dto.enabled,
      expiresAt: dto.enabled
        ? new Date(now.getTime() + (dto.ttlMinutes ?? 30) * 60_000).toISOString()
        : null,
      logLevel: dto.logLevel ?? device.debugMode.logLevel
    };
    device.configuration.desired.diagnostics.logLevel = dto.logLevel ?? device.debugMode.logLevel;
    device.updatedAt = now.toISOString();
    return device.debugMode;
  }
}
