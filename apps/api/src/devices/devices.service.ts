import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { AwsIotService } from '../aws/aws-iot.service';
import { PrismaService } from '../common/prisma/prisma.service';
import { MockDataStore } from '../common/store/mock-data.store';
import {
  CommandRecord,
  CommandStatus,
  ConfigurationSyncStatus,
  ConnectionStatus,
  DeviceAccessRole,
  DeviceLifecycleStatus,
  DeviceRecord,
  EventSeverity,
  EventStatus,
  LogLevel,
  ProvisioningStatus,
  SessionUser,
  SystemRole
} from '../common/types';
import { AssignDeviceDto } from './dto/assign-device.dto';
import { CreateDeviceDto } from './dto/create-device.dto';
import { SendDeviceCommandDto } from './dto/send-device-command.dto';
import { UpdateDeviceDto } from './dto/update-device.dto';

const INTERACTION_DURATION_MIN_SECONDS = 30;
const INTERACTION_DURATION_MAX_SECONDS = 1800;

@Injectable()
export class DevicesService {
  constructor(
    private readonly store: MockDataStore,
    private readonly awsIotService: AwsIotService,
    @Optional() private readonly prisma?: PrismaService
  ) {}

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
        .slice(0, 8),
      recentCommands: this.store.commands
        .filter((command) => command.deviceId === id)
        .sort((left, right) => right.requestedAt.localeCompare(left.requestedAt))
        .slice(0, 8),
      recentJobs: this.store.jobs
        .filter((job) => job.deviceId === id)
        .sort((left, right) => right.createdAt.localeCompare(left.createdAt))
        .slice(0, 8)
    };
  }

  async create(dto: CreateDeviceDto, user: SessionUser) {
    await this.store.ready();
    const duplicate = this.store.devices.find(
      (device) => device.deviceId === dto.deviceId || device.serialNumber === dto.serialNumber
    );

    if (duplicate) {
      throw new ConflictException(
        duplicate.deviceId === dto.deviceId
          ? `Urządzenie ${dto.deviceId} już istnieje.`
          : `Numer seryjny ${dto.serialNumber} jest już przypisany do urządzenia.`
      );
    }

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
      hardwareUid: null,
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
      configurationSync: {
        status: ConfigurationSyncStatus.Pending,
        requestVersion: 1,
        reportedVersion: 0,
        message: 'Urządzenie nie potwierdziło jeszcze konfiguracji.',
        reportedAt: null
      },
      createdAt: now,
      updatedAt: now
    };

    try {
      await this.persistDevice(device);
    } catch (error) {
      if (this.isUniqueConstraintError(error)) {
        throw new ConflictException('Urządzenie o podanym ID lub numerze seryjnym już istnieje.');
      }
      throw error;
    }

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
    await this.persistDevice(device);
    return this.enrichDevice(device);
  }

  async telemetry(id: string, user: SessionUser, limit = 100) {
    await this.getAuthorizedDevice(id, user);
    return this.store.telemetry
      .filter((entry) => entry.deviceId === id)
      .sort((left, right) => right.recordedAt.localeCompare(left.recordedAt))
      .slice(0, Math.min(Math.max(limit, 1), 500));
  }

  async events(id: string, user: SessionUser, limit = 100) {
    await this.getAuthorizedDevice(id, user);
    return this.store.events
      .filter((event) => event.deviceId === id)
      .sort((left, right) => right.createdAt.localeCompare(left.createdAt))
      .slice(0, Math.min(Math.max(limit, 1), 500));
  }

  async sendCommand(id: string, dto: SendDeviceCommandDto, user: SessionUser) {
    const privilegedCommand =
      dto.type.startsWith('interaction.') || dto.type.startsWith('provisioning.');
    const device = await this.getAuthorizedDevice(
      id,
      user,
      privilegedCommand
        ? [DeviceAccessRole.Owner, DeviceAccessRole.Technician]
        : [DeviceAccessRole.Owner, DeviceAccessRole.Technician, DeviceAccessRole.Operator]
    );
    const now = new Date();
    const commandId = dto.commandId ?? `cmd-${randomUUID()}`;
    const commandValue = this.normalizeCommandValue(dto);
    const payload = {
      commandId,
      type: dto.type,
      value: commandValue,
      requestedAt: Math.floor(now.getTime() / 1000)
    };
    const publishResult = await this.awsIotService.publishCommand(device.deviceId, payload);

    const commandRecord: CommandRecord = {
      id: randomUUID(),
      commandId,
      deviceId: device.id,
      type: dto.type,
      value: payload.value,
      topic: publishResult.topic,
      sentToAws: publishResult.sentToAws,
      status: CommandStatus.Sent,
      requestedByUserId: user.sub,
      requestedAt: now.toISOString()
    };
    this.store.commands.push(commandRecord);
    const eventRecord = {
      id: randomUUID(),
      deviceId: device.id,
      severity: EventSeverity.Info,
      code: 'COMMAND_SENT',
      message: `Wysłano komendę ${dto.type} do ${device.deviceId}.`,
      status: EventStatus.New,
      createdAt: now.toISOString()
    };
    this.store.events.push(eventRecord);
    await this.persistCommand(commandRecord);
    await this.persistEvent(eventRecord);

    return {
      commandId,
      deviceId: device.deviceId,
      status: commandRecord.status,
      ...publishResult
    };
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

  async setProvisioningState(id: string, status: ProvisioningStatus, hardwareUid?: string) {
    await this.store.ready();
    const device = this.store.devices.find((entry) => entry.id === id);
    if (!device) {
      throw new NotFoundException('Urządzenie nie istnieje.');
    }

    if (hardwareUid) {
      const normalizedUid = hardwareUid.toUpperCase();
      const duplicate = this.store.devices.some(
        (entry) => entry.id !== id && entry.hardwareUid === normalizedUid
      );
      if (duplicate || (device.hardwareUid && device.hardwareUid !== normalizedUid)) {
        throw new ConflictException('UID sprzętowy jest już przypisany do innego urządzenia.');
      }
      device.hardwareUid = normalizedUid;
    }

    device.provisioningStatus = status;
    device.updatedAt = new Date().toISOString();
    await this.persistDevice(device);
    return device;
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

  private normalizeCommandValue(dto: SendDeviceCommandDto): unknown {
    if (dto.type === 'interaction.start') {
      if (typeof dto.value !== 'object' || dto.value === null || Array.isArray(dto.value)) {
        throw new BadRequestException(
          'Komenda interaction.start wymaga obiektu value z polem durationSeconds.'
        );
      }

      const durationSeconds = (dto.value as Record<string, unknown>).durationSeconds;
      if (
        !Number.isInteger(durationSeconds) ||
        (durationSeconds as number) < INTERACTION_DURATION_MIN_SECONDS ||
        (durationSeconds as number) > INTERACTION_DURATION_MAX_SECONDS
      ) {
        throw new BadRequestException(
          `durationSeconds musi być liczbą całkowitą od ${INTERACTION_DURATION_MIN_SECONDS} do ${INTERACTION_DURATION_MAX_SECONDS}.`
        );
      }

      return { durationSeconds };
    }

    if (dto.type === 'interaction.stop' || dto.type === 'interaction.status') {
      return true;
    }

    if (dto.type === 'provisioning.apply') {
      if (typeof dto.value !== 'object' || dto.value === null || Array.isArray(dto.value)) {
        throw new BadRequestException('Komenda provisioning.apply wymaga obiektu value.');
      }

      const value = dto.value as Record<string, unknown>;
      if (
        typeof value.activationId !== 'string' ||
        !/^[A-Za-z0-9-]{1,63}$/.test(value.activationId) ||
        typeof value.hardwareUid !== 'string' ||
        !/^[0-9A-Fa-f]{24}$/.test(value.hardwareUid)
      ) {
        throw new BadRequestException('Nieprawidłowa tożsamość komendy provisioning.apply.');
      }

      return {
        activationId: value.activationId,
        hardwareUid: value.hardwareUid.toUpperCase()
      };
    }

    return dto.value ?? true;
  }

  private async persistDevice(device: DeviceRecord) {
    if (!this.prisma?.shouldUsePrisma()) {
      return;
    }

    await this.prisma.device.upsert({
      where: { id: device.id },
      create: {
        id: device.id,
        deviceId: device.deviceId,
        serialNumber: device.serialNumber,
        name: device.name,
        status: device.status,
        connectionStatus: device.connectionStatus,
        lastSeenAt: this.dateOrNull(device.lastSeenAt),
        firmwareVersion: device.firmwareVersion,
        configurationVersion: device.configurationVersion,
        configurationDesired: JSON.parse(JSON.stringify(device.configuration.desired)),
        configurationReported: JSON.parse(JSON.stringify(device.configuration.reported)),
        configurationRequestVersion: device.configurationSync.requestVersion,
        configurationReportedVersion: device.configurationSync.reportedVersion,
        configurationSyncStatus: device.configurationSync.status,
        configurationSyncMessage: device.configurationSync.message,
        configurationReportedAt: this.dateOrNull(device.configurationSync.reportedAt),
        awsThingName: device.awsThingName,
        awsIotConnected: device.awsIotConnected,
        hardwareUid: device.hardwareUid,
        debugEnabled: device.debugMode.enabled,
        debugExpiresAt: this.dateOrNull(device.debugMode.expiresAt),
        debugLogLevel: device.debugMode.logLevel,
        provisioningStatus: device.provisioningStatus,
        currentJobId: device.currentJobId,
        createdAt: new Date(device.createdAt),
        updatedAt: new Date(device.updatedAt)
      },
      update: {
        deviceId: device.deviceId,
        serialNumber: device.serialNumber,
        name: device.name,
        status: device.status,
        connectionStatus: device.connectionStatus,
        lastSeenAt: this.dateOrNull(device.lastSeenAt),
        firmwareVersion: device.firmwareVersion,
        configurationVersion: device.configurationVersion,
        configurationDesired: JSON.parse(JSON.stringify(device.configuration.desired)),
        configurationReported: JSON.parse(JSON.stringify(device.configuration.reported)),
        configurationRequestVersion: device.configurationSync.requestVersion,
        configurationReportedVersion: device.configurationSync.reportedVersion,
        configurationSyncStatus: device.configurationSync.status,
        configurationSyncMessage: device.configurationSync.message,
        configurationReportedAt: this.dateOrNull(device.configurationSync.reportedAt),
        awsThingName: device.awsThingName,
        awsIotConnected: device.awsIotConnected,
        hardwareUid: device.hardwareUid,
        debugEnabled: device.debugMode.enabled,
        debugExpiresAt: this.dateOrNull(device.debugMode.expiresAt),
        debugLogLevel: device.debugMode.logLevel,
        provisioningStatus: device.provisioningStatus,
        currentJobId: device.currentJobId,
        updatedAt: new Date(device.updatedAt)
      }
    });
  }

  private isUniqueConstraintError(error: unknown) {
    return (
      typeof error === 'object' &&
      error !== null &&
      'code' in error &&
      (error as { code?: unknown }).code === 'P2002'
    );
  }

  private async persistCommand(command: CommandRecord) {
    if (!this.prisma?.shouldUsePrisma()) {
      return;
    }

    const value: unknown =
      command.value === undefined ? null : JSON.parse(JSON.stringify(command.value));
    const prisma = this.prisma as PrismaService & {
      command: {
        upsert: (args: unknown) => Promise<unknown>;
      };
    };
    await prisma.command.upsert({
      where: { commandId: command.commandId },
      create: {
        id: command.id,
        commandId: command.commandId,
        deviceId: command.deviceId,
        type: command.type,
        value,
        topic: command.topic,
        sentToAws: command.sentToAws,
        status: command.status,
        resultMessage: command.resultMessage,
        executedAt: this.dateOrNull(command.executedAt ?? null),
        requestedByUserId: command.requestedByUserId,
        requestedAt: new Date(command.requestedAt)
      },
      update: {
        type: command.type,
        value,
        topic: command.topic,
        sentToAws: command.sentToAws,
        status: command.status,
        resultMessage: command.resultMessage,
        executedAt: this.dateOrNull(command.executedAt ?? null),
        requestedByUserId: command.requestedByUserId,
        requestedAt: new Date(command.requestedAt)
      }
    });
  }

  private async persistEvent(event: {
    id: string;
    deviceId: string;
    severity: EventSeverity;
    code: string;
    message: string;
    status: EventStatus;
    createdAt: string;
  }) {
    if (!this.prisma?.shouldUsePrisma()) {
      return;
    }

    await this.prisma.event.upsert({
      where: { id: event.id },
      create: {
        id: event.id,
        deviceId: event.deviceId,
        severity: event.severity,
        code: event.code,
        message: event.message,
        status: event.status,
        createdAt: new Date(event.createdAt)
      },
      update: {
        severity: event.severity,
        code: event.code,
        message: event.message,
        status: event.status
      }
    });
  }

  private dateOrNull(value: string | null) {
    return value ? new Date(value) : null;
  }
}
