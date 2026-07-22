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
    const commandResult = await this.devicesService.sendCommand(
      device.id,
      dto.enabled
        ? {
            type: 'interaction.start',
            value: { durationSeconds: (dto.ttlMinutes ?? 5) * 60 }
          }
        : { type: 'interaction.stop', value: true },
      user
    );

    return {
      ...device.debugMode,
      requestedEnabled: dto.enabled,
      commandId: commandResult.commandId,
      commandStatus: commandResult.status,
      sentToAws: commandResult.sentToAws,
      topic: commandResult.topic
    };
  }
}
