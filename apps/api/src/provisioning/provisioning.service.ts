import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { MockDataStore } from '../common/store/mock-data.store';
import { DeviceAccessRole, ProvisioningStatus, SessionUser } from '../common/types';
import { DevicesService } from '../devices/devices.service';
import { ActivateDeviceDto } from './dto/activate-device.dto';
import { CreateProvisioningTokenDto } from './dto/create-provisioning-token.dto';

@Injectable()
export class ProvisioningService {
  constructor(
    private readonly store: MockDataStore,
    private readonly devicesService: DevicesService
  ) {}

  async list(user: SessionUser) {
    await this.store.ready();
    const devices = await this.devicesService.list(user);
    const allowed = new Set(devices.map((device) => device.id));
    return this.store.provisioningTokens
      .filter((token) => allowed.has(token.deviceId))
      .sort((left, right) => right.createdAt.localeCompare(left.createdAt));
  }

  async createToken(dto: CreateProvisioningTokenDto, user: SessionUser) {
    const device = await this.devicesService.getAuthorizedDevice(dto.deviceId, user, [
      DeviceAccessRole.Owner,
      DeviceAccessRole.Technician
    ]);
    const now = new Date();
    const token = {
      id: randomUUID(),
      deviceId: device.id,
      token: `ACT-${randomUUID().slice(0, 8).toUpperCase()}`,
      expiresAt: new Date(now.getTime() + dto.expiresInMinutes * 60_000).toISOString(),
      maxAttempts: 5,
      attempts: 0,
      consumedAt: null,
      createdByUserId: user.sub,
      createdAt: now.toISOString()
    };

    device.provisioningStatus = ProvisioningStatus.TokenIssued;
    device.updatedAt = now.toISOString();
    this.store.provisioningTokens.push(token);
    return token;
  }

  async activate(dto: ActivateDeviceDto) {
    await this.store.ready();
    const token = this.store.provisioningTokens.find((entry) => entry.token === dto.token);

    if (!token) {
      throw new NotFoundException('Token provisioning nie istnieje.');
    }
    if (token.consumedAt) {
      throw new BadRequestException('Token został już wykorzystany.');
    }
    if (new Date(token.expiresAt).getTime() < Date.now()) {
      throw new BadRequestException('Token wygasł.');
    }
    if (token.attempts >= token.maxAttempts) {
      throw new BadRequestException('Przekroczono limit prób użycia tokenu.');
    }

    token.attempts += 1;
    const device = this.store.devices.find((entry) => entry.id === token.deviceId);
    if (!device || device.serialNumber !== dto.serialNumber) {
      throw new BadRequestException('Token nie pasuje do numeru seryjnego urządzenia.');
    }

    token.consumedAt = new Date().toISOString();
    device.provisioningStatus = ProvisioningStatus.Provisioned;
    device.awsThingName = device.awsThingName ?? `thing-${device.deviceId}`;
    device.updatedAt = token.consumedAt;

    return {
      deviceId: device.deviceId,
      awsThingName: device.awsThingName,
      provisioningStatus: device.provisioningStatus
    };
  }
}
