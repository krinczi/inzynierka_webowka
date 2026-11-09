import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  Optional
} from '@nestjs/common';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { PrismaService } from '../common/prisma/prisma.service';
import { MockDataStore } from '../common/store/mock-data.store';
import {
  DeviceAccessRole,
  ProvisioningStatus,
  ProvisioningTokenRecord,
  SessionUser
} from '../common/types';
import { DevicesService } from '../devices/devices.service';
import { ActivateDeviceDto } from './dto/activate-device.dto';
import { CreateProvisioningTokenDto } from './dto/create-provisioning-token.dto';

const TOKEN_MAX_ATTEMPTS = 5;
const UNKNOWN_ATTEMPT_WINDOW_MS = 60_000;
const UNKNOWN_ATTEMPT_LIMIT = 10;
const MAX_RETRY_DELAY_SECONDS = 60;

@Injectable()
export class ProvisioningService {
  private readonly requestAttempts = new Map<string, number[]>();

  constructor(
    private readonly store: MockDataStore,
    private readonly devicesService: DevicesService,
    @Optional() private readonly prisma?: PrismaService
  ) {}

  async list(user: SessionUser) {
    await this.store.ready();
    const devices = await this.devicesService.list(user);
    const allowed = new Set(devices.map((device) => device.id));
    return this.store.provisioningTokens
      .filter((token) => allowed.has(token.deviceId))
      .sort((left, right) => right.createdAt.localeCompare(left.createdAt))
      .map((token) => this.publicToken(token));
  }

  async createToken(dto: CreateProvisioningTokenDto, user: SessionUser) {
    const device = await this.devicesService.getAuthorizedDevice(dto.deviceId, user, [
      DeviceAccessRole.Owner,
      DeviceAccessRole.Technician
    ]);
    const now = new Date();
    const persistentCreatorId = await this.ensurePersistentUser(user);
    const rawToken = `ACT-${randomBytes(18).toString('base64url').toUpperCase()}`;
    const token: ProvisioningTokenRecord = {
      id: randomUUID(),
      deviceId: device.id,
      tokenHash: this.hashToken(rawToken),
      tokenHint: `ACT-…${rawToken.slice(-4)}`,
      expiresAt: new Date(now.getTime() + dto.expiresInMinutes * 60_000).toISOString(),
      maxAttempts: TOKEN_MAX_ATTEMPTS,
      attempts: 0,
      lastAttemptAt: null,
      nextAttemptAt: null,
      activationCommandId: null,
      activationStartedAt: null,
      activationHardwareUid: null,
      claimedByUserId: null,
      consumedAt: null,
      revokedAt: null,
      revokedByUserId: null,
      revocationCommandId: null,
      revocationStartedAt: null,
      revocationCompletedAt: null,
      createdByUserId: persistentCreatorId,
      createdAt: now.toISOString()
    };

    for (const existing of this.store.provisioningTokens) {
      if (existing.deviceId === device.id && !existing.consumedAt && !existing.revokedAt) {
        existing.revokedAt = now.toISOString();
        existing.revokedByUserId = persistentCreatorId;
        await this.persistToken(existing);
      }
    }

    await this.devicesService.setProvisioningState(device.id, ProvisioningStatus.TokenIssued);
    this.store.provisioningTokens.push(token);
    await this.persistToken(token);

    return {
      ...this.publicToken(token),
      token: rawToken
    };
  }

