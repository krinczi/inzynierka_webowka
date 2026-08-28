import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  Optional
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { AwsIotService } from '../aws/aws-iot.service';
import { PrismaService } from '../common/prisma/prisma.service';
import { MockDataStore } from '../common/store/mock-data.store';
import {
  ConfigurationSyncStatus,
  ConfigurationHistoryRecord,
  DeviceAccessRole,
  DeviceConfiguration,
  DeviceRecord,
  SessionUser
} from '../common/types';
import { DevicesService } from '../devices/devices.service';
import {
  buildDesiredConfigurationMessage,
  validateNetworkConfiguration
} from './configuration.contract';
import { UpdateConfigurationDto } from './dto/update-configuration.dto';

@Injectable()
export class ConfigurationService {
  constructor(
    private readonly store: MockDataStore,
    private readonly devicesService: DevicesService,
    private readonly awsIotService: AwsIotService,
    @Optional() private readonly prisma?: PrismaService
  ) {}

  async get(deviceId: string, user: SessionUser) {
    const device = await this.devicesService.getAuthorizedDevice(deviceId, user);
    return {
      version: device.configurationVersion,
      desired: device.configuration.desired,
      reported: device.configuration.reported,
      sync: device.configurationSync,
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
    await this.assertPersistentDeviceExists(device);
    const currentVersion = Math.max(
      device.configurationVersion,
      device.configurationSync.requestVersion,
      device.configurationSync.reportedVersion
    );
    if (dto.baseVersion !== currentVersion) {
      throw new ConflictException({
        message:
          'Konfiguracja została w międzyczasie zmieniona. Pobierz bieżącą wersję i ponów zapis.',
        currentVersion
      });
    }
    const desired: DeviceConfiguration = {
      telemetry: dto.telemetry ?? device.configuration.desired.telemetry,
      diagnostics: dto.diagnostics ?? device.configuration.desired.diagnostics,
      network: dto.network ?? device.configuration.desired.network,
      firmware: dto.firmware ?? device.configuration.desired.firmware
    };

    if (desired.telemetry.enabledMetrics.length === 0) {
      throw new BadRequestException('Co najmniej jeden parametr telemetrii musi być włączony.');
    }
    if (device.capabilities) {
      const registered = new Set(device.capabilities.metrics.map((metric) => metric.id));
      const unsupported = desired.telemetry.enabledMetrics.filter(
        (metric) => !registered.has(metric)
      );
      if (unsupported.length > 0) {
        throw new BadRequestException(
          `Urządzenie nie zarejestrowało metryk: ${unsupported.join(', ')}.`
        );
      }
    }
    validateNetworkConfiguration(desired.network);

    const restoredFrom = dto.restoredFromVersion
      ? this.store.configurationHistory.find(
          (entry) => entry.deviceId === deviceId && entry.version === dto.restoredFromVersion
        )
      : undefined;
    if (dto.restoredFromVersion && !restoredFrom) {
      throw new BadRequestException('Wskazana wersja konfiguracji nie istnieje.');
    }
    if (restoredFrom && !this.configurationsEqual(desired, restoredFrom.desired)) {
      throw new BadRequestException(
        'Przywracana konfiguracja nie jest zgodna ze wskazaną wersją historii.'
      );
    }

    if (this.configurationsEqual(desired, device.configuration.desired)) {
      return {
        version: device.configurationVersion,
        desired: device.configuration.desired,
        reported: device.configuration.reported,
        sync: device.configurationSync,
        delivery: {
          sentToAws: false,
          unchanged: true
        }
      };
    }

    const nextVersion = currentVersion + 1;
    const desiredMessage = buildDesiredConfigurationMessage(device.deviceId, nextVersion, desired);
    const delivery = await this.awsIotService.updateDeviceShadow(device.deviceId, desiredMessage);
    const changedAt = new Date().toISOString();
    const historyEntry = {
      id: randomUUID(),
      deviceId,
      version: nextVersion,
      desired,
      changedByUserId: user.sub,
      changeReason:
        dto.changeReason?.trim() ||
        (dto.restoredFromVersion
          ? `Przywrócenie konfiguracji z wersji v${dto.restoredFromVersion}.`
          : 'Ręczna zmiana konfiguracji.'),
      restoredFromVersion: dto.restoredFromVersion ?? null,
      createdAt: changedAt
    };

    device.configuration.desired = desired;
    device.configurationVersion = nextVersion;
    device.configurationSync = {
      ...device.configurationSync,
      status: ConfigurationSyncStatus.Pending,
      requestVersion: nextVersion,
      message: delivery.sentToAws
        ? 'Konfiguracja wysłana; oczekiwanie na odpowiedź urządzenia.'
        : 'Konfiguracja zapisana lokalnie; transport AWS IoT nie jest skonfigurowany.',
      reportedAt: null
    };
    device.updatedAt = changedAt;
    this.store.configurationHistory.push(historyEntry);
    await this.persistConfiguration(device);
    await this.persistHistoryEntry(historyEntry);

    return {
      version: device.configurationVersion,
      desired,
      reported: device.configuration.reported,
      sync: device.configurationSync,
      delivery
    };
  }

  private async persistHistoryEntry(entry: ConfigurationHistoryRecord) {
    if (!this.prisma?.shouldUsePrisma()) {
      return;
    }

    await this.prisma.configurationHistory.upsert({
      where: { id: entry.id },
      create: {
        id: entry.id,
        deviceId: entry.deviceId,
        version: entry.version,
        desired: JSON.parse(JSON.stringify(entry.desired)),
        changedByUserId: entry.changedByUserId,
        changeReason: entry.changeReason,
        restoredFromVersion: entry.restoredFromVersion,
        createdAt: new Date(entry.createdAt)
      },
      update: {
        desired: JSON.parse(JSON.stringify(entry.desired)),
        changeReason: entry.changeReason,
        restoredFromVersion: entry.restoredFromVersion
      }
    });
  }

  private async persistConfiguration(
    device: Awaited<ReturnType<DevicesService['getAuthorizedDevice']>>
  ) {
    if (!this.prisma?.shouldUsePrisma()) {
      return;
    }

    await this.prisma.device.update({
      where: { id: device.id },
      data: {
        configurationVersion: device.configurationVersion,
        configurationDesired: JSON.parse(JSON.stringify(device.configuration.desired)),
        configurationReported: JSON.parse(JSON.stringify(device.configuration.reported)),
        configurationRequestVersion: device.configurationSync.requestVersion,
        configurationReportedVersion: device.configurationSync.reportedVersion,
        configurationSyncStatus: device.configurationSync.status,
        configurationSyncMessage: device.configurationSync.message,
        configurationReportedAt: device.configurationSync.reportedAt
          ? new Date(device.configurationSync.reportedAt)
          : null,
        updatedAt: new Date(device.updatedAt)
      }
    });
  }

  private async assertPersistentDeviceExists(device: DeviceRecord) {
    if (!this.prisma?.shouldUsePrisma()) {
      return;
    }

    const persisted = await this.prisma.device.findUnique({
      where: { id: device.id },
      select: { id: true }
    });
    if (!persisted) {
      throw new NotFoundException(
        'Urz\u0105dzenie nie istnieje w aktywnej bazie danych. Od\u015bwie\u017c list\u0119 urz\u0105dze\u0144.'
      );
    }
  }

  private nextConfigurationVersion(device: DeviceRecord) {
    return (
      Math.max(
        device.configurationVersion,
        device.configurationSync.requestVersion,
        device.configurationSync.reportedVersion
      ) + 1
    );
  }

  private configurationsEqual(left: DeviceConfiguration, right: DeviceConfiguration) {
    return isDeepStrictEqual(left, right);
  }
}
