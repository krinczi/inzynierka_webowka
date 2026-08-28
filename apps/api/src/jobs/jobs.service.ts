import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  Optional
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { AwsIotService } from '../aws/aws-iot.service';
import { PrismaService } from '../common/prisma/prisma.service';
import { MockDataStore } from '../common/store/mock-data.store';
import {
  DeviceAccessRole,
  DeviceRecord,
  FirmwareIntegrityStatus,
  FirmwareReleaseStatus,
  FirmwareStorageStatus,
  JobHistoryRecord,
  JobRecord,
  JobStatus,
  SessionUser
} from '../common/types';
import { DevicesService } from '../devices/devices.service';
import { CreateJobDto } from './dto/create-job.dto';
import { CreateRollbackJobDto } from './dto/create-rollback-job.dto';
import { JobsFilterDto } from './dto/jobs-filter.dto';

@Injectable()
export class JobsService {
  private readonly jobCreationInProgress = new Set<string>();

  constructor(
    private readonly store: MockDataStore,
    private readonly devicesService: DevicesService,
    private readonly awsIotService: AwsIotService,
    @Optional() private readonly prisma?: PrismaService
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
    if (this.jobCreationInProgress.has(device.id)) {
      throw new ConflictException('Dla tego urządzenia trwa już tworzenie innego joba.');
    }

    this.jobCreationInProgress.add(device.id);
    try {
      this.assertNoActiveJob(device);
      const createdByUserId = await this.ensurePersistentUser(user);
      if (dto.type === 'FIRMWARE_UPDATE') {
        return await this.createFirmwareUpdate(dto, createdByUserId, device);
      }
      return await this.createGenericJob(dto, createdByUserId, device);
    } finally {
      this.jobCreationInProgress.delete(device.id);
    }
  }

  private async createGenericJob(dto: CreateJobDto, createdByUserId: string, device: DeviceRecord) {
    const now = new Date().toISOString();
    const job: JobRecord = {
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
      createdByUserId,
      createdAt: now,
      updatedAt: now
    };

    const history: JobHistoryRecord = {
      id: randomUUID(),
      jobId: job.id,
      status: JobStatus.Queued,
      message: 'Job zapisany i gotowy do wysłania do AWS IoT Jobs.',
      createdAt: now
    };

    const delivery = await this.awsIotService.createIotJob(device.deviceId, {
      jobId: job.id,
      type: dto.type,
      s3Key: dto.s3Key,
      firmwareVersion: dto.firmwareVersion,
      checksum: dto.checksum,
      retryCount: 0
    });
    history.message = delivery.sentToAws
      ? 'Job zapisany i potwierdzony przez broker AWS IoT.'
      : 'Job zapisany lokalnie; transport AWS IoT nie jest skonfigurowany.';
    await this.commitCreatedJob(job, history, device);

    return job;
  }

  async retry(id: string, user: SessionUser) {
    const job = this.store.jobs.find((entry) => entry.id === id);
    if (!job) {
      throw new NotFoundException('Job nie istnieje.');
    }
    const device = await this.devicesService.getAuthorizedDevice(job.deviceId, user, [
      DeviceAccessRole.Owner,
      DeviceAccessRole.Technician,
      DeviceAccessRole.Operator
    ]);
    if (job.type === 'FIRMWARE_UPDATE') {
      throw new BadRequestException(
        'Dla firmware utwórz nowy AWS IoT Job. Ponowne użycie identyfikatora Job jest niedozwolone.'
      );
    }
    if (
      ![JobStatus.Failed, JobStatus.Rejected, JobStatus.Canceled, JobStatus.TimedOut].includes(
        job.status
      )
    ) {
      throw new BadRequestException('Ponowić można wyłącznie zakończony niepowodzeniem job.');
    }
    this.assertNoActiveJob(device, job.id);

    const nextRetryCount = job.retryCount + 1;
    await this.awsIotService.createIotJob(device.deviceId, {
      jobId: job.id,
      type: job.type,
      s3Key: job.s3Key,
      firmwareVersion: job.firmwareVersion,
      checksum: job.checksum,
      retryCount: nextRetryCount
    });

    const previous = {
      retryCount: job.retryCount,
      status: job.status,
      updatedAt: job.updatedAt,
      currentJobId: device.currentJobId,
      deviceUpdatedAt: device.updatedAt
    };
    job.retryCount = nextRetryCount;
    job.status = JobStatus.Retrying;
    job.updatedAt = new Date().toISOString();
    const history: JobHistoryRecord = {
      id: randomUUID(),
      jobId: id,
      status: JobStatus.Retrying,
      message: `Ponowienie operacji numer ${job.retryCount}.`,
      createdAt: job.updatedAt
    };
    device.currentJobId = job.id;
    device.updatedAt = job.updatedAt;
    try {
      await this.persistJob(job);
      await this.persistHistory(history);
      await this.persistDeviceJobState(device);
    } catch (error) {
      job.retryCount = previous.retryCount;
      job.status = previous.status;
      job.updatedAt = previous.updatedAt;
      device.currentJobId = previous.currentJobId;
      device.updatedAt = previous.deviceUpdatedAt;
      throw error;
    }
    this.store.jobHistory.push(history);
    return job;
  }

