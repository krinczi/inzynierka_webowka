import { BadRequestException } from '@nestjs/common';
import { DeviceConfiguration, LogLevel } from '../common/types';

export const CONFIGURATION_SCHEMA_VERSION = 3;
export const SUPPORTED_TELEMETRY_METRICS = [
  'temperature',
  'voltage',
  'current',
  'signal',
  'humidity'
] as const;
const supportedTelemetryMetricSet = new Set<string>(SUPPORTED_TELEMETRY_METRICS);
export const MAX_TELEMETRY_METRICS = 32;
export const TELEMETRY_METRIC_ID_PATTERN = /^[a-z][a-z0-9_.-]{0,30}$/;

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
  const schemaVersion = requiredInteger(
    payload.schemaVersion,
    'schemaVersion',
    1,
    CONFIGURATION_SCHEMA_VERSION
  );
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
  const configuration = parseConfiguration(payload.configuration, schemaVersion);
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

function parseConfiguration(value: unknown, schemaVersion: number): DeviceConfiguration {
  const configuration = requiredRecord(value, 'configuration');
  const telemetry = requiredRecord(configuration.telemetry, 'configuration.telemetry');
  const diagnostics = requiredRecord(configuration.diagnostics, 'configuration.diagnostics');
  const network = requiredRecord(configuration.network, 'configuration.network');
  const firmware = requiredRecord(configuration.firmware, 'configuration.firmware');
  const enabledMetrics = requiredStringArray(
    telemetry.enabledMetrics,
    'configuration.telemetry.enabledMetrics'
  );

  if (enabledMetrics.length > MAX_TELEMETRY_METRICS) {
    throw invalid('configuration.telemetry.enabledMetrics exceeds the registry capacity');
  }

  if (
    enabledMetrics.some((metric) =>
      schemaVersion < 3
        ? !supportedTelemetryMetricSet.has(metric)
        : !TELEMETRY_METRIC_ID_PATTERN.test(metric)
    )
  ) {
    throw invalid('configuration.telemetry.enabledMetrics contains an invalid metric id');
  }

  if (new Set(enabledMetrics).size !== enabledMetrics.length) {
    throw invalid('configuration.telemetry.enabledMetrics contains duplicates');
  }

  const parsed: DeviceConfiguration = {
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
      ),
      addressingMode: schemaVersion >= 2 ? requiredAddressingMode(network.addressingMode) : 'DHCP',
      dhcpFallbackEnabled:
        schemaVersion >= 2
          ? requiredBoolean(
              network.dhcpFallbackEnabled,
              'configuration.network.dhcpFallbackEnabled'
            )
          : true,
      ipv4Address:
        schemaVersion >= 2
          ? requiredIpv4(network.ipv4Address, 'configuration.network.ipv4Address')
          : '0.0.0.0',
      subnetMask:
        schemaVersion >= 2
          ? requiredIpv4(network.subnetMask, 'configuration.network.subnetMask')
          : '0.0.0.0',
      gateway:
        schemaVersion >= 2
          ? requiredIpv4(network.gateway, 'configuration.network.gateway')
          : '0.0.0.0',
      dnsPrimary:
        schemaVersion >= 2
          ? requiredIpv4(network.dnsPrimary, 'configuration.network.dnsPrimary')
          : '0.0.0.0',
      dnsSecondary:
        schemaVersion >= 2
          ? requiredIpv4(network.dnsSecondary, 'configuration.network.dnsSecondary')
          : '0.0.0.0'
    },
    firmware: {
      allowRollback: requiredBoolean(firmware.allowRollback, 'configuration.firmware.allowRollback')
    }
  };

  validateNetworkConfiguration(parsed.network);
  return parsed;
}

export function validateNetworkConfiguration(network: DeviceConfiguration['network']) {
  if (network.addressingMode === 'DHCP') {
    return;
  }

  const address = ipv4ToNumber(network.ipv4Address);
  const mask = ipv4ToNumber(network.subnetMask);
  const gateway = ipv4ToNumber(network.gateway);
  const primaryDns = ipv4ToNumber(network.dnsPrimary);
  const invertedMask = ~mask >>> 0;
  const firstOctet = Number(network.ipv4Address.split('.')[0]);

  if (
    address === 0 ||
    gateway === 0 ||
    primaryDns === 0 ||
    mask === 0 ||
    mask === 0xffffffff ||
    (invertedMask & ((invertedMask + 1) >>> 0)) !== 0 ||
    firstOctet === 0 ||
    firstOctet === 127 ||
    firstOctet >= 224 ||
    (address & mask) !== (gateway & mask) ||
    (address & invertedMask) === 0 ||
    (address & invertedMask) === invertedMask
  ) {
    throw invalid('configuration.network contains an unsafe static IPv4 setup');
  }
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
  if (!Array.isArray(value) || value.length === 0 || value.length > MAX_TELEMETRY_METRICS) {
    throw invalid(`${field} must contain between 1 and ${MAX_TELEMETRY_METRICS} metrics`);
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

function requiredAddressingMode(value: unknown): 'DHCP' | 'STATIC' {
  if (value !== 'DHCP' && value !== 'STATIC') {
    throw invalid('configuration.network.addressingMode must be DHCP or STATIC');
  }
  return value;
}

function requiredIpv4(value: unknown, field: string) {
  if (typeof value !== 'string' || !parseIpv4(value)) {
    throw invalid(`${field} must be a canonical IPv4 address`);
  }
  return value;
}

function parseIpv4(value: string) {
  const parts = value.split('.');
  if (parts.length !== 4) return null;
  const octets = parts.map((part) => (/^(0|[1-9]\d{0,2})$/.test(part) ? Number(part) : -1));
  return octets.every((octet) => octet >= 0 && octet <= 255) ? octets : null;
}

function ipv4ToNumber(value: string) {
  const octets = parseIpv4(value);
  if (!octets) throw invalid('configuration.network contains invalid IPv4 text');
  return (((octets[0] << 24) >>> 0) | (octets[1] << 16) | (octets[2] << 8) | octets[3]) >>> 0;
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
