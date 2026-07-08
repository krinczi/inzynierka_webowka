import { Injectable } from '@nestjs/common';
import { MockDataStore } from '../common/store/mock-data.store';
import { ConnectionStatus, EventSeverity, JobStatus, SessionUser } from '../common/types';
import { DevicesService } from '../devices/devices.service';

@Injectable()
export class DashboardService {
  constructor(
    private readonly store: MockDataStore,
    private readonly devicesService: DevicesService
  ) {}

  async summary(user: SessionUser) {
    await this.store.ready();
    const devices = await this.devicesService.list(user);
    const deviceIds = new Set(devices.map((device) => device.id));
    const latestTelemetry = this.store.telemetry
      .filter((entry) => deviceIds.has(entry.deviceId))
      .sort((left, right) => right.recordedAt.localeCompare(left.recordedAt))
      .slice(0, 8);
    const recentEvents = this.store.events
      .filter((entry) => deviceIds.has(entry.deviceId))
      .sort((left, right) => right.createdAt.localeCompare(left.createdAt))
      .slice(0, 6);
    const activeJobs = this.store.jobs
      .filter((job) => deviceIds.has(job.deviceId))
      .filter((job) =>
        [JobStatus.Queued, JobStatus.InProgress, JobStatus.Retrying].includes(job.status)
      );

    return {
      devicesTotal: devices.length,
      devicesActive: devices.filter((device) => device.status === 'ACTIVE').length,
      devicesOffline: devices.filter(
        (device) => device.connectionStatus === ConnectionStatus.Offline
      ).length,
      criticalEvents: recentEvents.filter((event) => event.severity === EventSeverity.Critical)
        .length,
      activeJobs: activeJobs.length,
      latestTelemetry,
      recentEvents,
      jobs: activeJobs
    };
  }
}
