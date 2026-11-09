import { IsEmail, IsEnum } from 'class-validator';
import { DeviceAccessRole } from '../../common/types';

export class AssignDeviceDto {
  @IsEmail()
  userEmail!: string;

  @IsEnum(DeviceAccessRole)
  role!: DeviceAccessRole;
}