  async activate(dto: ActivateDeviceDto, user: SessionUser) {
    await this.store.ready();
    await this.assertRequestRateLimit(user.sub);

    const now = new Date();
    const tokenHash = this.hashToken(dto.token);
    const token = this.store.provisioningTokens.find((entry) => entry.tokenHash === tokenHash);

    if (
      !token ||
      token.consumedAt ||
      token.revokedAt ||
      new Date(token.expiresAt).getTime() <= now.getTime() ||
      token.attempts >= token.maxAttempts
    ) {
      throw new BadRequestException('Token provisioning jest nieprawidłowy lub niedostępny.');
    }

    if (token.activationCommandId) {
      throw new BadRequestException(
        'Aktywacja tego tokena już trwa. Poczekaj na potwierdzenie urządzenia.'
      );
    }

    if (token.nextAttemptAt && new Date(token.nextAttemptAt).getTime() > now.getTime()) {
      throw new BadRequestException(
        `Kolejna próba będzie możliwa po ${new Date(token.nextAttemptAt).toISOString()}.`
      );
    }

    const device = this.store.devices.find((entry) => entry.id === token.deviceId);
    if (!device) {
      throw new NotFoundException('Urządzenie przypisane do tokena nie istnieje.');
    }
    const assignments = this.store.assignments.filter(
      (assignment) => assignment.deviceId === device.id
    );
    const isOwnershipClaim = assignments.length === 0;
    if (!isOwnershipClaim) {
      await this.devicesService.getAuthorizedDevice(token.deviceId, user, [
        DeviceAccessRole.Owner,
        DeviceAccessRole.Technician
      ]);
    } else if (token.claimedByUserId && token.claimedByUserId !== user.sub) {
      throw new ConflictException('Aktywacja tego urządzenia została rozpoczęta przez inne konto.');
    }
    const hardwareUid = dto.hardwareUid.trim().toUpperCase();

    token.attempts += 1;
    token.lastAttemptAt = now.toISOString();

    const uidOwnedByAnotherDevice = this.store.devices.some(
      (entry) => entry.id !== device.id && entry.hardwareUid === hardwareUid
    );
    if (
      device.serialNumber !== dto.serialNumber.trim() ||
      (device.hardwareUid !== null && device.hardwareUid !== hardwareUid) ||
      uidOwnedByAnotherDevice
    ) {
      token.nextAttemptAt = new Date(
        now.getTime() + this.retryDelaySeconds(token.attempts) * 1000
      ).toISOString();
      await this.persistToken(token);
      throw new BadRequestException('Token nie pasuje do tożsamości urządzenia.');
    }

    if (isOwnershipClaim) {
      token.claimedByUserId = await this.ensurePersistentUser(user);
    }
    await this.persistToken(token);
    const activationCommand = {
      type: 'provisioning.apply',
      value: {
        activationId: token.id,
        hardwareUid
      }
    };
    let command;
    try {
      command = isOwnershipClaim
        ? await this.devicesService.sendClaimCommand(device.id, activationCommand, user)
        : await this.devicesService.sendCommand(device.id, activationCommand, user);
    } catch (error) {
      if (isOwnershipClaim) {
        token.claimedByUserId = null;
        await this.persistToken(token);
      }
      throw error;
    }

    token.activationCommandId = command.commandId;
    token.activationStartedAt = new Date().toISOString();
    token.activationHardwareUid = hardwareUid;
    token.nextAttemptAt = null;
    await this.persistToken(token);
    await this.devicesService.setProvisioningState(device.id, ProvisioningStatus.InProgress);

    return {
      deviceId: device.deviceId,
      hardwareUid,
      awsThingName: device.awsThingName,
      provisioningStatus: ProvisioningStatus.InProgress,
      commandId: command.commandId,
      commandStatus: command.status,
      ownershipPending: isOwnershipClaim,
      sentToAws: command.sentToAws,
      topic: command.topic
    };
  }

