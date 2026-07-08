import { Injectable, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { AwsIotService } from '../aws/aws-iot.service';
import { MockDataStore } from '../common/store/mock-data.store';
import { DeviceAccessRole, FirmwareIntegrityStatus, JobStatus, SessionUser } from '../common/types';
import { DevicesService } from '../devices/devices.service';
import { CreateJobDto } from './dto/create-job.dto';
import { JobsFilterDto } from './dto/jobs-filter.dto';

@Injectable()
export class JobsService {
  constructor(
    private readonly store: MockDataStore,
    private readonly devicesService: DevicesService,
    private readonly awsIotService: AwsIotService
  ) {}

  async list(user: SessionUser, filter: JobsFilterDto) {
    await this.store.ready();
    const devices = filter.deviceId
      ? [await this.devicesService.getAuthorizedDevice(filter.deviceId, user)]
      : await this.devicesService.list(user);
    const allowed = new Set(devices.map((device) => device.id));

    return this.store.jobs
      .filter((job) => allowed.has(job.deviceId))
      .filter((job) => !filter.status || job.status === filter.status)
      .sort((left, right) => right.createdAt.localeCompare(left.createdAt));
  }

  async details(id: string, user: SessionUser) {
    await this.store.ready();
    const job = this.store.jobs.find((entry) => entry.id === id);
    if (!job) {
      throw new NotFoundException('Job nie istnieje.');
    }
    await this.devicesService.getAuthorizedDevice(job.deviceId, user);
    return {
      ...job,
      history: this.store.jobHistory.filter((entry) => entry.jobId === id)
    };
  }

  async create(dto: CreateJobDto, user: SessionUser) {
    const device = await this.devicesService.getAuthorizedDevice(dto.deviceId, user, [
      DeviceAccessRole.Owner,
      DeviceAccessRole.Technician,
      DeviceAccessRole.Operator
    ]);
    const now = new Date().toISOString();
    const job = {
      id: randomUUID(),
      deviceId: device.id,
      type: dto.type,
      status: JobStatus.Queued,
      progressPercent: 0,
      s3Key: dto.s3Key,
      firmwareVersion: dto.firmwareVersion,
      checksum: dto.checksum,
      integrityStatus: FirmwareIntegrityStatus.Pending,
      retryCount: 0,
      createdByUserId: user.sub,
      createdAt: now,
      updatedAt: now
    };

    this.store.jobs.push(job);
    this.store.jobHistory.push({
      id: randomUUID(),
      jobId: job.id,
      status: JobStatus.Queued,
      message: 'Job zapisany i gotowy do wysłania do AWS IoT Jobs.',
      createdAt: now
    });
    device.currentJobId = job.id;
    device.updatedAt = now;

    await this.awsIotService.createIotJob(device.deviceId, {
      type: dto.type,
      s3Key: dto.s3Key,
      firmwareVersion: dto.firmwareVersion,
      checksum: dto.checksum
    });

    return job;
  }

  async retry(id: string, user: SessionUser) {
    const job = this.store.jobs.find((entry) => entry.id === id);
    if (!job) {
      throw new NotFoundException('Job nie istnieje.');
    }
    await this.devicesService.getAuthorizedDevice(job.deviceId, user, [
      DeviceAccessRole.Owner,
      DeviceAccessRole.Technician,
      DeviceAccessRole.Operator
    ]);
    job.retryCount += 1;
    job.status = JobStatus.Retrying;
    job.updatedAt = new Date().toISOString();
    this.store.jobHistory.push({
      id: randomUUID(),
      jobId: id,
      status: JobStatus.Retrying,
      message: `Ponowienie operacji numer ${job.retryCount}.`,
      createdAt: job.updatedAt
    });
    return job;
  }
}
