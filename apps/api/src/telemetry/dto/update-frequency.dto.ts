import { IsInt, Max, Min } from 'class-validator';

export class UpdateFrequencyDto {
  @IsInt()
  @Min(5)
  @Max(3600)
  telemetryFrequencySeconds!: number;
}
