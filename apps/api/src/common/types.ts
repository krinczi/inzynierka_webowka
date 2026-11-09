export enum SystemRole {
  SystemAdmin = 'SYSTEM_ADMIN',
  User = 'USER'
}

export enum DeviceAccessRole {
  Owner = 'OWNER',
  Technician = 'TECHNICIAN',
  Operator = 'OPERATOR',
  Viewer = 'VIEWER'
}

export enum DeviceLifecycleStatus {
  Active = 'ACTIVE',
  Inactive = 'INACTIVE',
  Error = 'ERROR',
  Decommissioned = 'DECOMMISSIONED'
}

export enum ConnectionStatus {
  Online = 'ONLINE',
  Offline = 'OFFLINE'
}

export enum ProvisioningStatus {
  NotStarted = 'NOT_STARTED',
  TokenIssued = 'TOKEN_ISSUED',
  InProgress = 'IN_PROGRESS',
  Provisioned = 'PROVISIONED',
  Failed = 'FAILED'
}

export enum CredentialState {
  Empty = 'EMPTY',
  PendingRegistration = 'PENDING_REGISTRATION',
  Provisioned = 'PROVISIONED',
  RotationRequested = 'ROTATION_REQUESTED',
  RotationPending = 'ROTATION_PENDING',
  RotationValidating = 'ROTATION_VALIDATING'
}

export enum CredentialRetirementStatus {
  None = 'NONE',
  Pending = 'PENDING',
  InProgress = 'IN_PROGRESS',
  Retired = 'RETIRED',
  Failed = 'FAILED'
}

export enum EventSeverity {
  Info = 'INFO',
  Warning = 'WARNING',
  Alarm = 'ALARM',
  Critical = 'CRITICAL'
}

export enum EventStatus {
  New = 'NEW',
  Acknowledged = 'ACKNOWLEDGED',
  Resolved = 'RESOLVED'
}

export enum CommandStatus {
  Sent = 'SENT',
  Acked = 'ACKED',
  Failed = 'FAILED'
}

export enum LogLevel {
  Error = 'ERROR',
  Warn = 'WARN',
  Info = 'INFO',
  Debug = 'DEBUG',
  Trace = 'TRACE'
}

export enum JobStatus {
  Queued = 'QUEUED',
  CancelRequested = 'CANCEL_REQUESTED',
  Downloading = 'DOWNLOADING',
  Installing = 'INSTALLING',
  Trial = 'TRIAL',
  InProgress = 'IN_PROGRESS',
  Succeeded = 'SUCCEEDED',
  Failed = 'FAILED',
  Retrying = 'RETRYING',
  RolledBack = 'ROLLED_BACK',
  Rejected = 'REJECTED',
  Canceled = 'CANCELED',
  TimedOut = 'TIMED_OUT'
}

export enum FirmwareIntegrityStatus {
  Pending = 'PENDING',
  Valid = 'VALID',
  Invalid = 'INVALID'
}

export enum FirmwareStorageStatus {
  Validated = 'VALIDATED',
  Uploaded = 'UPLOADED'
}

export enum FirmwareReleaseStatus {
  Active = 'ACTIVE',
  Deprecated = 'DEPRECATED'
}

export enum ConfigurationSyncStatus {
  Pending = 'PENDING',
  Applied = 'APPLIED',
  Rejected = 'REJECTED'
}

export interface SessionUser {
  sub: string;
  email: string;
  systemRole: SystemRole;
  sid?: string;
}

export interface UserRecord {
  id: string;
  email: string;
  name: string;
  passwordHash: string;
  systemRole: SystemRole;
  createdAt: string;
  refreshTokenHash?: string;
}

export interface UserInvitationRecord {
  id: string;
  email: string;
  name: string;
  tokenHash: string;
  expiresAt: string;
  consumedAt: string | null;
  revokedAt: string | null;
  createdByUserId: string;
  createdAt: string;
}

export interface DeviceConfiguration {
  telemetry: {
    frequencySeconds: number;
    enabledMetrics: string[];
  };
  diagnostics: {
    logLevel: LogLevel;
    maxMessageBytes: number;
  };
  network: {
    mqttKeepAliveSeconds: number;
    addressingMode: 'DHCP' | 'STATIC';
    dhcpFallbackEnabled: boolean;
    ipv4Address: string;
    subnetMask: string;
    gateway: string;
    dnsPrimary: string;
    dnsSecondary: string;
  };
  firmware: {
    allowRollback: boolean;
  };
}

export interface DeviceConfigurationSync {
  status: ConfigurationSyncStatus;
  requestVersion: number;
  reportedVersion: number;
  message: string | null;
  reportedAt: string | null;
}

export type SensorBus =
  'INTERNAL' | 'ADC' | 'I2C' | 'SPI' | 'UART' | 'CAN' | 'ONEWIRE' | 'DIGITAL' | 'VIRTUAL';

export type SensorCapabilityState =
  'UNKNOWN' | 'AVAILABLE' | 'UNAVAILABLE' | 'ERROR' | 'UNSUPPORTED';

export interface DeviceMetricCapability {
  slot: number;
  id: string;
  label: string;
  unit: string;
  driver: string;
  bus: SensorBus;
  state: SensorCapabilityState;
  minimumMilli: number;
  maximumMilli: number;
}

export interface UnsupportedSensorDevice {
  bus: SensorBus;
  address: number;
  identifier: string;
  reason: string;
}

