import { IsEnum, IsOptional, IsString, MinLength } from 'class-validator';
import { DeviceLifecycleStatus } from '../../common/types';

export class UpdateDeviceDto {
  @IsOptional()
  @IsString()
  @MinLength(2)
  name?: string;

  @IsOptional()
  @IsEnum(DeviceLifecycleStatus)
  status?: DeviceLifecycleStatus;
}
