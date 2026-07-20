import { BadRequestException } from '@nestjs/common';
import { EventSeverity, LogLevel } from '../common/types';

export const IOT_EVENT_SCHEMA_VERSION = 1;

export interface DeviceAlertMessage {
  deviceId: string;
  schemaVersion: number;
  eventId: string;
  severity: EventSeverity;
  code: string;
  message: string;
  uptimeMs: number;
  configVersion: number;
  suppressedCount: number;
}

export interface DeviceDiagnosticMessage {
  deviceId: string;
  schemaVersion: number;
  logId: string;
  level: LogLevel;
  source: string;
  code: string;
  message: string;
  uptimeMs: number;
  configVersion: number;
  suppressedCount: number;
}

export function parseDeviceAlertMessage(payload: Record<string, unknown>): DeviceAlertMessage {
  return {
    deviceId: requiredString(payload.deviceId, 'deviceId', 128),
    schemaVersion: requiredInteger(payload.schemaVersion, 'schemaVersion', 1, 1),
    eventId: requiredToken(payload.eventId, 'eventId', 96),
    severity: requiredSeverity(payload.severity),
    code: requiredToken(payload.code, 'code', 64),
    message: requiredString(payload.message, 'message', 4096),
    uptimeMs: requiredInteger(payload.uptimeMs, 'uptimeMs', 0, 0xffffffff),
    configVersion: requiredInteger(
      payload.configVersion,
      'configVersion',
      0,
      Number.MAX_SAFE_INTEGER
    ),
    suppressedCount: optionalInteger(payload.suppressedCount, 'suppressedCount', 0, 0xffffffff)
  };
}

export function parseDeviceDiagnosticMessage(
  payload: Record<string, unknown>
): DeviceDiagnosticMessage {
  return {
    deviceId: requiredString(payload.deviceId, 'deviceId', 128),
    schemaVersion: requiredInteger(payload.schemaVersion, 'schemaVersion', 1, 1),
    logId: requiredToken(payload.logId, 'logId', 96),
    level: requiredLogLevel(payload.level),
    source: requiredToken(payload.source, 'source', 32),
    code: requiredToken(payload.code, 'code', 64),
    message: requiredString(payload.message, 'message', 4096),
    uptimeMs: requiredInteger(payload.uptimeMs, 'uptimeMs', 0, 0xffffffff),
    configVersion: requiredInteger(
      payload.configVersion,
      'configVersion',
      0,
      Number.MAX_SAFE_INTEGER
    ),
    suppressedCount: optionalInteger(payload.suppressedCount, 'suppressedCount', 0, 0xffffffff)
  };
}

function requiredSeverity(value: unknown) {
  const normalized = typeof value === 'string' ? value.toUpperCase() : '';
  if (!Object.values(EventSeverity).includes(normalized as EventSeverity)) {
    throw invalid('severity must be INFO, WARNING, ALARM or CRITICAL');
  }
  return normalized as EventSeverity;
}

function requiredLogLevel(value: unknown) {
  const normalized = typeof value === 'string' ? value.toUpperCase() : '';
  if (!Object.values(LogLevel).includes(normalized as LogLevel)) {
    throw invalid('level must be ERROR, WARN, INFO, DEBUG or TRACE');
  }
  return normalized as LogLevel;
}

function requiredToken(value: unknown, field: string, maxLength: number) {
  const token = requiredString(value, field, maxLength);
  if (!/^[A-Za-z0-9_.:-]+$/.test(token)) {
    throw invalid(`${field} contains unsupported characters`);
  }
  return token;
}

function requiredString(value: unknown, field: string, maxLength: number) {
  if (typeof value !== 'string') {
    throw invalid(`${field} must be a string`);
  }
  const normalized = value.trim();
  if (!normalized || normalized.length > maxLength) {
    throw invalid(`${field} must contain between 1 and ${maxLength} characters`);
  }
  return normalized;
}

function requiredInteger(value: unknown, field: string, min: number, max: number) {
  if (!Number.isInteger(value) || Number(value) < min || Number(value) > max) {
    throw invalid(`${field} must be an integer between ${min} and ${max}`);
  }
  return Number(value);
}

function optionalInteger(value: unknown, field: string, min: number, max: number) {
  return value === undefined ? 0 : requiredInteger(value, field, min, max);
}

function invalid(message: string) {
  return new BadRequestException(`Invalid IoT event payload: ${message}.`);
}