  async cancel(id: string, user: SessionUser) {
    await this.store.ready();
    const job = this.store.jobs.find((entry) => entry.id === id);
    if (!job) {
      throw new NotFoundException('Job nie istnieje.');
    }
    const device = await this.devicesService.getAuthorizedDevice(job.deviceId, user, [
      DeviceAccessRole.Owner,
      DeviceAccessRole.Technician,
      DeviceAccessRole.Operator
    ]);
    if (
      ![JobStatus.Queued, JobStatus.Downloading, JobStatus.InProgress, JobStatus.Retrying].includes(
        job.status
      )
    ) {
      throw new BadRequestException(
        'Anulować można job oczekujący lub wykonywany przed etapem instalacji.'
      );
    }

    if (job.awsJobId) {
      await this.awsIotService.cancelFirmwareJob(job.awsJobId, this.awsThingName(device));
      try {
        await this.devicesService.sendCommand(
          device.id,
          { type: 'jobs.cancel', value: { jobId: job.awsJobId } },
          user
        );
      } catch {
        // AWS cancellation remains authoritative if the device is temporarily offline.
      }
    } else {
      await this.devicesService.sendCommand(
        device.id,
        { type: 'jobs.cancel', value: { jobId: job.id } },
        user
      );
    }

    const previous = {
      status: job.status,
      progressPercent: job.progressPercent,
      otaPhase: job.otaPhase,
      updatedAt: job.updatedAt,
      currentJobId: device.currentJobId,
      deviceUpdatedAt: device.updatedAt
    };
    const canceledAt = new Date().toISOString();
    job.status = JobStatus.CancelRequested;
    job.otaPhase = 'CANCEL_REQUESTED';
    job.updatedAt = canceledAt;
    device.updatedAt = canceledAt;
    const history: JobHistoryRecord = {
      id: randomUUID(),
      jobId: job.id,
      status: JobStatus.CancelRequested,
      message: `Żądanie anulowania przyjęte od ${user.email}; oczekiwanie na potwierdzenie urządzenia lub AWS IoT Jobs.`,
      createdAt: canceledAt
    };

    try {
      await this.persistJob(job);
      await this.persistHistory(history);
      await this.persistDeviceJobState(device);
    } catch (error) {
      job.status = previous.status;
      job.progressPercent = previous.progressPercent;
      job.otaPhase = previous.otaPhase;
      job.updatedAt = previous.updatedAt;
      device.currentJobId = previous.currentJobId;
      device.updatedAt = previous.deviceUpdatedAt;
      throw error;
    }
    this.store.jobHistory.push(history);
    return job;
  }

