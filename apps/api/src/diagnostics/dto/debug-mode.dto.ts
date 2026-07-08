import { IsBoolean, IsEnum, IsInt, IsOptional, Max, Min } from 'class-validator';
import { LogLevel } from '../../common/types';

export class DebugModeDto {
  @IsBoolean()
  enabled!: boolean;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(240)
  ttlMinutes?: number = 30;

  @IsOptional()
  @IsEnum(LogLevel)
  logLevel?: LogLevel = LogLevel.Debug;
}
