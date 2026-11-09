import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
  ServiceUnavailableException
} from '@nestjs/common';
import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { AwsIotService } from '../aws/aws-iot.service';
import { PrismaService } from '../common/prisma/prisma.service';
import { MockDataStore } from '../common/store/mock-data.store';
import {
  CommandRecord,
  CommandStatus,
  ConfigurationSyncStatus,
  ConnectionStatus,
  CredentialRetirementStatus,
  CredentialState,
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
import { DecommissionDeviceDto } from './dto/decommission-device.dto';
import { RetirePreviousCertificateDto } from './dto/retire-previous-certificate.dto';
import { RecommissionDeviceDto } from './dto/recommission-device.dto';
import { CreateRecommissionChallengeDto } from './dto/create-recommission-challenge.dto';
import { SendDeviceCommandDto } from './dto/send-device-command.dto';
import { UpdateDeviceDto } from './dto/update-device.dto';

const INTERACTION_DURATION_MIN_SECONDS = 30;
const INTERACTION_DURATION_MAX_SECONDS = 1800;
const DEFAULT_DEVICE_ONLINE_TIMEOUT_MS = 150_000;
const DEFAULT_COMMAND_ACK_TIMEOUT_MS = 60_000;

function deviceOnlineTimeoutMs() {
  const configured = Number.parseInt(process.env.DEVICE_ONLINE_TIMEOUT_MS ?? '', 10);
  return Number.isSafeInteger(configured) && configured >= 30_000
    ? configured
    : DEFAULT_DEVICE_ONLINE_TIMEOUT_MS;
}

function commandAckTimeoutMs() {
  const configured = Number.parseInt(process.env.COMMAND_ACK_TIMEOUT_MS ?? '', 10);
  return Number.isSafeInteger(configured) && configured >= 5_000
    ? configured
    : DEFAULT_COMMAND_ACK_TIMEOUT_MS;
}

@Injectable()
export class DevicesService {
  private readonly onlineTimeoutMs = deviceOnlineTimeoutMs();
  private readonly commandAckTimeoutMs = commandAckTimeoutMs();

  constructor(
    private readonly store: MockDataStore,
    private readonly awsIotService: AwsIotService,
    @Optional() private readonly prisma?: PrismaService
  ) {}

  async list(user: SessionUser) {
    await this.store.ready();
    if (user.systemRole === SystemRole.SystemAdmin) {
      return this.enrichDevices(this.store.devices, user);
    }

    const allowedDeviceIds = new Set(
      this.store.assignments
        .filter((assignment) => assignment.userId === user.sub)
        .map((assignment) => assignment.deviceId)
    );
    return this.enrichDevices(
      this.store.devices.filter((device) => allowedDeviceIds.has(device.id)),
      user
    );
  }

  async details(id: string, user: SessionUser) {
    await this.store.ready();
    const device = await this.getAuthorizedDevice(id, user);
    await this.expireStaleCommands(id);
    const assignments = this.store.assignments
      .filter((assignment) => assignment.deviceId === id)
      .map((assignment) => {
        const assignedUser = this.store.users.find((entry) => entry.id === assignment.userId);
        return {
          ...assignment,
          userName: assignedUser?.name ?? 'Nieznany użytkownik',
          userEmail: assignedUser?.email ?? null
        };
      });
    const currentJob = device.currentJobId
      ? this.store.jobs.find((job) => job.id === device.currentJobId)
      : null;

    return {
      ...this.enrichDevice(device, user),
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
      capabilities: null,
      debugMode: {
        enabled: false,
        expiresAt: null,
        logLevel: LogLevel.Info
      },
      currentJobId: null,
      provisioningStatus: ProvisioningStatus.NotStarted,
      credentialState: CredentialState.Empty,
      credentialStateUpdatedAt: null,
      activeCertificateId: null,
      candidateCertificateId: null,
      previousCertificateId: null,
      credentialRetirementStatus: CredentialRetirementStatus.None,
      credentialRetirementError: null,
      credentialRetirementUpdatedAt: null,
      credentialRetiredAt: null,
      decommissionedAt: null,
      decommissionReason: null,
      decommissionCloudOnly: false,
      recommissionedAt: null,
      recommissionChallengeHash: null,
      recommissionChallengeExpiresAt: null,
      recommissionChallengeCreatedByUserId: null,
      recommissionChallengeConsumedAt: null,
      configuration: {
        desired: {
          telemetry: { frequencySeconds: 30, enabledMetrics: ['temperature', 'voltage'] },
          diagnostics: { logLevel: LogLevel.Info, maxMessageBytes: 512 },
          network: {
            mqttKeepAliveSeconds: 60,
            addressingMode: 'DHCP',
            dhcpFallbackEnabled: true,
            ipv4Address: '0.0.0.0',
            subnetMask: '0.0.0.0',
            gateway: '0.0.0.0',
            dnsPrimary: '0.0.0.0',
            dnsSecondary: '0.0.0.0'
          },
          firmware: { allowRollback: false }
        },
        reported: {
          telemetry: { frequencySeconds: 30, enabledMetrics: ['temperature', 'voltage'] },
          diagnostics: { logLevel: LogLevel.Info, maxMessageBytes: 512 },
          network: {
            mqttKeepAliveSeconds: 60,
            addressingMode: 'DHCP',
            dhcpFallbackEnabled: true,
            ipv4Address: '0.0.0.0',
            subnetMask: '0.0.0.0',
            gateway: '0.0.0.0',
            dnsPrimary: '0.0.0.0',
            dnsSecondary: '0.0.0.0'
          },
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
    await this.persistAssignment(user.sub, device.id, DeviceAccessRole.Owner, now);

    return this.enrichDevice(device, user);
  }

  async update(id: string, dto: UpdateDeviceDto, user: SessionUser) {
    const device = await this.getAuthorizedDevice(id, user, [
      DeviceAccessRole.Owner,
      DeviceAccessRole.Technician,
      DeviceAccessRole.Operator
    ]);
    if (
      device.status === DeviceLifecycleStatus.Decommissioned &&
      dto.status !== undefined &&
      dto.status !== DeviceLifecycleStatus.Decommissioned
    ) {
      throw new ConflictException(
        'Wycofanego urządzenia nie można ponownie aktywować zwykłą edycją statusu.'
      );
    }
    if (
      dto.status === DeviceLifecycleStatus.Decommissioned &&
      device.status !== DeviceLifecycleStatus.Decommissioned
    ) {
      throw new ConflictException(
        'Status DECOMMISSIONED można nadać wyłącznie przez kontrolowaną procedurę wycofania.'
      );
    }
    if (dto.name !== undefined) device.name = dto.name;
    if (dto.status !== undefined) device.status = dto.status;
    device.updatedAt = new Date().toISOString();
    await this.persistDevice(device);
    return this.enrichDevice(device, user);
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
    const ownerOnlyCommand = dto.type.startsWith('lifecycle.') || dto.type === 'firmware.rollback';
    const privilegedCommand =
      dto.type.startsWith('interaction.') ||
      dto.type.startsWith('provisioning.') ||
      dto.type.startsWith('credentials.') ||
      ownerOnlyCommand;
    const device = await this.getAuthorizedDevice(
      id,
      user,
      ownerOnlyCommand
        ? [DeviceAccessRole.Owner]
        : privilegedCommand
          ? [DeviceAccessRole.Owner, DeviceAccessRole.Technician]
          : [DeviceAccessRole.Owner, DeviceAccessRole.Technician, DeviceAccessRole.Operator]
    );
    return this.dispatchCommand(device, dto, user);
  }

  async sendClaimCommand(id: string, dto: SendDeviceCommandDto, user: SessionUser) {
    await this.store.ready();
    const device = this.store.devices.find((entry) => entry.id === id);
    if (!device) {
      throw new NotFoundException('Urządzenie nie istnieje.');
    }
    if (this.store.assignments.some((assignment) => assignment.deviceId === id)) {
      throw new ConflictException(
        'Urządzenie ma już właściciela. Aktywację może wykonać właściciel lub technik.'
      );
    }
    if (dto.type !== 'provisioning.apply') {
      throw new ForbiddenException('Ścieżka przejęcia obsługuje wyłącznie aktywację urządzenia.');
    }
    return this.dispatchCommand(device, dto, user);
  }

  private async dispatchCommand(
    device: DeviceRecord,
    dto: SendDeviceCommandDto,
    user: SessionUser
  ) {
    const now = new Date();
    if (device.status === DeviceLifecycleStatus.Decommissioned) {
      throw new ConflictException('Nie można wysyłać komend do wycofanego urządzenia.');
    }
    if (
      this.effectiveConnectionStatus(device) !== ConnectionStatus.Online ||
      !device.awsIotConnected
    ) {
      throw new ServiceUnavailableException(
        'Urządzenie nie ma świeżego połączenia z AWS IoT. Komenda nie została wysłana.'
      );
    }
    const commandId = dto.commandId ?? `cmd-${randomUUID()}`;
    const commandValue = this.normalizeCommandValue(dto, device);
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

  async retirePreviousCertificate(
    id: string,
    dto: RetirePreviousCertificateDto,
    user: SessionUser
  ) {
    const device = await this.getAuthorizedDevice(id, user, [DeviceAccessRole.Owner]);
    const activeCertificateId = device.activeCertificateId;
    const retiringCertificateId = device.previousCertificateId;
    if (
      device.credentialState !== CredentialState.Provisioned ||
      !activeCertificateId ||
      !retiringCertificateId ||
      activeCertificateId === retiringCertificateId
    ) {
      throw new BadRequestException(
        'Urządzenie nie ma bezpiecznie zatwierdzonej pary certyfikatów do wycofania.'
      );
    }
    if (
      dto.activeCertificateId.toLowerCase() !== activeCertificateId.toLowerCase() ||
      dto.previousCertificateId.toLowerCase() !== retiringCertificateId.toLowerCase()
    ) {
      throw new ConflictException(
        'Stan certyfikatów zmienił się od wyświetlenia potwierdzenia. Odśwież dane urządzenia.'
      );
    }
    if (
      ![CredentialRetirementStatus.Pending, CredentialRetirementStatus.Failed].includes(
        device.credentialRetirementStatus
      )
    ) {
      throw new ConflictException('Poprzedni certyfikat nie oczekuje na wycofanie.');
    }

    const startedAt = new Date().toISOString();
    device.credentialRetirementStatus = CredentialRetirementStatus.InProgress;
    device.credentialRetirementError = null;
    device.credentialRetirementUpdatedAt = startedAt;
    device.updatedAt = startedAt;
    await this.persistDevice(device);

    try {
      const result = await this.awsIotService.retireDeviceCertificate({
        thingName: device.awsThingName ?? device.deviceId,
        activeCertificateId,
        retiringCertificateId
      });
      const completedAt = new Date().toISOString();
      device.credentialRetirementStatus = CredentialRetirementStatus.Retired;
      device.credentialRetirementError = null;
      device.credentialRetirementUpdatedAt = completedAt;
      device.credentialRetiredAt = completedAt;
      device.updatedAt = completedAt;
      const event = {
        id: randomUUID(),
        deviceId: device.id,
        severity: EventSeverity.Info,
        code: 'CREDENTIAL_CERTIFICATE_RETIRED',
        message: 'Poprzedni certyfikat został dezaktywowany i odłączony w AWS IoT.',
        status: EventStatus.Resolved,
        createdAt: completedAt
      };
      this.store.events.push(event);
      await this.persistDevice(device);
      await this.persistEvent(event);
      return {
        deviceId: device.deviceId,
        credentialRetirementStatus: device.credentialRetirementStatus,
        retiredAt: device.credentialRetiredAt,
        ...result
      };
    } catch (error) {
      const failedAt = new Date().toISOString();
      const message = error instanceof Error ? error.message : 'Nieznany błąd wycofania.';
      device.credentialRetirementStatus = CredentialRetirementStatus.Failed;
      device.credentialRetirementError = message.slice(0, 240);
      device.credentialRetirementUpdatedAt = failedAt;
      device.updatedAt = failedAt;
      const event = {
        id: randomUUID(),
        deviceId: device.id,
        severity: EventSeverity.Warning,
        code: 'CREDENTIAL_CERTIFICATE_RETIREMENT_FAILED',
        message: 'Wycofanie poprzedniego certyfikatu nie zostało zakończone.',
        status: EventStatus.New,
        createdAt: failedAt
      };
      this.store.events.push(event);
      await this.persistDevice(device);
      await this.persistEvent(event);
      throw error;
    }
  }

  async decommission(id: string, dto: DecommissionDeviceDto, user: SessionUser) {
    const device = await this.getAuthorizedDevice(id, user, [DeviceAccessRole.Owner]);
    if (device.status === DeviceLifecycleStatus.Decommissioned) {
      throw new ConflictException('Urządzenie zostało już wycofane z eksploatacji.');
    }
    if (
      !device.hardwareUid ||
      !device.activeCertificateId ||
      device.provisioningStatus !== ProvisioningStatus.Provisioned ||
      device.credentialState !== CredentialState.Provisioned
    ) {
      throw new BadRequestException(
        'Do bezpiecznego wycofania wymagane jest provisionowane urządzenie z aktywnym certyfikatem.'
      );
    }
    if (
      dto.deviceId !== device.deviceId ||
      dto.hardwareUid.toUpperCase() !== device.hardwareUid.toUpperCase() ||
      dto.activeCertificateId.toLowerCase() !== device.activeCertificateId.toLowerCase()
    ) {
      throw new ConflictException(
        'Tożsamość urządzenia zmieniła się od wyświetlenia potwierdzenia. Odśwież dane.'
      );
    }
    if (dto.reason.trim().length < 5) {
      throw new BadRequestException('Powód wycofania musi zawierać co najmniej 5 znaków.');
    }
    if (
      device.credentialState !== CredentialState.Provisioned ||
      [
        CredentialRetirementStatus.Pending,
        CredentialRetirementStatus.InProgress,
        CredentialRetirementStatus.Failed
      ].includes(device.credentialRetirementStatus)
    ) {
      throw new ConflictException(
        'Przed wycofaniem urządzenia zakończ aktywną rotację i wycofanie poprzedniego certyfikatu.'
      );
    }

    try {
      const thingName = device.awsThingName ?? device.deviceId;
      let localWipeConfirmed = false;

      if (!dto.forceCloudOnly) {
        if (device.connectionStatus !== ConnectionStatus.Online || !device.awsIotConnected) {
          throw new BadRequestException(
            'Urządzenie jest offline. Włącz świadomy tryb cloud-only albo przywróć połączenie, aby potwierdzić lokalne usunięcie poświadczeń.'
          );
        }

        const command = await this.sendCommand(
          id,
          {
            type: 'lifecycle.decommission',
            value: {
              confirm: true,
              hardwareUid: device.hardwareUid
            }
          },
          user
        );
        const commandResult = await this.waitForCommandResult(command.commandId);
        if (commandResult.status !== CommandStatus.Acked) {
          throw new ConflictException(
            commandResult.resultMessage ?? 'STM32 odrzucił lokalne wycofanie urządzenia.'
          );
        }
        localWipeConfirmed = true;
      }

      const allowlistResult = await this.awsIotService.disableProvisioningIdentity({
        hardwareUid: device.hardwareUid,
        thingName
      });
      const result = await this.awsIotService.deactivateDeviceCertificate({
        thingName,
        certificateId: device.activeCertificateId
      });
      const completedAt = new Date().toISOString();
      device.status = DeviceLifecycleStatus.Decommissioned;
      device.connectionStatus = ConnectionStatus.Offline;
      device.awsIotConnected = false;
      device.debugMode.enabled = false;
      device.debugMode.expiresAt = null;
      device.currentJobId = null;
      device.decommissionedAt = completedAt;
      device.decommissionReason = dto.reason.trim();
      device.decommissionCloudOnly = Boolean(dto.forceCloudOnly);
      device.updatedAt = completedAt;
      const event = {
        id: randomUUID(),
        deviceId: device.id,
        severity: EventSeverity.Info,
        code: 'DEVICE_DECOMMISSIONED',
        message: `Urządzenie wycofano z eksploatacji. Powód: ${dto.reason.trim()}`,
        status: EventStatus.Resolved,
        createdAt: completedAt
      };
      this.store.events.push(event);
      await this.persistDevice(device);
      await this.persistEvent(event);
      return {
        deviceId: device.deviceId,
        status: device.status,
        decommissionedAt: completedAt,
        localWipeConfirmed,
        cloudOnly: Boolean(dto.forceCloudOnly),
        allowlistDisabled: allowlistResult.disabled,
        ...result
      };
    } catch (error) {
      const failedAt = new Date().toISOString();
      const event = {
        id: randomUUID(),
        deviceId: device.id,
        severity: EventSeverity.Warning,
        code: 'DEVICE_DECOMMISSION_FAILED',
        message:
          'Wycofanie urządzenia nie zostało zakończone; stan można bezpiecznie sprawdzić i ponowić.',
        status: EventStatus.New,
        createdAt: failedAt
      };
      this.store.events.push(event);
      await this.persistEvent(event);
      throw error;
    }
  }

  async recommission(id: string, dto: RecommissionDeviceDto, user: SessionUser) {
    const device = await this.getAuthorizedDevice(id, user, [DeviceAccessRole.Owner]);
    if (device.status !== DeviceLifecycleStatus.Decommissioned) {
      throw new ConflictException('Ponownie dopuścić można wyłącznie wycofane urządzenie.');
    }
    if (
      dto.deviceId !== device.deviceId ||
      !device.hardwareUid ||
      dto.hardwareUid.toUpperCase() !== device.hardwareUid.toUpperCase()
    ) {
      throw new ConflictException('Device ID lub hardware UID nie zgadza się z urządzeniem.');
    }
    if (!dto.localResetConfirmed) {
      throw new BadRequestException(
        'Przed ponownym dopuszczeniem potwierdź lokalny reset poświadczeń urządzenia.'
      );
    }
    this.assertRecommissionChallenge(device, dto.challenge);

    const thingName = device.awsThingName ?? device.deviceId;
    const allowlist = await this.awsIotService.enableProvisioningIdentity({
      hardwareUid: device.hardwareUid,
      thingName
    });
    const completedAt = new Date().toISOString();
    device.status = DeviceLifecycleStatus.Inactive;
    device.connectionStatus = ConnectionStatus.Offline;
    device.awsIotConnected = false;
    device.provisioningStatus = ProvisioningStatus.NotStarted;
    device.credentialState = CredentialState.Empty;
    device.credentialStateUpdatedAt = completedAt;
    device.activeCertificateId = null;
    device.candidateCertificateId = null;
    device.previousCertificateId = null;
    device.credentialRetirementStatus = CredentialRetirementStatus.None;
    device.credentialRetirementError = null;
    device.credentialRetirementUpdatedAt = null;
    device.credentialRetiredAt = null;
    device.currentJobId = null;
    device.decommissionedAt = null;
    device.decommissionReason = null;
    device.decommissionCloudOnly = false;
    device.recommissionedAt = completedAt;
    device.recommissionChallengeConsumedAt = completedAt;
    device.recommissionChallengeHash = null;
    device.recommissionChallengeExpiresAt = null;
    device.updatedAt = completedAt;
    const event = {
      id: randomUUID(),
      deviceId: device.id,
      severity: EventSeverity.Info,
      code: 'DEVICE_RECOMMISSIONED',
      message: `Urządzenie ponownie dopuszczono do provisioningu. Powód: ${dto.reason.trim()}`,
      status: EventStatus.Resolved,
      createdAt: completedAt
    };
    this.store.events.push(event);
    await this.persistDevice(device);
    await this.persistEvent(event);
    return {
      deviceId: device.deviceId,
      status: device.status,
      provisioningStatus: device.provisioningStatus,
      recommissionedAt: completedAt,
      allowlistEnabled: allowlist.enabled
    };
  }

  async createRecommissionChallenge(
    id: string,
    dto: CreateRecommissionChallengeDto,
    user: SessionUser
  ) {
    const device = await this.getAuthorizedDevice(id, user, [DeviceAccessRole.Owner]);
    if (device.status !== DeviceLifecycleStatus.Decommissioned) {
      throw new ConflictException('Challenge można utworzyć wyłącznie dla wycofanego urządzenia.');
    }
    if (
      dto.deviceId !== device.deviceId ||
      !device.hardwareUid ||
      dto.hardwareUid.toUpperCase() !== device.hardwareUid.toUpperCase()
    ) {
      throw new ConflictException('Device ID lub hardware UID nie zgadza się z urządzeniem.');
    }

    const challenge = `RCM-${randomBytes(24).toString('base64url').toUpperCase()}`;
    const createdAt = new Date();
    device.recommissionChallengeHash = this.hashChallenge(challenge);
    device.recommissionChallengeExpiresAt = new Date(
      createdAt.getTime() + 10 * 60_000
    ).toISOString();
    device.recommissionChallengeCreatedByUserId = user.sub;
    device.recommissionChallengeConsumedAt = null;
    device.updatedAt = createdAt.toISOString();
    await this.persistDevice(device);

    return {
      challenge,
      expiresAt: device.recommissionChallengeExpiresAt
    };
  }

  private assertRecommissionChallenge(device: DeviceRecord, challenge: string) {
    if (
      !device.recommissionChallengeHash ||
      !device.recommissionChallengeExpiresAt ||
      device.recommissionChallengeConsumedAt ||
      new Date(device.recommissionChallengeExpiresAt).getTime() <= Date.now()
    ) {
      throw new BadRequestException('Challenge ponownego dopuszczenia wygasł lub został użyty.');
    }
    const expected = Buffer.from(device.recommissionChallengeHash, 'hex');
    const actual = Buffer.from(this.hashChallenge(challenge), 'hex');
    if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) {
      throw new BadRequestException('Challenge ponownego dopuszczenia jest nieprawidłowy.');
    }
  }

  private hashChallenge(challenge: string) {
    return createHash('sha256').update(challenge.trim(), 'utf8').digest('hex');
  }

  async assign(id: string, dto: AssignDeviceDto, user: SessionUser) {
    await this.getAuthorizedDevice(id, user, [DeviceAccessRole.Owner]);
    const pendingClaim = this.store.provisioningTokens.some(
      (token) =>
        token.deviceId === id &&
        token.claimedByUserId &&
        token.activationCommandId &&
        !token.consumedAt &&
        !token.revokedAt
    );
    if (pendingClaim) {
      throw new ConflictException(
        'Nie można zmieniać dostępu podczas oczekiwania na potwierdzenie przejęcia przez STM32.'
      );
    }
    const targetUser = this.store.users.find(
      (entry) => entry.email.toLowerCase() === dto.userEmail.trim().toLowerCase()
    );
    if (!targetUser) {
      throw new NotFoundException('Nie znaleziono aktywnego konta o podanym adresie e-mail.');
    }
    const now = new Date().toISOString();
    const existing = this.store.assignments.find(
      (assignment) => assignment.deviceId === id && assignment.userId === targetUser.id
    );

    if (existing) {
      if (existing.role === DeviceAccessRole.Owner && dto.role !== DeviceAccessRole.Owner) {
        this.assertAnotherOwnerExists(id, existing.userId);
      }
      existing.role = dto.role;
      await this.persistAssignment(existing.userId, id, existing.role, existing.createdAt);
      await this.recordAccessEvent(
        id,
        'DEVICE_ACCESS_CHANGED',
        `Zmieniono rolę ${targetUser.email} na ${dto.role}. Operację wykonał ${user.email}.`
      );
      return { ...existing, userName: targetUser.name, userEmail: targetUser.email };
    }

    const assignment = { userId: targetUser.id, deviceId: id, role: dto.role, createdAt: now };
    this.store.assignments.push(assignment);
    await this.persistAssignment(targetUser.id, id, dto.role, now);
    await this.recordAccessEvent(
      id,
      'DEVICE_ACCESS_GRANTED',
      `Nadano rolę ${dto.role} użytkownikowi ${targetUser.email}. Operację wykonał ${user.email}.`
    );
    return { ...assignment, userName: targetUser.name, userEmail: targetUser.email };
  }

  async revokeAssignment(id: string, targetUserId: string, user: SessionUser) {
    await this.getAuthorizedDevice(id, user, [DeviceAccessRole.Owner]);
    const assignmentIndex = this.store.assignments.findIndex(
      (entry) => entry.deviceId === id && entry.userId === targetUserId
    );
    if (assignmentIndex < 0) {
      throw new NotFoundException('To konto nie ma dostępu do urządzenia.');
    }
    const assignment = this.store.assignments[assignmentIndex];
    if (assignment.role === DeviceAccessRole.Owner) {
      this.assertAnotherOwnerExists(id, targetUserId);
    }
    const targetUser = this.store.users.find((entry) => entry.id === targetUserId);
    this.store.assignments.splice(assignmentIndex, 1);
    await this.deleteAssignment(targetUserId, id);
    await this.recordAccessEvent(
      id,
      'DEVICE_ACCESS_REVOKED',
      `Odebrano dostęp użytkownikowi ${targetUser?.email ?? targetUserId}. Operację wykonał ${user.email}.`
    );
    return { success: true };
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

  private enrichDevices(devices: DeviceRecord[], user?: SessionUser) {
    return devices.map((device) => this.enrichDevice(device, user));
  }

  private enrichDevice(device: DeviceRecord, user?: SessionUser) {
    const activeJob = device.currentJobId
      ? this.store.jobs.find((job) => job.id === device.currentJobId)
      : null;
    const connectionStatus = this.effectiveConnectionStatus(device);
    const assignments = this.store.assignments.filter(
      (assignment) => assignment.deviceId === device.id
    );
    const accessRole = user
      ? (assignments.find((assignment) => assignment.userId === user.sub)?.role ?? null)
      : null;
    return {
      ...device,
      connectionStatus,
      awsIotConnected:
        connectionStatus === ConnectionStatus.Online ? device.awsIotConnected : false,
      activeJob,
      ownershipStatus: assignments.length > 0 ? 'ASSIGNED' : 'UNASSIGNED',
      accessRole,
      canManageAssignments:
        user?.systemRole === SystemRole.SystemAdmin || accessRole === DeviceAccessRole.Owner,
      alarmsCount: this.store.events.filter(
        (event) => event.deviceId === device.id && ['ALARM', 'CRITICAL'].includes(event.severity)
      ).length
    };
  }

  private effectiveConnectionStatus(device: DeviceRecord) {
    if (device.connectionStatus !== ConnectionStatus.Online || !device.lastSeenAt) {
      return ConnectionStatus.Offline;
    }

    const lastSeenAt = Date.parse(device.lastSeenAt);
    if (!Number.isFinite(lastSeenAt) || Date.now() - lastSeenAt > this.onlineTimeoutFor(device)) {
      return ConnectionStatus.Offline;
    }

    return ConnectionStatus.Online;
  }

  private onlineTimeoutFor(device: DeviceRecord) {
    const telemetrySeconds = Number(device.configuration.reported.telemetry.frequencySeconds ?? 0);
    const keepAliveSeconds = Number(
      device.configuration.reported.network.mqttKeepAliveSeconds ?? 0
    );
    const expectedCadenceSeconds = Math.max(
      Number.isFinite(telemetrySeconds) ? telemetrySeconds : 0,
      Number.isFinite(keepAliveSeconds) ? keepAliveSeconds : 0
    );
    const adaptiveTimeoutMs = expectedCadenceSeconds * 2_000 + 30_000;
    return Math.max(this.onlineTimeoutMs, adaptiveTimeoutMs);
  }

  private normalizeCommandValue(dto: SendDeviceCommandDto, device: DeviceRecord): unknown {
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

    if (dto.type === 'provisioning.cancel') {
      if (typeof dto.value !== 'object' || dto.value === null || Array.isArray(dto.value)) {
        throw new BadRequestException('Komenda provisioning.cancel wymaga obiektu value.');
      }
      const value = dto.value as Record<string, unknown>;
      const hardwareUid =
        typeof value.hardwareUid === 'string' ? value.hardwareUid.trim().toUpperCase() : '';
      if (
        value.confirm !== true ||
        typeof value.activationId !== 'string' ||
        !/^[A-Za-z0-9-]{1,63}$/.test(value.activationId) ||
        !/^[0-9A-F]{24}$/.test(hardwareUid) ||
        !device.hardwareUid ||
        device.hardwareUid.toUpperCase() !== hardwareUid
      ) {
        throw new BadRequestException('Nieprawidłowa tożsamość komendy provisioning.cancel.');
      }
      return { confirm: true, activationId: value.activationId, hardwareUid };
    }

    if (dto.type === 'credentials.rotate') {
      if (typeof dto.value !== 'object' || dto.value === null || Array.isArray(dto.value)) {
        throw new BadRequestException(
          'Komenda credentials.rotate wymaga obiektu value z potwierdzeniem i hardwareUid.'
        );
      }

      const value = dto.value as Record<string, unknown>;
      const hardwareUid =
        typeof value.hardwareUid === 'string' ? value.hardwareUid.trim().toUpperCase() : '';
      if (value.confirm !== true || !/^[0-9A-F]{24}$/.test(hardwareUid)) {
        throw new BadRequestException(
          'Rotacja certyfikatu wymaga confirm=true i poprawnego 24-znakowego hardwareUid.'
        );
      }
      if (!device.hardwareUid || device.hardwareUid.toUpperCase() !== hardwareUid) {
        throw new BadRequestException(
          'hardwareUid komendy rotacji nie zgadza się z tożsamością urządzenia.'
        );
      }
      if (
        device.provisioningStatus !== ProvisioningStatus.Provisioned ||
        device.credentialState !== CredentialState.Provisioned
      ) {
        throw new BadRequestException(
          'Rotację można rozpocząć tylko dla w pełni provisionowanego urządzenia.'
        );
      }
      if (
        [
          CredentialRetirementStatus.Pending,
          CredentialRetirementStatus.InProgress,
          CredentialRetirementStatus.Failed
        ].includes(device.credentialRetirementStatus)
      ) {
        throw new BadRequestException(
          'Najpierw zakończ wycofanie certyfikatu pozostałego po poprzedniej rotacji.'
        );
      }

      return { confirm: true, hardwareUid };
    }

    if (dto.type === 'lifecycle.factory_reset' || dto.type === 'lifecycle.decommission') {
      if (typeof dto.value !== 'object' || dto.value === null || Array.isArray(dto.value)) {
        throw new BadRequestException(
          'Komenda lifecycle wymaga obiektu value z potwierdzeniem i hardwareUid.'
        );
      }

      const value = dto.value as Record<string, unknown>;
      const hardwareUid =
        typeof value.hardwareUid === 'string' ? value.hardwareUid.trim().toUpperCase() : '';
      if (value.confirm !== true || !/^[0-9A-F]{24}$/.test(hardwareUid)) {
        throw new BadRequestException(
          'Operacja lifecycle wymaga confirm=true i poprawnego 24-znakowego hardwareUid.'
        );
      }
      if (!device.hardwareUid || device.hardwareUid.toUpperCase() !== hardwareUid) {
        throw new BadRequestException(
          'hardwareUid operacji lifecycle nie zgadza się z tożsamością urządzenia.'
        );
      }

      return { confirm: true, hardwareUid };
    }

    if (dto.type === 'firmware.rollback') {
      if (typeof dto.value !== 'object' || dto.value === null || Array.isArray(dto.value)) {
        throw new BadRequestException(
          'Rollback firmware wymaga obiektu value z potwierdzeniem i hardwareUid.'
        );
      }
      const value = dto.value as Record<string, unknown>;
      const hardwareUid =
        typeof value.hardwareUid === 'string' ? value.hardwareUid.trim().toUpperCase() : '';
      if (value.confirm !== true || !/^[0-9A-F]{24}$/.test(hardwareUid)) {
        throw new BadRequestException(
          'Rollback firmware wymaga confirm=true i poprawnego 24-znakowego hardwareUid.'
        );
      }
      if (!device.hardwareUid || device.hardwareUid.toUpperCase() !== hardwareUid) {
        throw new BadRequestException(
          'hardwareUid operacji rollback nie zgadza się z tożsamością urządzenia.'
        );
      }
      if (!device.configuration.desired.firmware.allowRollback) {
        throw new BadRequestException(
          'Ręczny rollback jest wyłączony w bieżącej konfiguracji urządzenia.'
        );
      }
      if (
        device.connectionStatus !== ConnectionStatus.Online ||
        !device.awsIotConnected ||
        device.provisioningStatus !== ProvisioningStatus.Provisioned
      ) {
        throw new BadRequestException(
          'Ręczny rollback wymaga podłączonego i provisionowanego urządzenia.'
        );
      }
      if (device.currentJobId) {
        throw new BadRequestException(
          'Ręczny rollback jest niedostępny podczas wykonywania innego joba.'
        );
      }

      return { confirm: true, hardwareUid };
    }

    if (dto.type === 'jobs.cancel') {
      if (typeof dto.value !== 'object' || dto.value === null || Array.isArray(dto.value)) {
        throw new BadRequestException('Anulowanie joba wymaga obiektu value z polem jobId.');
      }
      const jobId = (dto.value as Record<string, unknown>).jobId;
      if (typeof jobId !== 'string' || !/^[A-Za-z0-9_.:-]{1,64}$/.test(jobId)) {
        throw new BadRequestException('Nieprawidłowy identyfikator joba do anulowania.');
      }
      return { jobId };
    }

    return dto.value ?? true;
  }

  private async waitForCommandResult(commandId: string, timeoutMs = 12_000) {
    const deadline = Date.now() + timeoutMs;

    while (Date.now() < deadline) {
      const command = this.store.commands.find((entry) => entry.commandId === commandId);
      if (command?.status === CommandStatus.Acked || command?.status === CommandStatus.Failed) {
        return command;
      }
      await new Promise((resolve) => setTimeout(resolve, 100));
    }

    throw new ServiceUnavailableException(
      'STM32 nie potwierdził lokalnego etapu operacji w wymaganym czasie. Stan AWS nie został zmieniony.'
    );
  }

  async expireStalePresence(now = Date.now()) {
    await this.store.ready();
    const changed: Array<{
      id: string;
      deviceId: string;
      status: ConnectionStatus;
      lastSeenAt: string | null;
    }> = [];

    for (const device of this.store.devices) {
      if (
        device.connectionStatus !== ConnectionStatus.Online ||
        (device.lastSeenAt &&
          Number.isFinite(Date.parse(device.lastSeenAt)) &&
          now - Date.parse(device.lastSeenAt) <= this.onlineTimeoutFor(device))
      ) {
        continue;
      }

      device.connectionStatus = ConnectionStatus.Offline;
      device.awsIotConnected = false;
      device.updatedAt = new Date(now).toISOString();
      await this.persistDevice(device);
      changed.push({
        id: device.id,
        deviceId: device.deviceId,
        status: ConnectionStatus.Offline,
        lastSeenAt: device.lastSeenAt
      });
    }

    return changed;
  }

  async expireStaleCommands(deviceId?: string) {
    await this.store.ready();
    const now = Date.now();
    const executedAt = new Date(now).toISOString();
    const staleCommands = this.store.commands.filter((command) => {
      const requestedAt = Date.parse(command.requestedAt);
      return (
        (!deviceId || command.deviceId === deviceId) &&
        command.status === CommandStatus.Sent &&
        Number.isFinite(requestedAt) &&
        now - requestedAt >= this.commandAckTimeoutMs
      );
    });

    for (const command of staleCommands) {
      command.status = CommandStatus.Failed;
      command.resultMessage = `Brak potwierdzenia STM32 w czasie ${Math.ceil(
        this.commandAckTimeoutMs / 1000
      )} s.`;
      command.executedAt = executedAt;
      await this.persistCommand(command);
      if (command.type === 'provisioning.apply') {
        await this.releaseTimedOutProvisioning(command.commandId, command.deviceId, executedAt);
      }

      const eventId = `${command.id}:timeout`;
      if (this.store.events.some((event) => event.id === eventId)) {
        continue;
      }

      const event = {
        id: eventId,
        deviceId: command.deviceId,
        severity: EventSeverity.Warning,
        code: 'COMMAND_TIMEOUT',
        message: `${command.type}: ${command.resultMessage}`,
        status: EventStatus.New,
        createdAt: executedAt
      };
      this.store.events.push(event);
      await this.persistEvent(event);
    }

    return staleCommands.length;
  }

  private async releaseTimedOutProvisioning(
    commandId: string,
    deviceId: string,
    timedOutAt: string
  ) {
    const token = this.store.provisioningTokens.find(
      (entry) => entry.activationCommandId === commandId && !entry.consumedAt
    );
    if (token) {
      token.activationCommandId = null;
      token.activationStartedAt = null;
      token.claimedByUserId = null;
      token.nextAttemptAt = new Date(
        Date.parse(timedOutAt) + Math.min(2 ** Math.min(token.attempts, 6), 60) * 1000
      ).toISOString();
      if (this.prisma?.shouldUsePrisma()) {
        await this.prisma.provisioningToken.updateMany({
          where: { id: token.id, consumedAt: null },
          data: {
            activationCommandId: null,
            activationStartedAt: null,
            claimedByUserId: null,
            nextAttemptAt: new Date(token.nextAttemptAt)
          }
        });
      }
    }

    const device = this.store.devices.find((entry) => entry.id === deviceId);
    if (device) {
      device.provisioningStatus = ProvisioningStatus.Failed;
      device.updatedAt = timedOutAt;
      await this.persistDevice(device);
    }
  }

  private assertAnotherOwnerExists(deviceId: string, excludedUserId: string) {
    const hasAnotherOwner = this.store.assignments.some(
      (assignment) =>
        assignment.deviceId === deviceId &&
        assignment.userId !== excludedUserId &&
        assignment.role === DeviceAccessRole.Owner
    );
    if (!hasAnotherOwner) {
      throw new ConflictException(
        'Urządzenie musi mieć co najmniej jednego właściciela. Najpierw nadaj rolę OWNER innemu kontu.'
      );
    }
  }

  private async recordAccessEvent(deviceId: string, code: string, message: string) {
    const event = {
      id: randomUUID(),
      deviceId,
      severity: EventSeverity.Info,
      code,
      message,
      status: EventStatus.Resolved,
      createdAt: new Date().toISOString()
    };
    this.store.events.push(event);
    await this.persistEvent(event);
  }

  private async persistAssignment(
    userId: string,
    deviceId: string,
    role: DeviceAccessRole,
    createdAt: string
  ) {
    if (!this.prisma?.shouldUsePrisma()) {
      return;
    }
    await this.prisma.deviceAssignment.upsert({
      where: { userId_deviceId: { userId, deviceId } },
      create: { userId, deviceId, role, createdAt: new Date(createdAt) },
      update: { role }
    });
  }

  private async deleteAssignment(userId: string, deviceId: string) {
    if (!this.prisma?.shouldUsePrisma()) {
      return;
    }
    await this.prisma.deviceAssignment.deleteMany({ where: { userId, deviceId } });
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
        credentialState: device.credentialState,
        credentialStateUpdatedAt: this.dateOrNull(device.credentialStateUpdatedAt),
        activeCertificateId: device.activeCertificateId,
        candidateCertificateId: device.candidateCertificateId,
        previousCertificateId: device.previousCertificateId,
        credentialRetirementStatus: device.credentialRetirementStatus,
        credentialRetirementError: device.credentialRetirementError,
        credentialRetirementUpdatedAt: this.dateOrNull(device.credentialRetirementUpdatedAt),
        credentialRetiredAt: this.dateOrNull(device.credentialRetiredAt),
        currentJobId: device.currentJobId,
        decommissionedAt: this.dateOrNull(device.decommissionedAt),
        decommissionReason: device.decommissionReason,
        decommissionCloudOnly: device.decommissionCloudOnly,
        recommissionedAt: this.dateOrNull(device.recommissionedAt),
        recommissionChallengeHash: device.recommissionChallengeHash,
        recommissionChallengeExpiresAt: this.dateOrNull(device.recommissionChallengeExpiresAt),
        recommissionChallengeCreatedByUserId: device.recommissionChallengeCreatedByUserId,
        recommissionChallengeConsumedAt: this.dateOrNull(device.recommissionChallengeConsumedAt),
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
        credentialState: device.credentialState,
        credentialStateUpdatedAt: this.dateOrNull(device.credentialStateUpdatedAt),
        activeCertificateId: device.activeCertificateId,
        candidateCertificateId: device.candidateCertificateId,
        previousCertificateId: device.previousCertificateId,
        credentialRetirementStatus: device.credentialRetirementStatus,
        credentialRetirementError: device.credentialRetirementError,
        credentialRetirementUpdatedAt: this.dateOrNull(device.credentialRetirementUpdatedAt),
        credentialRetiredAt: this.dateOrNull(device.credentialRetiredAt),
        currentJobId: device.currentJobId,
        decommissionedAt: this.dateOrNull(device.decommissionedAt),
        decommissionReason: device.decommissionReason,
        decommissionCloudOnly: device.decommissionCloudOnly,
        recommissionedAt: this.dateOrNull(device.recommissionedAt),
        recommissionChallengeHash: device.recommissionChallengeHash,
        recommissionChallengeExpiresAt: this.dateOrNull(device.recommissionChallengeExpiresAt),
        recommissionChallengeCreatedByUserId: device.recommissionChallengeCreatedByUserId,
        recommissionChallengeConsumedAt: this.dateOrNull(device.recommissionChallengeConsumedAt),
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
