import { Equals, IsBoolean, IsString, Matches, MaxLength, MinLength } from 'class-validator';

export class RecommissionDeviceDto {
  @IsBoolean()
  @Equals(true)
  confirm!: boolean;

  @IsString()
  @MinLength(3)
  @MaxLength(64)
  deviceId!: string;

  @Matches(/^[0-9A-Fa-f]{24}$/)
  hardwareUid!: string;

  @IsBoolean()
  @Equals(true)
  localResetConfirmed!: boolean;

  @IsString()
  @Matches(/^RCM-[A-Z0-9_-]{24,80}$/)
  challenge!: string;

  @IsString()
  @MinLength(5)
  @MaxLength(240)
  reason!: string;
}
