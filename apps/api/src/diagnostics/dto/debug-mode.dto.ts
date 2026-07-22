import { IsBoolean, IsInt, IsOptional, Max, Min } from 'class-validator';

export class DebugModeDto {
  @IsBoolean()
  enabled!: boolean;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(30)
  ttlMinutes?: number = 5;
}
