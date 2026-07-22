import { IsString, Matches, MaxLength, MinLength } from 'class-validator';

export class ActivateDeviceDto {
  @IsString()
  @MinLength(8)
  @MaxLength(64)
  token!: string;

  @IsString()
  @MinLength(3)
  @MaxLength(64)
  serialNumber!: string;

  @IsString()
  @Matches(/^[0-9A-Fa-f]{24}$/)
  hardwareUid!: string;
}
