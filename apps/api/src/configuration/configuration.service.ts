import { BadRequestException, Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { AwsIotService } from '../aws/aws-iot.service';
import { MockDataStore } from '../common/store/mock-data.store';
import { DeviceAccessRole, DeviceConfiguration, SessionUser } from '../common/types';
import { DevicesService } from '../devices/devices.service';
import { UpdateConfigurationDto } from './dto/update-configuration.dto';

@Injectable()
export class ConfigurationService {
  constructor(
    private readonly store: MockDataStore,
    private readonly devicesService: DevicesService,
    private readonly awsIotService: AwsIotService
  ) {}

  async get(deviceId: string, user: SessionUser) {
    const device = await this.devicesService.getAuthorizedDevice(deviceId, user);
    return {
      version: device.configurationVersion,
      desired: device.configuration.desired,
      reported: device.configuration.reported,
      shadowSync: this.awsIotService.isConfigured().iotEndpointConfigured
    };
  }

  async history(deviceId: string, user: SessionUser) {
    await this.devicesService.getAuthorizedDevice(deviceId, user);
    return this.store.configurationHistory
      .filter((entry) => entry.deviceId === deviceId)
      .sort((left, right) => right.createdAt.localeCompare(left.createdAt));
  }

  async update(deviceId: string, dto: UpdateConfigurationDto, user: SessionUser) {
    const device = await this.devicesService.getAuthorizedDevice(deviceId, user, [
      DeviceAccessRole.Owner,
      DeviceAccessRole.Technician,
      DeviceAccessRole.Operator
    ]);
    const desired: DeviceConfiguration = {
      telemetry: dto.telemetry ?? device.configuration.desired.telemetry,
      diagnostics: dto.diagnostics ?? device.configuration.desired.diagnostics,
      network: dto.network ?? device.configuration.desired.network,
      firmware: dto.firmware ?? device.configuration.desired.firmware
    };

    if (desired.telemetry.enabledMetrics.length === 0) {
      throw new BadRequestException('Co najmniej jeden parametr telemetrii musi być włączony.');
    }

    device.configuration.desired = desired;
    device.configurationVersion += 1;
    device.updatedAt = new Date().toISOString();
    this.store.configurationHistory.push({
      id: randomUUID(),
      deviceId,
      version: device.configurationVersion,
      desired,
      changedByUserId: user.sub,
      createdAt: device.updatedAt
    });

    await this.awsIotService.updateDeviceShadow(device.deviceId, desired);

    return {
      version: device.configurationVersion,
      desired,
      reported: device.configuration.reported
    };
  }
}