  async createRollback(dto: CreateRollbackJobDto, user: SessionUser) {
    const device = await this.devicesService.getAuthorizedDevice(dto.deviceId, user, [
      DeviceAccessRole.Owner
    ]);
    if (!device.hardwareUid || device.hardwareUid.toUpperCase() !== dto.hardwareUid.toUpperCase()) {
      throw new BadRequestException('hardwareUid nie zgadza się z tożsamością urządzenia.');
    }
    if (!device.configuration.desired.firmware.allowRollback) {
      throw new BadRequestException('Rollback nie jest dozwolony w konfiguracji urządzenia.');
    }
    if (this.jobCreationInProgress.has(device.id)) {
      throw new ConflictException('Dla tego urządzenia trwa już tworzenie innego joba.');
    }

    this.jobCreationInProgress.add(device.id);
    try {
      await this.store.ready();
      this.assertNoActiveJob(device);
      const firmware = this.store.firmware.find((entry) => entry.id === dto.firmwareId);
      if (!firmware) throw new NotFoundException('Docelowy pakiet firmware nie istnieje.');
      const currentVersion = Number(device.firmwareVersion);
      if (!Number.isSafeInteger(currentVersion) || firmware.imageVersion >= currentVersion) {
        throw new BadRequestException('Rollback wymaga podpisanej wersji niższej od bieżącej.');
      }
      if (
        firmware.releaseStatus !== FirmwareReleaseStatus.Active ||
        firmware.storageStatus !== FirmwareStorageStatus.Uploaded ||
        !firmware.s3Key
      ) {
        throw new BadRequestException('Docelowy pakiet rollbacku nie jest aktywny i gotowy w S3.');
      }

      const createdByUserId = await this.ensurePersistentUser(user);
      const now = new Date().toISOString();
      const id = randomUUID();
      const awsResult = await this.awsIotService.createFirmwareIotJob({
        thingName: this.awsThingName(device),
        awsJobId: `rollback-${id}`,
        s3Key: firmware.s3Key,
        imageVersion: firmware.imageVersion,
        packageSize: firmware.sizeBytes,
        packageSha256: firmware.checksum.slice('sha256:'.length),
        rollback: { authorized: true, fromVersion: currentVersion }
      });
      const job: JobRecord = {
        id,
        deviceId: device.id,
        firmwareId: firmware.id,
        rollbackAuthorized: true,
        rollbackFromVersion: currentVersion,
        awsJobId: awsResult.awsJobId,
        type: 'FIRMWARE_UPDATE',
        status: JobStatus.Queued,
        progressPercent: 0,
        otaPhase: 'ROLLBACK_QUEUED',
        s3Key: firmware.s3Key,
        firmwareVersion: firmware.version,
        checksum: firmware.checksum,
        integrityStatus: FirmwareIntegrityStatus.Valid,
        retryCount: 0,
        createdByUserId,
        createdAt: now,
        updatedAt: now
      };
      const history: JobHistoryRecord = {
        id: randomUUID(),
        jobId: id,
        status: JobStatus.Queued,
        message: `Autoryzowany rollback z obrazu v${currentVersion} do podpisanego obrazu v${firmware.imageVersion}.`,
        createdAt: now
      };
      await this.commitCreatedJob(job, history, device);
      return job;
    } finally {
      this.jobCreationInProgress.delete(device.id);
    }
  }

  async refresh(id: string, user: SessionUser) {
    const job = this.store.jobs.find((entry) => entry.id === id);
    if (!job) {
      throw new NotFoundException('Job nie istnieje.');
    }
    const device = await this.devicesService.getAuthorizedDevice(job.deviceId, user);
    if (!job.awsJobId) {
      return job;
    }

    const execution = await this.awsIotService.describeFirmwareJob(
      job.awsJobId,
      this.awsThingName(device)
    );
    if (!execution?.status) {
      return job;
    }

    const details = execution.statusDetails?.detailsMap ?? {};
    const phase = String(details.phase ?? execution.status).toUpperCase();
    const previousStatus = job.status;
    const previousPhase = job.otaPhase;
    job.status = this.jobStatusFromAws(execution.status, phase);
    job.otaPhase = phase;
    job.progressPercent = this.progressFor(job.status);
    job.integrityStatus =
      job.status === JobStatus.Rejected ? FirmwareIntegrityStatus.Invalid : job.integrityStatus;
    job.updatedAt = new Date().toISOString();

    let history: JobHistoryRecord | undefined;
    if (job.status !== previousStatus || job.otaPhase !== previousPhase) {
      history = {
        id: randomUUID(),
        jobId: job.id,
        status: job.status,
        message: String(details.detail ?? `AWS IoT Jobs: ${phase}.`),
        createdAt: job.updatedAt
      };
      this.store.jobHistory.push(history);
    }

    const clearsCurrentJob = this.isTerminal(job.status) && device.currentJobId === job.id;
    if (clearsCurrentJob) {
      device.currentJobId = null;
      device.updatedAt = job.updatedAt;
    }

    await Promise.all([
      this.persistJob(job),
      history ? this.persistHistory(history) : Promise.resolve(),
      clearsCurrentJob ? this.persistDeviceJobState(device) : Promise.resolve()
    ]);
    return job;
  }

