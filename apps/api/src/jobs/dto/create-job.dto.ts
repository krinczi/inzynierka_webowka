import { IsEnum, IsOptional, IsString, ValidateIf } from 'class-validator';
import { JobRecord } from '../../common/types';

export class CreateJobDto {
  @IsString()
  deviceId!: string;

  @IsEnum(['FIRMWARE_UPDATE', 'SERVICE_OPERATION', 'CONFIG_SYNC', 'REBOOT'])
  type!: JobRecord['type'];

  @ValidateIf((dto: CreateJobDto) => dto.type === 'FIRMWARE_UPDATE')
  @IsString()
  firmwareId?: string;

  @IsOptional()
  @IsString()
  s3Key?: string;

  @IsOptional()
  @IsString()
  firmwareVersion?: string;

  @IsOptional()
  @IsString()
  checksum?: string;
}
