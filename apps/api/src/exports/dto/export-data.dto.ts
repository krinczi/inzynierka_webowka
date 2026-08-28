import { IsEnum, IsOptional, IsUUID } from 'class-validator';

export enum ExportResource {
  Telemetry = 'telemetry',
  Events = 'events',
  Diagnostics = 'diagnostics',
  Jobs = 'jobs',
  Configuration = 'configuration'
}

export enum ExportFormat {
  Csv = 'csv',
  Json = 'json'
}

export class ExportDataDto {
  @IsEnum(ExportResource)
  resource!: ExportResource;

  @IsEnum(ExportFormat)
  format: ExportFormat = ExportFormat.Csv;

  @IsOptional()
  @IsUUID()
  deviceId?: string;
}
