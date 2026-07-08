import {
  IsArray,
  IsBoolean,
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  Max,
  Min,
  ValidateNested
} from 'class-validator';
import { Type } from 'class-transformer';
import { LogLevel } from '../../common/types';

class TelemetryConfigurationDto {
  @IsInt()
  @Min(5)
  @Max(3600)
  frequencySeconds!: number;

  @IsArray()
  @IsString({ each: true })
  enabledMetrics!: string[];
}

class DiagnosticsConfigurationDto {
  @IsEnum(LogLevel)
  logLevel!: LogLevel;

  @IsInt()
  @Min(64)
  @Max(4096)
  maxMessageBytes!: number;
}

class NetworkConfigurationDto {
  @IsInt()
  @Min(15)
  @Max(900)
  mqttKeepAliveSeconds!: number;
}

class FirmwareConfigurationDto {
  @IsBoolean()
  allowRollback!: boolean;
}

export class UpdateConfigurationDto {
  @IsOptional()
  @ValidateNested()
  @Type(() => TelemetryConfigurationDto)
  telemetry?: TelemetryConfigurationDto;

  @IsOptional()
  @ValidateNested()
  @Type(() => DiagnosticsConfigurationDto)
  diagnostics?: DiagnosticsConfigurationDto;

  @IsOptional()
  @ValidateNested()
  @Type(() => NetworkConfigurationDto)
  network?: NetworkConfigurationDto;

  @IsOptional()
  @ValidateNested()
  @Type(() => FirmwareConfigurationDto)
  firmware?: FirmwareConfigurationDto;
}
