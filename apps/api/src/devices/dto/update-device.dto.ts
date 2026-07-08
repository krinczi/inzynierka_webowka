import { IsEnum, IsOptional, IsString, MinLength } from 'class-validator';
import { ConnectionStatus, DeviceLifecycleStatus, ProvisioningStatus } from '../../common/types';

export class UpdateDeviceDto {
  @IsOptional()
  @IsString()
  @MinLength(2)
  name?: string;

  @IsOptional()
  @IsEnum(DeviceLifecycleStatus)
  status?: DeviceLifecycleStatus;

  @IsOptional()
  @IsEnum(ConnectionStatus)
  connectionStatus?: ConnectionStatus;

  @IsOptional()
  @IsString()
  firmwareVersion?: string;

  @IsOptional()
  @IsEnum(ProvisioningStatus)
  provisioningStatus?: ProvisioningStatus;
}
