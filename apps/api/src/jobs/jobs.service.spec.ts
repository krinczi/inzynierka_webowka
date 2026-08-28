import { BadRequestException, ConflictException } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AwsIotService } from '../aws/aws-iot.service';
import { MockDataStore } from '../common/store/mock-data.store';
import {
  ConnectionStatus,
  DeviceLifecycleStatus,
  FirmwareIntegrityStatus,
  FirmwareStorageStatus,
  JobStatus,
  LogLevel,
  ProvisioningStatus,
  SystemRole
} from '../common/types';
import { DevicesService } from '../devices/devices.service';
import { PrismaService } from '../common/prisma/prisma.service';
import { JobsService } from './jobs.service';

describe('JobsService firmware OTA', () => {
  let store: MockDataStore;
  let devices: DevicesService;
  let aws: AwsIotService;

  const device = {
    id: 'device-db-id',
    deviceId: 'stm32h753zi-dev-01',
    serialNumber: 'STM-01',
    name: 'STM32 test',
    status: DeviceLifecycleStatus.Active,
    connectionStatus: ConnectionStatus.Online,
    lastSeenAt: null,
    firmwareVersion: '1',
    configurationVersion: 1,
    awsThingName: 'stm32h753zi-dev-01',
    awsIotConnected: true,
    hardwareUid: null,
    debugMode: { enabled: false, expiresAt: null, logLevel: LogLevel.Info },
    currentJobId: null,
    provisioningStatus: ProvisioningStatus.Provisioned,
    configuration: {
      desired: {
        telemetry: { frequencySeconds: 60, enabledMetrics: ['temperature'] },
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
        telemetry: { frequencySeconds: 60, enabledMetrics: ['temperature'] },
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
      status: 'APPLIED' as const,
      requestVersion: 1,
      reportedVersion: 1,
      message: null,
      reportedAt: null
    },
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString()
  };
  const firmware = {
    id: 'firmware-2',
    version: '2',
    imageVersion: 2,
    fileName: 'firmware-v2.ota.bin',
    sizeBytes: 4096,
    checksum: `sha256:${'a'.repeat(64)}`,
    payloadChecksum: `sha256:${'b'.repeat(64)}`,
    signingKeyFingerprint: 'fingerprint',
    s3Key: 'firmware/stm32/v2/package.ota.bin',
    storageStatus: FirmwareStorageStatus.Uploaded,
    createdAt: new Date().toISOString()
  };
  const user = {
    sub: 'admin-id',
    email: 'admin@example.com',
    systemRole: SystemRole.SystemAdmin
  };

  beforeEach(() => {
    device.currentJobId = null;
    device.awsThingName = 'stm32h753zi-dev-01';
    store = {
      ready: vi.fn().mockResolvedValue(undefined),
      users: [
        {
          id: user.sub,
          email: user.email,
          name: 'Administrator',
          passwordHash: 'password-hash',
          systemRole: user.systemRole,
          createdAt: new Date().toISOString()
        }
      ],
      devices: [device],
      firmware: [{ ...firmware }],
      jobs: [],
      jobHistory: []
    } as unknown as MockDataStore;
    devices = {
      getAuthorizedDevice: vi.fn().mockResolvedValue(device),
      list: vi.fn(),
      sendCommand: vi.fn().mockResolvedValue({ sentToAws: true })
    } as unknown as DevicesService;
    aws = {
      createIotJob: vi.fn().mockResolvedValue({ sentToAws: true, topic: 'jobs/topic' }),
      isFirmwareDistributionConfigured: vi.fn().mockReturnValue(true),
      createFirmwareIotJob: vi.fn().mockResolvedValue({
        sentToAws: true,
        awsJobId: 'ota-aws-job-id'
      }),
      describeFirmwareJob: vi.fn(),
      cancelFirmwareJob: vi.fn().mockResolvedValue({ canceled: true })
    } as unknown as AwsIotService;
  });

  it('creates a reserved AWS IoT Job from immutable firmware metadata', async () => {
    const service = new JobsService(store, devices, aws);

    const job = await service.create(
      {
        deviceId: device.id,
        type: 'FIRMWARE_UPDATE',
        firmwareId: firmware.id
      },
      user
    );

    expect(aws.createFirmwareIotJob).toHaveBeenCalledWith(
      expect.objectContaining({
        thingName: device.awsThingName,
        s3Key: firmware.s3Key,
        imageVersion: 2,
        packageSize: 4096,
        packageSha256: 'a'.repeat(64)
      })
    );
    expect(job).toMatchObject({
      status: JobStatus.Queued,
      integrityStatus: 'VALID',
      firmwareId: firmware.id,
      awsJobId: 'ota-aws-job-id'
    });
  });

  it('normalizes a legacy synthetic Thing name before creating an OTA job', async () => {
    device.awsThingName = `thing-${device.deviceId}`;
    const service = new JobsService(store, devices, aws);

    await service.create(
      {
        deviceId: device.id,
        type: 'FIRMWARE_UPDATE',
        firmwareId: firmware.id
      },
      user
    );

    expect(aws.createFirmwareIotJob).toHaveBeenCalledWith(
      expect.objectContaining({ thingName: device.deviceId })
    );
  });

  it('persists the parent job before its history record', async () => {
    let parentPersisted = false;
    let userPersisted = false;
    const prisma = {
      shouldUsePrisma: vi.fn().mockReturnValue(true),
      user: {
        upsert: vi.fn().mockImplementation(async () => {
          userPersisted = true;
          return { id: 'persistent-admin-id' };
        })
      },
      job: {
        upsert: vi.fn().mockImplementation(async () => {
          if (!userPersisted) {
            throw new Error('Job persisted before its creator');
          }
          await Promise.resolve();
          parentPersisted = true;
        })
      },
      jobHistory: {
        upsert: vi.fn().mockImplementation(async () => {
          if (!parentPersisted) {
            throw new Error('JobHistory persisted before Job');
          }
        })
      },
      device: {
        update: vi.fn().mockResolvedValue(undefined)
      }
    } as unknown as PrismaService;
    const service = new JobsService(store, devices, aws, prisma);

    await expect(
      service.create(
        {
          deviceId: device.id,
          type: 'FIRMWARE_UPDATE',
          firmwareId: firmware.id
        },
        user
      )
    ).resolves.toMatchObject({ awsJobId: 'ota-aws-job-id' });

    expect(prisma.user.upsert).toHaveBeenCalledOnce();
    expect(prisma.job.upsert).toHaveBeenCalledOnce();
    expect(prisma.job.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({ createdByUserId: 'persistent-admin-id' })
      })
    );
    expect(prisma.jobHistory.upsert).toHaveBeenCalledOnce();
  });

  it('refuses deployment of a package that was validated but not uploaded', async () => {
    store.firmware[0].storageStatus = FirmwareStorageStatus.Validated;
    store.firmware[0].s3Key = undefined;
    const service = new JobsService(store, devices, aws);

    await expect(
      service.create(
        {
          deviceId: device.id,
          type: 'FIRMWARE_UPDATE',
          firmwareId: firmware.id
        },
        user
      )
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(aws.createFirmwareIotJob).not.toHaveBeenCalled();
  });

  it('does not leave a local ghost job when publishing a generic job fails', async () => {
    vi.mocked(aws.createIotJob).mockRejectedValue(new Error('AWS unavailable'));
    const service = new JobsService(store, devices, aws);

    await expect(service.create({ deviceId: device.id, type: 'REBOOT' }, user)).rejects.toThrow(
      'AWS unavailable'
    );

    expect(store.jobs).toHaveLength(0);
    expect(store.jobHistory).toHaveLength(0);
    expect(device.currentJobId).toBeNull();
  });

  it('rejects a second active job for the same device', async () => {
    store.jobs.push({
      id: 'active-job',
      deviceId: device.id,
      type: 'REBOOT',
      status: JobStatus.InProgress,
      progressPercent: 10,
      integrityStatus: FirmwareIntegrityStatus.Pending,
      retryCount: 0,
      createdByUserId: user.sub,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    });
    const service = new JobsService(store, devices, aws);

    await expect(
      service.create({ deviceId: device.id, type: 'REBOOT' }, user)
    ).rejects.toBeInstanceOf(ConflictException);
    expect(aws.createIotJob).not.toHaveBeenCalled();
  });

  it('republishes a failed generic job before marking it as retrying', async () => {
    const failedJob = {
      id: 'failed-job',
      deviceId: device.id,
      type: 'REBOOT' as const,
      status: JobStatus.Failed,
      progressPercent: 100,
      integrityStatus: FirmwareIntegrityStatus.Pending,
      retryCount: 0,
      createdByUserId: user.sub,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    };
    store.jobs.push(failedJob);
    const service = new JobsService(store, devices, aws);

    const result = await service.retry(failedJob.id, user);

    expect(aws.createIotJob).toHaveBeenCalledWith(
      device.deviceId,
      expect.objectContaining({ jobId: failedJob.id, type: 'REBOOT', retryCount: 1 })
    );
    expect(result).toMatchObject({ status: JobStatus.Retrying, retryCount: 1 });
    expect(device.currentJobId).toBe(failedJob.id);
  });

  it('keeps a failed job unchanged when its retry cannot be published', async () => {
    const failedAt = new Date().toISOString();
    const failedJob = {
      id: 'failed-job',
      deviceId: device.id,
      type: 'REBOOT' as const,
      status: JobStatus.Failed,
      progressPercent: 100,
      integrityStatus: FirmwareIntegrityStatus.Pending,
      retryCount: 0,
      createdByUserId: user.sub,
      createdAt: failedAt,
      updatedAt: failedAt
    };
    store.jobs.push(failedJob);
    vi.mocked(aws.createIotJob).mockRejectedValue(new Error('AWS unavailable'));
    const service = new JobsService(store, devices, aws);

    await expect(service.retry(failedJob.id, user)).rejects.toThrow('AWS unavailable');
    expect(failedJob).toMatchObject({
      status: JobStatus.Failed,
      retryCount: 0,
      updatedAt: failedAt
    });
    expect(store.jobHistory).toHaveLength(0);
  });

  it('cancels the AWS execution and tells the STM32 to abort the matching transfer', async () => {
    const activeJob = {
      id: 'local-job-id',
      awsJobId: 'aws-job-id',
      deviceId: device.id,
      type: 'FIRMWARE_UPDATE' as const,
      status: JobStatus.Downloading,
      progressPercent: 40,
      otaPhase: 'DOWNLOADING',
      integrityStatus: FirmwareIntegrityStatus.Valid,
      retryCount: 0,
      createdByUserId: user.sub,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    };
    store.jobs.push(activeJob);
    device.currentJobId = activeJob.id;
    const service = new JobsService(store, devices, aws);

    const result = await service.cancel(activeJob.id, user);

    expect(aws.cancelFirmwareJob).toHaveBeenCalledWith('aws-job-id', device.awsThingName);
    expect(devices.sendCommand).toHaveBeenCalledWith(
      device.id,
      { type: 'jobs.cancel', value: { jobId: 'aws-job-id' } },
      user
    );
    expect(result).toMatchObject({
      status: JobStatus.CancelRequested,
      progressPercent: 40,
      otaPhase: 'CANCEL_REQUESTED'
    });
    expect(device.currentJobId).toBe(activeJob.id);
  });

  it('does not overwrite firmware reported by the device when refreshing a historical AWS job', async () => {
    device.firmwareVersion = '12';
    device.currentJobId = 'newer-active-job';
    const historicalJob = {
      id: 'historical-job',
      awsJobId: 'historical-aws-job',
      deviceId: device.id,
      type: 'FIRMWARE_UPDATE' as const,
      status: JobStatus.InProgress,
      progressPercent: 80,
      otaPhase: 'INSTALLING',
      integrityStatus: FirmwareIntegrityStatus.Valid,
      firmwareVersion: '5',
      retryCount: 0,
      createdByUserId: user.sub,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    };
    store.jobs.push(historicalJob);
    vi.mocked(aws.describeFirmwareJob).mockResolvedValue({
      status: 'SUCCEEDED',
      statusDetails: { detailsMap: { phase: 'HEALTHY' } }
    });
    const service = new JobsService(store, devices, aws);

    await service.refresh(historicalJob.id, user);

    expect(device.firmwareVersion).toBe('12');
    expect(device.currentJobId).toBe('newer-active-job');
    expect(historicalJob).toMatchObject({ status: JobStatus.Succeeded, otaPhase: 'HEALTHY' });
  });
});
