import { ConflictException } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AwsIotService } from '../aws/aws-iot.service';
import { MockDataStore } from '../common/store/mock-data.store';
import { FirmwareReleaseStatus, FirmwareStorageStatus, SystemRole } from '../common/types';
import { FirmwarePackageService } from './firmware-package.service';
import { FirmwareService } from './firmware.service';

describe('FirmwareService', () => {
  const metadata = {
    version: '2',
    imageVersion: 2,
    fileName: 'firmware-v2.ota.bin',
    sizeBytes: 4096,
    checksum: `sha256:${'a'.repeat(64)}`,
    payloadChecksum: `sha256:${'b'.repeat(64)}`,
    signingKeyFingerprint: 'trust-anchor-fingerprint'
  };
  let store: MockDataStore;
  let packageService: FirmwarePackageService;
  let aws: AwsIotService;

  beforeEach(() => {
    store = {
      ready: vi.fn().mockResolvedValue(undefined),
      firmware: []
    } as unknown as MockDataStore;
    packageService = {
      validate: vi.fn().mockReturnValue(metadata),
      trustAnchorInfo: vi.fn()
    } as unknown as FirmwarePackageService;
    aws = {
      uploadFirmwareArtifact: vi.fn(),
      isFirmwareDistributionConfigured: vi.fn()
    } as unknown as AwsIotService;
  });

  it('keeps a verified package non-deployable when S3 is not configured', async () => {
    vi.mocked(aws.uploadFirmwareArtifact).mockResolvedValue({
      uploaded: false,
      key: 'firmware/key'
    });
    vi.mocked(aws.isFirmwareDistributionConfigured).mockReturnValue(false);
    const service = new FirmwareService(store, packageService, aws);

    const result = await service.upload({
      originalname: 'firmware-v2.ota.bin',
      buffer: Buffer.alloc(4096),
      size: 4096
    });

    expect(result).toMatchObject({
      storageStatus: FirmwareStorageStatus.Validated,
      deployable: false,
      s3Key: undefined
    });
  });

  it('marks a package deployable only after a successful S3 upload', async () => {
    vi.mocked(aws.uploadFirmwareArtifact).mockResolvedValue({
      uploaded: true,
      key: 'firmware/stm32/v2/package.ota.bin'
    });
    vi.mocked(aws.isFirmwareDistributionConfigured).mockReturnValue(true);
    const service = new FirmwareService(store, packageService, aws);

    const result = await service.upload({
      originalname: 'firmware-v2.ota.bin',
      buffer: Buffer.alloc(4096),
      size: 4096
    });

    expect(result).toMatchObject({
      storageStatus: FirmwareStorageStatus.Uploaded,
      deployable: true
    });
    expect(result.s3Key).toContain('/v2/');
  });

  it('rejects reuse of an image version for different signed bytes', async () => {
    store.firmware.push({
      id: 'existing',
      ...metadata,
      checksum: `sha256:${'c'.repeat(64)}`,
      storageStatus: FirmwareStorageStatus.Uploaded,
      createdAt: new Date().toISOString()
    });
    const service = new FirmwareService(store, packageService, aws);

    await expect(
      service.upload({
        originalname: 'firmware-v2.ota.bin',
        buffer: Buffer.alloc(4096),
        size: 4096
      })
    ).rejects.toBeInstanceOf(ConflictException);
    expect(aws.uploadFirmwareArtifact).not.toHaveBeenCalled();
  });

  it('returns an already uploaded identical package without uploading it to S3 again', async () => {
    vi.mocked(aws.isFirmwareDistributionConfigured).mockReturnValue(true);
    store.firmware.push({
      id: 'existing',
      ...metadata,
      s3Key: 'firmware/stm32/v2/existing.ota.bin',
      storageStatus: FirmwareStorageStatus.Uploaded,
      createdAt: new Date().toISOString()
    });
    const service = new FirmwareService(store, packageService, aws);

    const result = await service.upload({
      originalname: 'firmware-v2.ota.bin',
      buffer: Buffer.alloc(4096),
      size: 4096
    });

    expect(aws.uploadFirmwareArtifact).not.toHaveBeenCalled();
    expect(result).toMatchObject({
      id: 'existing',
      deployable: true,
      storageStatus: FirmwareStorageStatus.Uploaded
    });
  });

  it('blocks new deployments while a release is deprecated and allows an explicit restore', async () => {
    vi.mocked(aws.isFirmwareDistributionConfigured).mockReturnValue(true);
    store.firmware.push({
      id: 'existing',
      ...metadata,
      s3Key: 'firmware/stm32/v2/existing.ota.bin',
      storageStatus: FirmwareStorageStatus.Uploaded,
      releaseStatus: FirmwareReleaseStatus.Active,
      deprecatedAt: null,
      deprecatedByUserId: null,
      createdAt: new Date().toISOString()
    });
    const service = new FirmwareService(store, packageService, aws);
    const user = {
      sub: 'admin-1',
      email: 'admin@example.com',
      systemRole: SystemRole.SystemAdmin
    };

    await expect(service.deprecate('existing', user)).resolves.toMatchObject({
      releaseStatus: FirmwareReleaseStatus.Deprecated,
      deployable: false,
      deprecatedByUserId: user.sub
    });
    await expect(service.restore('existing', user)).resolves.toMatchObject({
      releaseStatus: FirmwareReleaseStatus.Active,
      deployable: true,
      deprecatedAt: null
    });
  });
});
