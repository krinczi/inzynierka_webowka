import {
  Equals,
  IsBoolean,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  MinLength
} from 'class-validator';

export class DecommissionDeviceDto {
  @IsBoolean()
  @Equals(true)
  confirm!: boolean;

  @IsString()
  @MinLength(3)
  @MaxLength(64)
  deviceId!: string;

  @Matches(/^[0-9A-Fa-f]{24}$/)
  hardwareUid!: string;

  @Matches(/^[0-9a-fA-F]{64}$/)
  activeCertificateId!: string;

  @IsString()
  @MinLength(5)
  @MaxLength(240)
  reason!: string;

  @IsBoolean()
  @IsOptional()
  forceCloudOnly?: boolean;
}
