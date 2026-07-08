import { IsEnum, IsString } from 'class-validator';
import { DeviceAccessRole } from '../../common/types';

export class AssignDeviceDto {
  @IsString()
  userId!: string;

  @IsEnum(DeviceAccessRole)
  role!: DeviceAccessRole;
}
