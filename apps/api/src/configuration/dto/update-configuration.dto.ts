import {
  ArrayMaxSize,
  ArrayNotEmpty,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsEnum,
  IsIn,
  IsInt,
  IsIP,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested
} from 'class-validator';
import { Type } from 'class-transformer';
import { LogLevel } from '../../common/types';
import { MAX_TELEMETRY_METRICS, TELEMETRY_METRIC_ID_PATTERN } from '../configuration.contract';

class TelemetryConfigurationDto {
  @IsInt()
  @Min(5)
  @Max(3600)
  frequencySeconds!: number;

  @IsArray()
  @ArrayNotEmpty()
  @ArrayMaxSize(MAX_TELEMETRY_METRICS)
  @ArrayUnique()
  @IsString({ each: true })
  @Matches(TELEMETRY_METRIC_ID_PATTERN, { each: true })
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

  @IsIn(['DHCP', 'STATIC'])
  addressingMode!: 'DHCP' | 'STATIC';

  @IsBoolean()
  dhcpFallbackEnabled!: boolean;

  @IsIP(4)
  ipv4Address!: string;

  @IsIP(4)
  subnetMask!: string;

  @IsIP(4)
  gateway!: string;

  @IsIP(4)
  dnsPrimary!: string;

  @IsIP(4)
  dnsSecondary!: string;
}

class FirmwareConfigurationDto {
  @IsBoolean()
  allowRollback!: boolean;
}

export class UpdateConfigurationDto {
  @IsInt()
  @Min(1)
  baseVersion!: number;

  @IsOptional()
  @IsString()
  @MaxLength(240)
  changeReason?: string;

  @IsOptional()
  @IsInt()
  @Min(1)
  restoredFromVersion?: number;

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