  async revokeToken(id: string, user: SessionUser) {
    await this.store.ready();
    const token = this.store.provisioningTokens.find((entry) => entry.id === id);
    if (!token) {
      throw new NotFoundException('Token provisioning nie istnieje.');
    }
    await this.devicesService.getAuthorizedDevice(token.deviceId, user, [
      DeviceAccessRole.Owner,
      DeviceAccessRole.Technician
    ]);
    if (token.revokedAt) {
      return this.publicToken(token);
    }
    if (token.consumedAt) {
      throw new BadRequestException('Wykorzystanego tokena nie można unieważnić.');
    }
    const revokedAt = new Date().toISOString();
    token.revokedAt = revokedAt;
    token.revokedByUserId = user.sub;
    token.claimedByUserId = null;
    await this.persistToken(token);

    if (token.activationCommandId) {
      const device = this.store.devices.find((entry) => entry.id === token.deviceId);
      const hardwareUid = token.activationHardwareUid ?? device?.hardwareUid;
      if (!device || !hardwareUid) return this.publicToken(token);
      try {
        const command = await this.devicesService.sendCommand(
          device.id,
          {
            type: 'provisioning.cancel',
            value: {
              confirm: true,
              activationId: token.id,
              hardwareUid
            }
          },
          user
        );
        token.revocationCommandId = command.commandId;
        token.revocationStartedAt = revokedAt;
        await this.persistToken(token);
      } catch {
        // Revocation remains authoritative even if the offline device cannot receive the wipe now.
      }
    }
    return this.publicToken(token);
  }

  private publicToken(token: ProvisioningTokenRecord) {
    return {
      id: token.id,
      deviceId: token.deviceId,
      tokenHint: token.tokenHint,
      expiresAt: token.expiresAt,
      maxAttempts: token.maxAttempts,
      attempts: token.attempts,
      lastAttemptAt: token.lastAttemptAt,
      nextAttemptAt: token.nextAttemptAt,
      activationPending: Boolean(token.activationCommandId && !token.consumedAt),
      activationStartedAt: token.activationStartedAt,
      activationHardwareUid: token.activationHardwareUid,
      ownershipPending: Boolean(token.claimedByUserId && !token.consumedAt),
      consumedAt: token.consumedAt,
      revokedAt: token.revokedAt,
      revokedByUserId: token.revokedByUserId,
      revocationPending: Boolean(token.revocationCommandId && !token.revocationCompletedAt),
      revocationCommandId: token.revocationCommandId,
      revocationStartedAt: token.revocationStartedAt,
      revocationCompletedAt: token.revocationCompletedAt,
      createdByUserId: token.createdByUserId,
      createdAt: token.createdAt
    };
  }

  private hashToken(token: string) {
    return createHash('sha256').update(token.trim().toUpperCase(), 'utf8').digest('hex');
  }

  private retryDelaySeconds(attempts: number) {
    return Math.min(2 ** Math.min(attempts, 6), MAX_RETRY_DELAY_SECONDS);
  }

  private async assertRequestRateLimit(userId: string) {
    const now = Date.now();

    if (this.prisma?.shouldUsePrisma()) {
      const windowStartedAt =
        Math.floor(now / UNKNOWN_ATTEMPT_WINDOW_MS) * UNKNOWN_ATTEMPT_WINDOW_MS;
      const key = this.hashToken(`${userId}:${windowStartedAt}`);
      const expiresAt = new Date(windowStartedAt + UNKNOWN_ATTEMPT_WINDOW_MS);
      const rateLimit = await this.prisma.provisioningRateLimit.upsert({
        where: { key },
        create: { key, attempts: 1, expiresAt },
        update: { attempts: { increment: 1 }, expiresAt }
      });
      await this.prisma.provisioningRateLimit.deleteMany({
        where: { expiresAt: { lt: new Date(now - UNKNOWN_ATTEMPT_WINDOW_MS) } }
      });
      if (rateLimit.attempts > UNKNOWN_ATTEMPT_LIMIT) {
        throw new BadRequestException(
          'Przekroczono limit prób aktywacji. Spróbuj ponownie za minutę.'
        );
      }
      return;
    }

    const attempts = (this.requestAttempts.get(userId) ?? []).filter(
      (timestamp) => now - timestamp < UNKNOWN_ATTEMPT_WINDOW_MS
    );
    if (attempts.length >= UNKNOWN_ATTEMPT_LIMIT) {
      throw new BadRequestException(
        'Przekroczono limit prób aktywacji. Spróbuj ponownie za minutę.'
      );
    }
    attempts.push(now);
    this.requestAttempts.set(userId, attempts);
  }