  private async createFirmwareUpdate(
    dto: CreateJobDto,
    createdByUserId: string,
    device: DeviceRecord
  ) {
    await this.store.ready();
    const firmware = this.store.firmware.find((entry) => entry.id === dto.firmwareId);
    if (!firmware) {
      throw new NotFoundException('Wybrany pakiet firmware nie istnieje.');
    }
    if (firmware.releaseStatus === FirmwareReleaseStatus.Deprecated) {
      throw new BadRequestException(
        'Wybrane wydanie firmware zostało wycofane i nie może być wdrażane.'
      );
    }
    if (
      firmware.storageStatus !== FirmwareStorageStatus.Uploaded ||
      !firmware.s3Key ||
      !this.awsIotService.isFirmwareDistributionConfigured()
    ) {
      throw new BadRequestException(
        'Pakiet jest poprawnie podpisany, ale nie został jeszcze zapisany w skonfigurowanym S3.'
      );
    }

    const currentVersion = Number(device.firmwareVersion);
    if (Number.isSafeInteger(currentVersion) && firmware.imageVersion <= currentVersion) {
      throw new BadRequestException(
        `Anti-rollback wymaga wersji większej niż aktualna wersja ${currentVersion}.`
      );
    }

    const now = new Date().toISOString();
    const id = randomUUID();
    const awsJobId = `ota-${id}`;
    const awsResult = await this.awsIotService.createFirmwareIotJob({
      thingName: this.awsThingName(device),
      awsJobId,
      s3Key: firmware.s3Key,
      imageVersion: firmware.imageVersion,
      packageSize: firmware.sizeBytes,
      packageSha256: firmware.checksum.slice('sha256:'.length)
    });
    const job: JobRecord = {
      id,
      deviceId: device.id,
      firmwareId: firmware.id,
      awsJobId: awsResult.awsJobId,
      type: 'FIRMWARE_UPDATE',
      status: JobStatus.Queued,
      progressPercent: 0,
      otaPhase: 'QUEUED',
      s3Key: firmware.s3Key,
      firmwareVersion: firmware.version,
      checksum: firmware.checksum,
      integrityStatus: FirmwareIntegrityStatus.Valid,
      retryCount: 0,
      createdByUserId,
      createdAt: now,
      updatedAt: now
    };
    const history: JobHistoryRecord = {
      id: randomUUID(),
      jobId: id,
      status: JobStatus.Queued,
      message: `AWS IoT Job ${awsResult.awsJobId} utworzony dla podpisanego firmware v${firmware.version}.`,
      createdAt: now
    };

    await this.commitCreatedJob(job, history, device);
    return job;
  }

  private assertNoActiveJob(device: DeviceRecord, ignoredJobId?: string) {
    const active = this.store.jobs.find(
      (job) => job.deviceId === device.id && job.id !== ignoredJobId && !this.isTerminal(job.status)
    );
    if (active) {
      throw new ConflictException(
        `Urządzenie ma już aktywny job ${active.id} ze statusem ${active.status}.`
      );
    }
  }

