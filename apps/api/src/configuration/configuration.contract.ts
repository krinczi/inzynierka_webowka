import { BadRequestException } from '@nestjs/common';
import { DeviceConfiguration, LogLevel } from '../common/types';

export const CONFIGURATION_SCHEMA_VERSION = 1;
export const SUPPORTED_TELEMETRY_METRICS = [
  'temperature',
  'voltage',
  'current',
  'signal',
  'humidity'
] as const;
const supportedTelemetryMetricSet = new Set<string>(SUPPORTED_TELEMETRY_METRICS);

export interface DesiredConfigurationMessage {
  deviceId: string;
  schemaVersion: number;
  configVersion: number;
  configuration: DeviceConfiguration;
}

export interface ReportedConfigurationMessage {
  deviceId: string;
  schemaVersion: number;
  requestVersion: number;
  configVersion: number;
  status: 'APPLIED' | 'REJECTED';
  message: string;
  uptimeMs?: number;
  configuration: DeviceConfiguration;
}

export function buildDesiredConfigurationMessage(
  deviceId: string,
  configVersion: number,
  configuration: DeviceConfiguration
): DesiredConfigurationMessage {
  return {
    deviceId,
    schemaVersion: CONFIGURATION_SCHEMA_VERSION,
    configVersion,
    configuration
  };
}

export function parseReportedConfigurationMessage(
  payload: Record<string, unknown>
): ReportedConfigurationMessage {
  const schemaVersion = requiredInteger(payload.schemaVersion, 'schemaVersion', 1, 1);
  const requestVersion = requiredInteger(
    payload.requestVersion,
    'requestVersion',
    0,
    Number.MAX_SAFE_INTEGER
  );
  const configVersion = requiredInteger(
    payload.configVersion,
    'configVersion',
    0,
    Number.MAX_SAFE_INTEGER
  );
  const status = requiredStatus(payload.status);
  const message = requiredString(payload.message, 'message', 160);
  const deviceId = requiredString(payload.deviceId, 'deviceId', 128);
  const configuration = parseConfiguration(payload.configuration);
  const uptimeMs = optionalInteger(payload.uptimeMs, 'uptimeMs', 0, 0xffffffff);

  if (status === 'APPLIED' && requestVersion !== configVersion) {
    throw invalid('APPLIED requires requestVersion to equal configVersion');
  }

  return {
    deviceId,
    schemaVersion,
    requestVersion,
    configVersion,
    status,
    message,
    ...(uptimeMs === undefined ? {} : { uptimeMs }),
    configuration
  };
}

function parseConfiguration(value: unknown): DeviceConfiguration {
  const configuration = requiredRecord(value, 'configuration');
  const telemetry = requiredRecord(configuration.telemetry, 'configuration.telemetry');
  const diagnostics = requiredRecord(configuration.diagnostics, 'configuration.diagnostics');
  const network = requiredRecord(configuration.network, 'configuration.network');
  const firmware = requiredRecord(configuration.firmware, 'configuration.firmware');
  const enabledMetrics = requiredStringArray(
    telemetry.enabledMetrics,
    'configuration.telemetry.enabledMetrics'
  );

  if (enabledMetrics.some((metric) => !supportedTelemetryMetricSet.has(metric))) {
    throw invalid('configuration.telemetry.enabledMetrics contains an unsupported metric');
  }

  if (new Set(enabledMetrics).size !== enabledMetrics.length) {
    throw invalid('configuration.telemetry.enabledMetrics contains duplicates');
  }

  return {
    telemetry: {
      frequencySeconds: requiredInteger(
        telemetry.frequencySeconds,
        'configuration.telemetry.frequencySeconds',
        5,
        3600
      ),
      enabledMetrics
    },
    diagnostics: {
      logLevel: requiredLogLevel(diagnostics.logLevel),
      maxMessageBytes: requiredInteger(
        diagnostics.maxMessageBytes,
        'configuration.diagnostics.maxMessageBytes',
        64,
        4096
      )
    },
    network: {
      mqttKeepAliveSeconds: requiredInteger(
        network.mqttKeepAliveSeconds,
        'configuration.network.mqttKeepAliveSeconds',
        15,
        900
      )
    },
    firmware: {
      allowRollback: requiredBoolean(firmware.allowRollback, 'configuration.firmware.allowRollback')
    }
  };
}

function requiredRecord(value: unknown, field: string) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw invalid(`${field} must be an object`);
  }
  return value as Record<string, unknown>;
}

function requiredInteger(value: unknown, field: string, min: number, max: number) {
  if (!Number.isInteger(value) || Number(value) < min || Number(value) > max) {
    throw invalid(`${field} must be an integer between ${min} and ${max}`);
  }
  return Number(value);
}

function optionalInteger(value: unknown, field: string, min: number, max: number) {
  return value === undefined ? undefined : requiredInteger(value, field, min, max);
}

function requiredString(value: unknown, field: string, maxLength: number) {
  if (typeof value !== 'string' || value.length === 0 || value.length > maxLength) {
    throw invalid(`${field} must be a non-empty string up to ${maxLength} characters`);
  }
  return value;
}

function requiredStringArray(value: unknown, field: string) {
  if (!Array.isArray(value) || value.length === 0 || value.length > 5) {
    throw invalid(`${field} must contain between 1 and 5 metrics`);
  }
  if (value.some((entry) => typeof entry !== 'string')) {
    throw invalid(`${field} must contain only strings`);
  }
  return value as string[];
}

function requiredBoolean(value: unknown, field: string) {
  if (typeof value !== 'boolean') {
    throw invalid(`${field} must be a boolean`);
  }
  return value;
}

function requiredLogLevel(value: unknown) {
  if (!Object.values(LogLevel).includes(value as LogLevel)) {
    throw invalid('configuration.diagnostics.logLevel is unsupported');
  }
  return value as LogLevel;
}

function requiredStatus(value: unknown) {
  if (value !== 'APPLIED' && value !== 'REJECTED') {
    throw invalid('status must be APPLIED or REJECTED');
  }
  return value;
}

function invalid(message: string) {
  return new BadRequestException(`Invalid Device Shadow reported state: ${message}.`);
}