  private async ensurePersistentUser(user: SessionUser) {
    if (!this.prisma?.shouldUsePrisma()) {
      return user.sub;
    }

    const sourceUser =
      this.store.users.find((entry) => entry.id === user.sub) ??
      this.store.users.find((entry) => entry.email === user.email.toLowerCase());
    if (!sourceUser) {
      throw new BadRequestException('Użytkownik sesji nie istnieje w magazynie aplikacji.');
    }

    const persistentUser = await this.prisma.user.upsert({
      where: { email: sourceUser.email },
      create: {
        id: sourceUser.id,
        email: sourceUser.email,
        name: sourceUser.name,
        passwordHash: sourceUser.passwordHash,
        systemRole: sourceUser.systemRole,
        refreshTokenHash: sourceUser.refreshTokenHash ?? null,
        createdAt: new Date(sourceUser.createdAt)
      },
      update: {
        name: sourceUser.name,
        systemRole: sourceUser.systemRole
      },
      select: { id: true }
    });

    return persistentUser.id;
  }

  private async persistToken(token: ProvisioningTokenRecord) {
    if (!this.prisma?.shouldUsePrisma()) {
      return;
    }

    await this.prisma.provisioningToken.upsert({
      where: { id: token.id },
      create: {
        id: token.id,
        deviceId: token.deviceId,
        tokenHash: token.tokenHash,
        tokenHint: token.tokenHint,
        expiresAt: new Date(token.expiresAt),
        maxAttempts: token.maxAttempts,
        attempts: token.attempts,
        lastAttemptAt: token.lastAttemptAt ? new Date(token.lastAttemptAt) : null,
        nextAttemptAt: token.nextAttemptAt ? new Date(token.nextAttemptAt) : null,
        activationCommandId: token.activationCommandId,
        activationStartedAt: token.activationStartedAt ? new Date(token.activationStartedAt) : null,
        activationHardwareUid: token.activationHardwareUid,
        claimedByUserId: token.claimedByUserId ?? null,
        consumedAt: token.consumedAt ? new Date(token.consumedAt) : null,
        revokedAt: token.revokedAt ? new Date(token.revokedAt) : null,
        revokedByUserId: token.revokedByUserId,
        revocationCommandId: token.revocationCommandId,
        revocationStartedAt: token.revocationStartedAt ? new Date(token.revocationStartedAt) : null,
        revocationCompletedAt: token.revocationCompletedAt
          ? new Date(token.revocationCompletedAt)
          : null,
        createdByUserId: token.createdByUserId,
        createdAt: new Date(token.createdAt)
      },
      update: {
        attempts: token.attempts,
        lastAttemptAt: token.lastAttemptAt ? new Date(token.lastAttemptAt) : null,
        nextAttemptAt: token.nextAttemptAt ? new Date(token.nextAttemptAt) : null,
        activationCommandId: token.activationCommandId,
        activationStartedAt: token.activationStartedAt ? new Date(token.activationStartedAt) : null,
        activationHardwareUid: token.activationHardwareUid,
        claimedByUserId: token.claimedByUserId ?? null,
        consumedAt: token.consumedAt ? new Date(token.consumedAt) : null,
        revokedAt: token.revokedAt ? new Date(token.revokedAt) : null,
        revokedByUserId: token.revokedByUserId,
        revocationCommandId: token.revocationCommandId,
        revocationStartedAt: token.revocationStartedAt ? new Date(token.revocationStartedAt) : null,
        revocationCompletedAt: token.revocationCompletedAt
          ? new Date(token.revocationCompletedAt)
          : null
      }
    });
  }
}
