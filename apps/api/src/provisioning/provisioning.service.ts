import { BadRequestException, Injectable, Optional } from '@nestjs/common';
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
      consumedAt: null,
      createdByUserId: persistentCreatorId,
      createdAt: now.toISOString()
    };

    for (const existing of this.store.provisioningTokens) {
      if (existing.deviceId === device.id && !existing.consumedAt) {
        existing.consumedAt = now.toISOString();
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
    this.assertRequestRateLimit(user.sub);

    const now = new Date();
    const tokenHash = this.hashToken(dto.token);
    const token = this.store.provisioningTokens.find((entry) => entry.tokenHash === tokenHash);

    if (
      !token ||
      token.consumedAt ||
      new Date(token.expiresAt).getTime() <= now.getTime() ||
      token.attempts >= token.maxAttempts
    ) {
      throw new BadRequestException('Token provisioning jest nieprawidłowy lub niedostępny.');
    }

    if (token.nextAttemptAt && new Date(token.nextAttemptAt).getTime() > now.getTime()) {
      throw new BadRequestException(
        `Kolejna próba będzie możliwa po ${new Date(token.nextAttemptAt).toISOString()}.`
      );
    }

    const device = await this.devicesService.getAuthorizedDevice(token.deviceId, user, [
      DeviceAccessRole.Owner,
      DeviceAccessRole.Technician
    ]);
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

    await this.persistToken(token);
    const command = await this.devicesService.sendCommand(
      device.id,
      {
        type: 'provisioning.apply',
        value: {
          activationId: token.id,
          hardwareUid
        }
      },
      user
    );

    token.consumedAt = new Date().toISOString();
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
      sentToAws: command.sentToAws,
      topic: command.topic
    };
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
      consumedAt: token.consumedAt,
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

  private assertRequestRateLimit(userId: string) {
    const now = Date.now();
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
        consumedAt: token.consumedAt ? new Date(token.consumedAt) : null,
        createdByUserId: token.createdByUserId,
        createdAt: new Date(token.createdAt)
      },
      update: {
        attempts: token.attempts,
        lastAttemptAt: token.lastAttemptAt ? new Date(token.lastAttemptAt) : null,
        nextAttemptAt: token.nextAttemptAt ? new Date(token.nextAttemptAt) : null,
        consumedAt: token.consumedAt ? new Date(token.consumedAt) : null
      }
    });
  }
}