  private async commitCreatedJob(job: JobRecord, history: JobHistoryRecord, device: DeviceRecord) {
    const previousCurrentJobId = device.currentJobId;
    const previousUpdatedAt = device.updatedAt;
    device.currentJobId = job.id;
    device.updatedAt = job.updatedAt;
    try {
      await this.persistJob(job);
      await this.persistHistory(history);
      await this.persistDeviceJobState(device);
    } catch (error) {
      device.currentJobId = previousCurrentJobId;
      device.updatedAt = previousUpdatedAt;
      throw error;
    }
    this.store.jobs.push(job);
    this.store.jobHistory.push(history);
  }

  private jobStatusFromAws(status: string, phase: string) {
    if (status === 'SUCCEEDED') return JobStatus.Succeeded;
    if (status === 'REJECTED') return JobStatus.Rejected;
    if (status === 'CANCELED' || status === 'REMOVED') return JobStatus.Canceled;
    if (status === 'TIMED_OUT') return JobStatus.TimedOut;
    if (status === 'FAILED') {
      return phase.includes('ROLLBACK') || phase.includes('ROLLED_BACK')
        ? JobStatus.RolledBack
        : JobStatus.Failed;
    }
    if (status === 'QUEUED') return JobStatus.Queued;
    if (phase.includes('DOWNLOAD')) return JobStatus.Downloading;
    if (phase.includes('INSTALL') || phase.includes('SWAP')) return JobStatus.Installing;
    if (phase.includes('TRIAL')) return JobStatus.Trial;
    return JobStatus.InProgress;
  }

  private awsThingName(device: DeviceRecord) {
    const configured = device.awsThingName?.trim();

    if (!configured || configured === `thing-${device.deviceId}`) {
      return device.deviceId;
    }
    return configured;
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

  private progressFor(status: JobStatus) {
    if (status === JobStatus.Queued) return 0;
    if (status === JobStatus.Downloading) return 25;
    if (status === JobStatus.Installing) return 60;
    if (status === JobStatus.Trial) return 85;
    if (this.isTerminal(status)) return 100;
    return 10;
  }

  private isTerminal(status: JobStatus) {
    return [
      JobStatus.Succeeded,
      JobStatus.Failed,
      JobStatus.RolledBack,
      JobStatus.Rejected,
      JobStatus.Canceled,
      JobStatus.TimedOut
    ].includes(status);
  }

  private async persistJob(job: JobRecord) {
    if (!this.prisma?.shouldUsePrisma()) {
      return;
    }
    const data = {
      deviceId: job.deviceId,
      firmwareId: job.firmwareId ?? null,
      rollbackAuthorized: job.rollbackAuthorized ?? false,
      rollbackFromVersion: job.rollbackFromVersion ?? null,
      awsJobId: job.awsJobId ?? null,
      type: job.type,
      status: job.status,
      progressPercent: job.progressPercent,
      otaPhase: job.otaPhase ?? null,
      s3Key: job.s3Key ?? null,
      firmwareVersion: job.firmwareVersion ?? null,
      checksum: job.checksum ?? null,
      integrityStatus: job.integrityStatus,
      retryCount: job.retryCount,
      createdByUserId: job.createdByUserId,
      createdAt: new Date(job.createdAt),
      updatedAt: new Date(job.updatedAt)
    };
    await this.prisma.job.upsert({
      where: { id: job.id },
      create: { id: job.id, ...data },
      update: data
    });
  }

  private async persistHistory(history: JobHistoryRecord) {
    if (!this.prisma?.shouldUsePrisma()) {
      return;
    }
    await this.prisma.jobHistory.upsert({
      where: { id: history.id },
      create: {
        id: history.id,
        jobId: history.jobId,
        status: history.status,
        message: history.message,
        createdAt: new Date(history.createdAt)
      },
      update: {
        status: history.status,
        message: history.message
      }
    });
  }

  private async persistDeviceJobState(device: DeviceRecord) {
    if (!this.prisma?.shouldUsePrisma()) {
      return;
    }
    await this.prisma.device.update({
      where: { id: device.id },
      data: {
        currentJobId: device.currentJobId,
        firmwareVersion: device.firmwareVersion,
        updatedAt: new Date(device.updatedAt)
      }
    });
  }
}
