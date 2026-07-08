import { IsEnum, IsOptional, IsString } from 'class-validator';
import { JobStatus } from '../../common/types';

export class JobsFilterDto {
  @IsOptional()
  @IsString()
  deviceId?: string;

  @IsOptional()
  @IsEnum(JobStatus)
  status?: JobStatus;
}
