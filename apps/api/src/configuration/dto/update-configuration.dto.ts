import {
  ArrayMaxSize,
  ArrayNotEmpty,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsEnum,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Max,
  Min,
  ValidateNested
} from 'class-validator';
import { Type } from 'class-transformer';
import { LogLevel } from '../../common/types';
import { SUPPORTED_TELEMETRY_METRICS } from '../configuration.contract';

class TelemetryConfigurationDto {
  @IsInt()
  @Min(5)
  @Max(3600)
  frequencySeconds!: number;

  @IsArray()
  @ArrayNotEmpty()
  @ArrayMaxSize(SUPPORTED_TELEMETRY_METRICS.length)
  @ArrayUnique()
  @IsString({ each: true })
  @IsIn(SUPPORTED_TELEMETRY_METRICS, { each: true })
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
