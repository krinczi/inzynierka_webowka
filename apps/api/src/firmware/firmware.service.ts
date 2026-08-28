import { ConflictException, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { AwsIotService } from '../aws/aws-iot.service';
import { PrismaService } from '../common/prisma/prisma.service';
import { MockDataStore } from '../common/store/mock-data.store';
import {
  FirmwareRecord,
  FirmwareReleaseStatus,
  FirmwareStorageStatus,
  JobStatus,
  SessionUser
} from '../common/types';
import { FirmwarePackageService } from './firmware-package.service';
import { JobsService } from '../jobs/jobs.service';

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
    private readonly jobsService: JobsService,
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
    if (
      existing?.storageStatus === FirmwareStorageStatus.Uploaded &&
      existing.s3Key &&
      existing.checksum === metadata.checksum
    ) {
      return this.withDeploymentState(existing);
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
      releaseStatus: FirmwareReleaseStatus.Active,
      deprecatedAt: null,
      deprecatedByUserId: null,
      createdAt: new Date().toISOString()
    };
    this.store.firmware.push(firmware);
    await this.persist(firmware);
    return this.withDeploymentState(firmware);
  }

  trustAnchorInfo() {
    return this.packageService.trustAnchorInfo();
  }

  async deprecate(id: string, user: SessionUser, cancelActiveJobs: boolean) {
    await this.store.ready();
    const activeJobs = (this.store.jobs ?? []).filter(
      (job) =>
        job.firmwareId === id &&
        ![
          JobStatus.Succeeded,
          JobStatus.Failed,
          JobStatus.RolledBack,
          JobStatus.Rejected,
          JobStatus.Canceled,
          JobStatus.TimedOut
        ].includes(job.status)
    );
    if (activeJobs.length > 0 && !cancelActiveJobs) {
      throw new ConflictException(
        'Wydanie ma aktywne joby. Potwierdź ich kontrolowane anulowanie.'
      );
    }

    const firmware = await this.setReleaseStatus(id, FirmwareReleaseStatus.Deprecated, user);
    const canceledJobIds: string[] = [];
    const blockedJobs: Array<{ id: string; status: JobStatus }> = [];
    for (const job of activeJobs) {
      if (
        [
          JobStatus.Queued,
          JobStatus.Downloading,
          JobStatus.InProgress,
          JobStatus.Retrying
        ].includes(job.status)
      ) {
        await this.jobsService.cancel(job.id, user);
        canceledJobIds.push(job.id);
      } else {
        blockedJobs.push({ id: job.id, status: job.status });
      }
    }
    return { ...firmware, canceledJobIds, blockedJobs };
  }

  async restore(id: string, user: SessionUser) {
    return this.setReleaseStatus(id, FirmwareReleaseStatus.Active, user);
  }

  private async setReleaseStatus(id: string, status: FirmwareReleaseStatus, user: SessionUser) {
    await this.store.ready();
    const firmware = this.store.firmware.find((entry) => entry.id === id);
    if (!firmware) {
      throw new NotFoundException('Wydanie firmware nie istnieje.');
    }
    if (firmware.releaseStatus === status) {
      return this.withDeploymentState(firmware);
    }

    firmware.releaseStatus = status;
    firmware.deprecatedAt =
      status === FirmwareReleaseStatus.Deprecated ? new Date().toISOString() : null;
    firmware.deprecatedByUserId = status === FirmwareReleaseStatus.Deprecated ? user.sub : null;
    await this.persist(firmware);
    return this.withDeploymentState(firmware);
  }

  private withDeploymentState(firmware: FirmwareRecord) {
    const releaseStatus = firmware.releaseStatus ?? FirmwareReleaseStatus.Active;
    return {
      ...firmware,
      releaseStatus,
      deprecatedAt: firmware.deprecatedAt ?? null,
      deprecatedByUserId: firmware.deprecatedByUserId ?? null,
      deployable:
        releaseStatus === FirmwareReleaseStatus.Active &&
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
      releaseStatus: firmware.releaseStatus,
      deprecatedAt: firmware.deprecatedAt ? new Date(firmware.deprecatedAt) : null,
      deprecatedByUserId: firmware.deprecatedByUserId,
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
