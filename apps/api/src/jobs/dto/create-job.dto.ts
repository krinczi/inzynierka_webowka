import { IsEnum, IsOptional, IsString } from 'class-validator';
import { JobRecord } from '../../common/types';

export class CreateJobDto {
  @IsString()
  deviceId!: string;

  @IsEnum(['FIRMWARE_UPDATE', 'SERVICE_OPERATION', 'CONFIG_SYNC', 'REBOOT'])
  type!: JobRecord['type'];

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
