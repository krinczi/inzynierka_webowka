import { ConflictException, Injectable, Optional } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { AwsIotService } from '../aws/aws-iot.service';
import { PrismaService } from '../common/prisma/prisma.service';
import { MockDataStore } from '../common/store/mock-data.store';
import { FirmwareRecord, FirmwareStorageStatus } from '../common/types';
import { FirmwarePackageService } from './firmware-package.service';

interface UploadedFirmwareFile {
  originalname: string;
  buffer: Buffer;
  size: number;
}

@Injectable()
export class FirmwareService {
  constructor(
    private readonly store: MockDataStore,
    private readonly packageService: FirmwarePackageService,
    private readonly awsIotService: AwsIotService,
    @Optional() private readonly prisma?: PrismaService
  ) {}

  async list() {
    await this.store.ready();
    return [...this.store.firmware]
      .sort((left, right) => right.createdAt.localeCompare(left.createdAt))
      .map((entry) => this.withDeploymentState(entry));
  }

  async upload(file: UploadedFirmwareFile) {
    await this.store.ready();
    const metadata = this.packageService.validate(file.buffer, file.originalname);
    const existing = this.store.firmware.find(
      (entry) => entry.imageVersion === metadata.imageVersion
    );
    if (existing && existing.checksum !== metadata.checksum) {
      throw new ConflictException(
        `Wersja ${metadata.imageVersion} jest już przypisana do innego podpisanego pakietu.`
      );
    }

    const checksumHex = metadata.checksum.slice('sha256:'.length);
    const safeName = metadata.fileName.replace(/[^a-zA-Z0-9._-]/gu, '_');
    const s3Key =
      existing?.s3Key ??
      `firmware/stm32h753/v${metadata.imageVersion}/${checksumHex.slice(0, 16)}-${safeName}`;
    const upload = await this.awsIotService.uploadFirmwareArtifact({
      key: s3Key,
      body: file.buffer,
      checksumSha256: checksumHex
    });
    const storageStatus = upload.uploaded
      ? FirmwareStorageStatus.Uploaded
      : FirmwareStorageStatus.Validated;

    if (existing) {
      existing.s3Key = upload.uploaded ? s3Key : existing.s3Key;
      existing.storageStatus =
        existing.storageStatus === FirmwareStorageStatus.Uploaded
          ? existing.storageStatus
          : storageStatus;
      await this.persist(existing);
      return this.withDeploymentState(existing);
    }

    const firmware: FirmwareRecord = {
      id: randomUUID(),
      ...metadata,
      s3Key: upload.uploaded ? s3Key : undefined,
      storageStatus,
      createdAt: new Date().toISOString()
    };
    this.store.firmware.push(firmware);
    await this.persist(firmware);
    return this.withDeploymentState(firmware);
  }

  trustAnchorInfo() {
    return this.packageService.trustAnchorInfo();
  }

  private withDeploymentState(firmware: FirmwareRecord) {
    return {
      ...firmware,
      deployable:
        firmware.storageStatus === FirmwareStorageStatus.Uploaded &&
        Boolean(firmware.s3Key) &&
        this.awsIotService.isFirmwareDistributionConfigured()
    };
  }

  private async persist(firmware: FirmwareRecord) {
    if (!this.prisma?.shouldUsePrisma()) {
      return;
    }

    const data = {
      version: firmware.version,
      imageVersion: firmware.imageVersion,
      fileName: firmware.fileName,
      sizeBytes: firmware.sizeBytes,
      checksum: firmware.checksum,
      payloadChecksum: firmware.payloadChecksum,
      signingKeyFingerprint: firmware.signingKeyFingerprint,
      s3Key: firmware.s3Key ?? null,
      storageStatus: firmware.storageStatus,
      createdAt: new Date(firmware.createdAt)
    };
    await this.prisma.firmware.upsert({
      where: { id: firmware.id },
      create: {
        id: firmware.id,
        ...data
      },
      update: data
    });
  }
}