export interface DeviceCapabilities {
  schemaVersion: number;
  registryVersion: number;
  maxSlots: number;
  registeredMask: number;
  metrics: DeviceMetricCapability[];
  unsupportedDevices: UnsupportedSensorDevice[];
  updatedAt: string;
}

export interface DeviceRecord {
  id: string;
  deviceId: string;
  serialNumber: string;
  name: string;
  status: DeviceLifecycleStatus;
  connectionStatus: ConnectionStatus;
  lastSeenAt: string | null;
  firmwareVersion: string;
  configurationVersion: number;
  awsThingName: string | null;
  awsIotConnected: boolean;
  hardwareUid: string | null;
  capabilities: DeviceCapabilities | null;
  debugMode: {
    enabled: boolean;
    expiresAt: string | null;
    logLevel: LogLevel;
  };
  currentJobId: string | null;
  provisioningStatus: ProvisioningStatus;
  credentialState: CredentialState;
  credentialStateUpdatedAt: string | null;
  activeCertificateId: string | null;
  candidateCertificateId: string | null;
  previousCertificateId: string | null;
  credentialRetirementStatus: CredentialRetirementStatus;
  credentialRetirementError: string | null;
  credentialRetirementUpdatedAt: string | null;
  credentialRetiredAt: string | null;
  decommissionedAt: string | null;
  decommissionReason: string | null;
  decommissionCloudOnly: boolean;
  recommissionedAt: string | null;
  recommissionChallengeHash: string | null;
  recommissionChallengeExpiresAt: string | null;
  recommissionChallengeCreatedByUserId: string | null;
  recommissionChallengeConsumedAt: string | null;
  configuration: {
    desired: DeviceConfiguration;
    reported: DeviceConfiguration;
  };
  configurationSync: DeviceConfigurationSync;
  createdAt: string;
  updatedAt: string;
}

export interface DeviceAssignmentRecord {
  userId: string;
  deviceId: string;
  role: DeviceAccessRole;
  createdAt: string;
}

export interface ConfigurationHistoryRecord {
  id: string;
  deviceId: string;
  version: number;
  desired: DeviceConfiguration;
  changedByUserId: string;
  changeReason: string | null;
  restoredFromVersion: number | null;
  createdAt: string;
}

export interface TelemetryRecord {
  id: string;
  deviceId: string;
  metric: string;
  value: number;
  unit: string;
  recordedAt: string;
}

export interface EventRecord {
  id: string;
  deviceId: string;
  severity: EventSeverity;
  code: string;
  message: string;
  status: EventStatus;
  createdAt: string;
  acknowledgedByUserId?: string;
  acknowledgedAt?: string;
  resolvedByUserId?: string;
  resolvedAt?: string;
  reopenedByUserId?: string;
  reopenedAt?: string;
}

export interface EventTransitionRecord {
  id: string;
  eventId: string;
  fromStatus: EventStatus | null;
  toStatus: EventStatus;
  actorUserId: string | null;
  createdAt: string;
}

export interface DiagnosticLogRecord {
  id: string;
  deviceId: string;
  level: LogLevel;
  message: string;
  createdAt: string;
}

export interface CommandRecord {
  id: string;
  commandId: string;
  deviceId: string;
  type: string;
  value: unknown;
  topic: string;
  sentToAws: boolean;
  status: CommandStatus;
  resultMessage?: string;
  executedAt?: string;
  requestedByUserId: string;
  requestedAt: string;
}

export interface ProvisioningTokenRecord {
  id: string;
  deviceId: string;
  tokenHash: string;
  tokenHint: string;
  expiresAt: string;
  maxAttempts: number;
  attempts: number;
  lastAttemptAt: string | null;
  nextAttemptAt: string | null;
  activationCommandId: string | null;
  activationStartedAt: string | null;
  activationHardwareUid: string | null;
  claimedByUserId?: string | null;
  consumedAt: string | null;
  revokedAt: string | null;
  revokedByUserId: string | null;
  revocationCommandId: string | null;
  revocationStartedAt: string | null;
  revocationCompletedAt: string | null;
  createdByUserId: string;
  createdAt: string;
}

export interface JobRecord {
  id: string;
  deviceId: string;
  type: 'FIRMWARE_UPDATE' | 'SERVICE_OPERATION' | 'CONFIG_SYNC' | 'REBOOT';
  status: JobStatus;
  progressPercent: number;
  firmwareId?: string;
  rollbackAuthorized?: boolean;
  rollbackFromVersion?: number;
  awsJobId?: string;
  otaPhase?: string;
  s3Key?: string;
  firmwareVersion?: string;
  checksum?: string;
  integrityStatus: FirmwareIntegrityStatus;
  retryCount: number;
  createdByUserId: string;
  createdAt: string;
  updatedAt: string;
}

export interface JobHistoryRecord {
  id: string;
  jobId: string;
  status: JobStatus;
  message: string;
  createdAt: string;
}

export interface FirmwareRecord {
  id: string;
  version: string;
  imageVersion: number;
  fileName: string;
  sizeBytes: number;
  checksum: string;
  payloadChecksum: string;
  signingKeyFingerprint: string;
  s3Key?: string;
  storageStatus: FirmwareStorageStatus;
  releaseStatus: FirmwareReleaseStatus;
  deprecatedAt: string | null;
  deprecatedByUserId: string | null;
  createdAt: string;
}
