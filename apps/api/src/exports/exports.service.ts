import { Injectable } from '@nestjs/common';
import { MockDataStore } from '../common/store/mock-data.store';
import { SessionUser } from '../common/types';
import { DevicesService } from '../devices/devices.service';
import { ExportDataDto, ExportFormat, ExportResource } from './dto/export-data.dto';

type ExportRow = Record<string, unknown>;

@Injectable()
export class ExportsService {
  private static readonly MAX_ROWS = 10_000;

  constructor(
    private readonly store: MockDataStore,
    private readonly devicesService: DevicesService
  ) {}

  async create(dto: ExportDataDto, user: SessionUser) {
    await this.store.ready();
    const allowedDevices = dto.deviceId
      ? [await this.devicesService.getAuthorizedDevice(dto.deviceId, user)]
      : await this.devicesService.list(user);
    const allowedIds = new Set(allowedDevices.map((device) => device.id));
    const deviceNames = new Map(
      allowedDevices.map((device) => [device.id, `${device.name} (${device.deviceId})`])
    );
    const rows = this.rows(dto.resource, allowedIds, deviceNames).slice(0, ExportsService.MAX_ROWS);
    const stamp = new Date()
      .toISOString()
      .replaceAll(':', '-')
      .replace(/\.\d{3}Z$/, 'Z');
    const extension = dto.format === ExportFormat.Json ? 'json' : 'csv';

    return {
      body:
        dto.format === ExportFormat.Json
          ? JSON.stringify(
              { exportedAt: new Date().toISOString(), resource: dto.resource, rows },
              null,
              2
            )
          : this.toCsv(rows),
      contentType:
        dto.format === ExportFormat.Json
          ? 'application/json; charset=utf-8'
          : 'text/csv; charset=utf-8',
      fileName: `iot-${dto.resource}-${stamp}.${extension}`,
      rowCount: rows.length
    };
  }

  private rows(
    resource: ExportResource,
    allowedIds: Set<string>,
    deviceNames: Map<string, string>
  ): ExportRow[] {
    const deviceName = (deviceId: string) => deviceNames.get(deviceId) ?? deviceId;
    switch (resource) {
      case ExportResource.Telemetry:
        return this.store.telemetry
          .filter((entry) => allowedIds.has(entry.deviceId))
          .sort((left, right) => right.recordedAt.localeCompare(left.recordedAt))
          .map((entry) => ({
            recordedAt: entry.recordedAt,
            device: deviceName(entry.deviceId),
            metric: entry.metric,
            value: entry.value,
            unit: entry.unit
          }));
      case ExportResource.Events:
        return this.store.events
          .filter((entry) => allowedIds.has(entry.deviceId))
          .sort((left, right) => right.createdAt.localeCompare(left.createdAt))
          .map((entry) => ({
            createdAt: entry.createdAt,
            device: deviceName(entry.deviceId),
            severity: entry.severity,
            code: entry.code,
            message: entry.message,
            status: entry.status,
            acknowledgedAt: entry.acknowledgedAt ?? null,
            resolvedAt: entry.resolvedAt ?? null,
            reopenedAt: entry.reopenedAt ?? null
          }));
      case ExportResource.Diagnostics:
        return this.store.diagnosticLogs
          .filter((entry) => allowedIds.has(entry.deviceId))
          .sort((left, right) => right.createdAt.localeCompare(left.createdAt))
          .map((entry) => ({
            createdAt: entry.createdAt,
            device: deviceName(entry.deviceId),
            level: entry.level,
            message: entry.message
          }));
      case ExportResource.Jobs:
        return this.store.jobs
          .filter((entry) => allowedIds.has(entry.deviceId))
          .sort((left, right) => right.createdAt.localeCompare(left.createdAt))
          .map((entry) => ({
            createdAt: entry.createdAt,
            updatedAt: entry.updatedAt,
            device: deviceName(entry.deviceId),
            jobId: entry.id,
            awsJobId: entry.awsJobId ?? null,
            type: entry.type,
            status: entry.status,
            progressPercent: entry.progressPercent,
            phase: entry.otaPhase ?? null,
            firmwareVersion: entry.firmwareVersion ?? null,
            integrityStatus: entry.integrityStatus,
            retryCount: entry.retryCount
          }));
      case ExportResource.Configuration:
        return this.store.configurationHistory
          .filter((entry) => allowedIds.has(entry.deviceId))
          .sort((left, right) => right.createdAt.localeCompare(left.createdAt))
          .map((entry) => ({
            createdAt: entry.createdAt,
            device: deviceName(entry.deviceId),
            version: entry.version,
            changeReason: entry.changeReason,
            restoredFromVersion: entry.restoredFromVersion,
            desired: JSON.stringify(entry.desired)
          }));
    }
  }

  private toCsv(rows: ExportRow[]) {
    if (rows.length === 0) {
      return '\uFEFF';
    }
    const columns = Object.keys(rows[0]!);
    const encode = (value: unknown) => {
      const raw = value === null || value === undefined ? '' : String(value);
      const protectedValue = /^[=+\-@]/.test(raw) ? `'${raw}` : raw;
      return `"${protectedValue.replaceAll('"', '""')}"`;
    };
    return `\uFEFF${columns.map(encode).join(',')}\r\n${rows
      .map((row) => columns.map((column) => encode(row[column])).join(','))
      .join('\r\n')}\r\n`;
  }
}
