import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { MockDataStore } from '../common/store/mock-data.store';
import {
  ConnectionStatus,
  DeviceAccessRole,
  DeviceLifecycleStatus,
  DeviceRecord,
  LogLevel,
  ProvisioningStatus,
  SessionUser,
  SystemRole
} from '../common/types';
import { AssignDeviceDto } from './dto/assign-device.dto';
import { CreateDeviceDto } from './dto/create-device.dto';
import { UpdateDeviceDto } from './dto/update-device.dto';

@Injectable()
export class DevicesService {
  constructor(private readonly store: MockDataStore) {}

  async list(user: SessionUser) {
    await this.store.ready();
    if (user.systemRole === SystemRole.SystemAdmin) {
      return this.enrichDevices(this.store.devices);
    }

    const allowedDeviceIds = new Set(
      this.store.assignments
        .filter((assignment) => assignment.userId === user.sub)
        .map((assignment) => assignment.deviceId)
    );
    return this.enrichDevices(
      this.store.devices.filter((device) => allowedDeviceIds.has(device.id))
    );
  }

  async details(id: string, user: SessionUser) {
    await this.store.ready();
    const device = await this.getAuthorizedDevice(id, user);
    const assignments = this.store.assignments.filter((assignment) => assignment.deviceId === id);
    const currentJob = device.currentJobId
      ? this.store.jobs.find((job) => job.id === device.currentJobId)
      : null;

    return {
      ...this.enrichDevice(device),
      assignments,
      currentJob,
      latestTelemetry: this.store.telemetry
        .filter((entry) => entry.deviceId === id)
        .sort((left, right) => right.recordedAt.localeCompare(left.recordedAt))
        .slice(0, 8),
      recentEvents: this.store.events
        .filter((event) => event.deviceId === id)
        .sort((left, right) => right.createdAt.localeCompare(left.createdAt))
        .slice(0, 8)
    };
  }

  async create(dto: CreateDeviceDto, user: SessionUser) {
    await this.store.ready();
    const now = new Date().toISOString();
    const device: DeviceRecord = {
      id: randomUUID(),
      deviceId: dto.deviceId,
      serialNumber: dto.serialNumber,
      name: dto.name,
      status: DeviceLifecycleStatus.Inactive,
      connectionStatus: ConnectionStatus.Offline,
      lastSeenAt: null,
      firmwareVersion: '0.0.0',
      configurationVersion: 1,
      awsThingName: dto.awsThingName ?? null,
      awsIotConnected: false,
      debugMode: {
        enabled: false,
        expiresAt: null,
        logLevel: LogLevel.Info
      },
      currentJobId: null,
      provisioningStatus: ProvisioningStatus.NotStarted,
      configuration: {
        desired: {
          telemetry: { frequencySeconds: 30, enabledMetrics: ['temperature', 'voltage'] },
          diagnostics: { logLevel: LogLevel.Info, maxMessageBytes: 512 },
          network: { mqttKeepAliveSeconds: 60 },
          firmware: { allowRollback: false }
        },
        reported: {
          telemetry: { frequencySeconds: 30, enabledMetrics: ['temperature', 'voltage'] },
          diagnostics: { logLevel: LogLevel.Info, maxMessageBytes: 512 },
          network: { mqttKeepAliveSeconds: 60 },
          firmware: { allowRollback: false }
        }
      },
      createdAt: now,
      updatedAt: now
    };

    this.store.devices.push(device);
    this.store.assignments.push({
      userId: user.sub,
      deviceId: device.id,
      role: DeviceAccessRole.Owner,
      createdAt: now
    });

    return this.enrichDevice(device);
  }

  async update(id: string, dto: UpdateDeviceDto, user: SessionUser) {
    const device = await this.getAuthorizedDevice(id, user, [
      DeviceAccessRole.Owner,
      DeviceAccessRole.Technician,
      DeviceAccessRole.Operator
    ]);
    Object.assign(device, dto, { updatedAt: new Date().toISOString() });
    return this.enrichDevice(device);
  }

  async assign(id: string, dto: AssignDeviceDto, user: SessionUser) {
    await this.getAuthorizedDevice(id, user, [DeviceAccessRole.Owner]);
    const now = new Date().toISOString();
    const existing = this.store.assignments.find(
      (assignment) => assignment.deviceId === id && assignment.userId === dto.userId
    );

    if (existing) {
      existing.role = dto.role;
      return existing;
    }

    const assignment = { userId: dto.userId, deviceId: id, role: dto.role, createdAt: now };
    this.store.assignments.push(assignment);
    return assignment;
  }

  async getAuthorizedDevice(
    id: string,
    user: SessionUser,
    roles: DeviceAccessRole[] = [
      DeviceAccessRole.Owner,
      DeviceAccessRole.Technician,
      DeviceAccessRole.Operator,
      DeviceAccessRole.Viewer
    ]
  ) {
    await this.store.ready();
    const device = this.store.devices.find((entry) => entry.id === id);
    if (!device) {
      throw new NotFoundException('Urządzenie nie istnieje.');
    }

    if (user.systemRole === SystemRole.SystemAdmin) {
      return device;
    }

    const assignment = this.store.assignments.find(
      (entry) => entry.deviceId === id && entry.userId === user.sub
    );
    if (!assignment || !roles.includes(assignment.role)) {
      throw new ForbiddenException('Brak uprawnień do urządzenia.');
    }

    return device;
  }

  private enrichDevices(devices: DeviceRecord[]) {
    return devices.map((device) => this.enrichDevice(device));
  }

  private enrichDevice(device: DeviceRecord) {
    const activeJob = device.currentJobId
      ? this.store.jobs.find((job) => job.id === device.currentJobId)
      : null;
    return {
      ...device,
      activeJob,
      alarmsCount: this.store.events.filter(
        (event) => event.deviceId === device.id && ['ALARM', 'CRITICAL'].includes(event.severity)
      ).length
    };
  }
}
