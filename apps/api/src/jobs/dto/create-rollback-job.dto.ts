import { Equals, IsBoolean, IsString, Matches } from 'class-validator';

export class CreateRollbackJobDto {
  @IsString()
  deviceId!: string;

  @IsString()
  firmwareId!: string;

  @IsBoolean()
  @Equals(true)
  confirm!: boolean;

  @Matches(/^[0-9A-Fa-f]{24}$/)
  hardwareUid!: string;
}
