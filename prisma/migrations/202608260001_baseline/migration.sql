-- CreateEnum
CREATE TYPE "SystemRole" AS ENUM ('SYSTEM_ADMIN', 'USER');

-- CreateEnum
CREATE TYPE "DeviceAccessRole" AS ENUM ('OWNER', 'TECHNICIAN', 'OPERATOR', 'VIEWER');

-- CreateEnum
CREATE TYPE "DeviceLifecycleStatus" AS ENUM ('ACTIVE', 'INACTIVE', 'ERROR', 'DECOMMISSIONED');

-- CreateEnum
CREATE TYPE "ConnectionStatus" AS ENUM ('ONLINE', 'OFFLINE');

-- CreateEnum
CREATE TYPE "ProvisioningStatus" AS ENUM ('NOT_STARTED', 'TOKEN_ISSUED', 'IN_PROGRESS', 'PROVISIONED', 'FAILED');

-- CreateEnum
CREATE TYPE "EventSeverity" AS ENUM ('INFO', 'WARNING', 'ALARM', 'CRITICAL');

-- CreateEnum
CREATE TYPE "EventStatus" AS ENUM ('NEW', 'ACKNOWLEDGED', 'RESOLVED');

-- CreateEnum
CREATE TYPE "LogLevel" AS ENUM ('ERROR', 'WARN', 'INFO', 'DEBUG', 'TRACE');

-- CreateEnum
CREATE TYPE "JobStatus" AS ENUM ('QUEUED', 'CANCEL_REQUESTED', 'DOWNLOADING', 'INSTALLING', 'TRIAL', 'IN_PROGRESS', 'SUCCEEDED', 'FAILED', 'RETRYING', 'ROLLED_BACK', 'REJECTED', 'CANCELED', 'TIMED_OUT');

-- CreateEnum
CREATE TYPE "FirmwareIntegrityStatus" AS ENUM ('PENDING', 'VALID', 'INVALID');

-- CreateEnum
CREATE TYPE "FirmwareStorageStatus" AS ENUM ('VALIDATED', 'UPLOADED');

-- CreateEnum
CREATE TYPE "FirmwareReleaseStatus" AS ENUM ('ACTIVE', 'DEPRECATED');

-- CreateTable
CREATE TABLE "User" (
    "id" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "passwordHash" TEXT NOT NULL,
    "systemRole" "SystemRole" NOT NULL DEFAULT 'USER',
    "refreshTokenHash" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "User_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Device" (
    "id" TEXT NOT NULL,
    "deviceId" TEXT NOT NULL,
    "serialNumber" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "status" "DeviceLifecycleStatus" NOT NULL DEFAULT 'INACTIVE',
    "connectionStatus" "ConnectionStatus" NOT NULL DEFAULT 'OFFLINE',
    "lastSeenAt" TIMESTAMP(3),
    "firmwareVersion" TEXT NOT NULL DEFAULT '0.0.0',
    "configurationVersion" INTEGER NOT NULL DEFAULT 1,
    "configurationDesired" JSONB NOT NULL DEFAULT '{}',
    "configurationReported" JSONB NOT NULL DEFAULT '{}',
    "configurationRequestVersion" INTEGER NOT NULL DEFAULT 0,
    "configurationReportedVersion" INTEGER NOT NULL DEFAULT 0,
    "configurationSyncStatus" TEXT NOT NULL DEFAULT 'PENDING',
    "configurationSyncMessage" TEXT,
    "configurationReportedAt" TIMESTAMP(3),
    "awsThingName" TEXT,
    "awsIotConnected" BOOLEAN NOT NULL DEFAULT false,
    "hardwareUid" TEXT,
    "sensorCapabilities" JSONB,
    "capabilitiesUpdatedAt" TIMESTAMP(3),
    "debugEnabled" BOOLEAN NOT NULL DEFAULT false,
    "debugExpiresAt" TIMESTAMP(3),
    "debugLogLevel" "LogLevel" NOT NULL DEFAULT 'INFO',
    "provisioningStatus" "ProvisioningStatus" NOT NULL DEFAULT 'NOT_STARTED',
    "credentialState" TEXT NOT NULL DEFAULT 'EMPTY',
    "credentialStateUpdatedAt" TIMESTAMP(3),
    "activeCertificateId" TEXT,
    "candidateCertificateId" TEXT,
    "previousCertificateId" TEXT,
    "credentialRetirementStatus" TEXT NOT NULL DEFAULT 'NONE',
    "credentialRetirementError" TEXT,
    "credentialRetirementUpdatedAt" TIMESTAMP(3),
    "credentialRetiredAt" TIMESTAMP(3),
    "currentJobId" TEXT,
    "decommissionedAt" TIMESTAMP(3),
    "decommissionReason" TEXT,
    "decommissionCloudOnly" BOOLEAN NOT NULL DEFAULT false,
    "recommissionedAt" TIMESTAMP(3),
    "recommissionChallengeHash" TEXT,
    "recommissionChallengeExpiresAt" TIMESTAMP(3),
    "recommissionChallengeCreatedByUserId" TEXT,
    "recommissionChallengeConsumedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Device_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DeviceAssignment" (
    "userId" TEXT NOT NULL,
    "deviceId" TEXT NOT NULL,
    "role" "DeviceAccessRole" NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DeviceAssignment_pkey" PRIMARY KEY ("userId","deviceId")
);

-- CreateTable
CREATE TABLE "Telemetry" (
    "id" TEXT NOT NULL,
    "deviceId" TEXT NOT NULL,
    "metric" TEXT NOT NULL,
    "value" DOUBLE PRECISION NOT NULL,
    "unit" TEXT NOT NULL,
    "recordedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Telemetry_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Event" (
    "id" TEXT NOT NULL,
    "deviceId" TEXT NOT NULL,
    "severity" "EventSeverity" NOT NULL,
    "code" TEXT NOT NULL,
    "message" TEXT NOT NULL,
    "status" "EventStatus" NOT NULL DEFAULT 'NEW',
    "acknowledgedByUserId" TEXT,
    "acknowledgedAt" TIMESTAMP(3),
    "resolvedByUserId" TEXT,
    "resolvedAt" TIMESTAMP(3),
    "reopenedByUserId" TEXT,
    "reopenedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Event_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EventTransition" (
    "id" TEXT NOT NULL,
    "eventId" TEXT NOT NULL,
    "fromStatus" "EventStatus",
    "toStatus" "EventStatus" NOT NULL,
    "actorUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "EventTransition_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DiagnosticLog" (
    "id" TEXT NOT NULL,
    "deviceId" TEXT NOT NULL,
    "level" "LogLevel" NOT NULL,
    "message" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DiagnosticLog_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Command" (
    "id" TEXT NOT NULL,
    "commandId" TEXT NOT NULL,
    "deviceId" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "value" JSONB,
    "topic" TEXT NOT NULL,
    "sentToAws" BOOLEAN NOT NULL DEFAULT false,
    "status" TEXT NOT NULL DEFAULT 'SENT',
    "resultMessage" TEXT,
    "executedAt" TIMESTAMP(3),
    "requestedByUserId" TEXT NOT NULL,
    "requestedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Command_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ConfigurationHistory" (
    "id" TEXT NOT NULL,
    "deviceId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "desired" JSONB NOT NULL,
    "changedByUserId" TEXT NOT NULL,
    "changeReason" TEXT,
    "restoredFromVersion" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ConfigurationHistory_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProvisioningToken" (
    "id" TEXT NOT NULL,
    "deviceId" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "tokenHint" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "maxAttempts" INTEGER NOT NULL DEFAULT 5,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "lastAttemptAt" TIMESTAMP(3),
    "nextAttemptAt" TIMESTAMP(3),
    "activationCommandId" TEXT,
    "activationStartedAt" TIMESTAMP(3),
    "activationHardwareUid" TEXT,
    "consumedAt" TIMESTAMP(3),
    "revokedAt" TIMESTAMP(3),
    "revokedByUserId" TEXT,
    "revocationCommandId" TEXT,
    "revocationStartedAt" TIMESTAMP(3),
    "revocationCompletedAt" TIMESTAMP(3),
    "createdByUserId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ProvisioningToken_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProvisioningRateLimit" (
    "key" TEXT NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 1,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ProvisioningRateLimit_pkey" PRIMARY KEY ("key")
);

-- CreateTable
CREATE TABLE "Job" (
    "id" TEXT NOT NULL,
    "deviceId" TEXT NOT NULL,
    "firmwareId" TEXT,
    "rollbackAuthorized" BOOLEAN NOT NULL DEFAULT false,
    "rollbackFromVersion" INTEGER,
    "awsJobId" TEXT,
    "type" TEXT NOT NULL,
    "status" "JobStatus" NOT NULL DEFAULT 'QUEUED',
    "progressPercent" INTEGER NOT NULL DEFAULT 0,
    "otaPhase" TEXT,
    "s3Key" TEXT,
    "firmwareVersion" TEXT,
    "checksum" TEXT,
    "integrityStatus" "FirmwareIntegrityStatus" NOT NULL DEFAULT 'PENDING',
    "retryCount" INTEGER NOT NULL DEFAULT 0,
    "createdByUserId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Job_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "JobHistory" (
    "id" TEXT NOT NULL,
    "jobId" TEXT NOT NULL,
    "status" "JobStatus" NOT NULL,
    "message" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "JobHistory_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Firmware" (
    "id" TEXT NOT NULL,
    "version" TEXT NOT NULL,
    "imageVersion" INTEGER,
    "fileName" TEXT NOT NULL,
    "sizeBytes" INTEGER NOT NULL,
    "checksum" TEXT NOT NULL,
    "payloadChecksum" TEXT NOT NULL DEFAULT '',
    "signingKeyFingerprint" TEXT NOT NULL DEFAULT '',
    "s3Key" TEXT,
    "storageStatus" "FirmwareStorageStatus" NOT NULL DEFAULT 'VALIDATED',
    "releaseStatus" "FirmwareReleaseStatus" NOT NULL DEFAULT 'ACTIVE',
    "deprecatedAt" TIMESTAMP(3),
    "deprecatedByUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Firmware_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "User_email_key" ON "User"("email");

-- CreateIndex
CREATE UNIQUE INDEX "Device_deviceId_key" ON "Device"("deviceId");

-- CreateIndex
CREATE UNIQUE INDEX "Device_serialNumber_key" ON "Device"("serialNumber");

-- CreateIndex
CREATE UNIQUE INDEX "Device_hardwareUid_key" ON "Device"("hardwareUid");

-- CreateIndex
CREATE INDEX "Telemetry_deviceId_metric_recordedAt_idx" ON "Telemetry"("deviceId", "metric", "recordedAt");

-- CreateIndex
CREATE INDEX "Event_deviceId_severity_status_createdAt_idx" ON "Event"("deviceId", "severity", "status", "createdAt");

-- CreateIndex
CREATE INDEX "EventTransition_eventId_createdAt_idx" ON "EventTransition"("eventId", "createdAt");

-- CreateIndex
CREATE INDEX "DiagnosticLog_deviceId_level_createdAt_idx" ON "DiagnosticLog"("deviceId", "level", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "Command_commandId_key" ON "Command"("commandId");

-- CreateIndex
CREATE INDEX "Command_deviceId_requestedAt_idx" ON "Command"("deviceId", "requestedAt");

-- CreateIndex
CREATE INDEX "ConfigurationHistory_deviceId_version_idx" ON "ConfigurationHistory"("deviceId", "version");

-- CreateIndex
CREATE UNIQUE INDEX "ProvisioningToken_tokenHash_key" ON "ProvisioningToken"("tokenHash");

-- CreateIndex
CREATE UNIQUE INDEX "ProvisioningToken_activationCommandId_key" ON "ProvisioningToken"("activationCommandId");

-- CreateIndex
CREATE INDEX "ProvisioningToken_deviceId_expiresAt_idx" ON "ProvisioningToken"("deviceId", "expiresAt");

-- CreateIndex
CREATE INDEX "ProvisioningRateLimit_expiresAt_idx" ON "ProvisioningRateLimit"("expiresAt");

-- CreateIndex
CREATE UNIQUE INDEX "Job_awsJobId_key" ON "Job"("awsJobId");

-- CreateIndex
CREATE INDEX "Job_deviceId_status_createdAt_idx" ON "Job"("deviceId", "status", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "Firmware_version_key" ON "Firmware"("version");

-- CreateIndex
CREATE UNIQUE INDEX "Firmware_imageVersion_key" ON "Firmware"("imageVersion");

-- AddForeignKey
ALTER TABLE "DeviceAssignment" ADD CONSTRAINT "DeviceAssignment_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DeviceAssignment" ADD CONSTRAINT "DeviceAssignment_deviceId_fkey" FOREIGN KEY ("deviceId") REFERENCES "Device"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Telemetry" ADD CONSTRAINT "Telemetry_deviceId_fkey" FOREIGN KEY ("deviceId") REFERENCES "Device"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Event" ADD CONSTRAINT "Event_deviceId_fkey" FOREIGN KEY ("deviceId") REFERENCES "Device"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EventTransition" ADD CONSTRAINT "EventTransition_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "Event"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DiagnosticLog" ADD CONSTRAINT "DiagnosticLog_deviceId_fkey" FOREIGN KEY ("deviceId") REFERENCES "Device"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Command" ADD CONSTRAINT "Command_deviceId_fkey" FOREIGN KEY ("deviceId") REFERENCES "Device"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ConfigurationHistory" ADD CONSTRAINT "ConfigurationHistory_deviceId_fkey" FOREIGN KEY ("deviceId") REFERENCES "Device"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ConfigurationHistory" ADD CONSTRAINT "ConfigurationHistory_changedByUserId_fkey" FOREIGN KEY ("changedByUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProvisioningToken" ADD CONSTRAINT "ProvisioningToken_deviceId_fkey" FOREIGN KEY ("deviceId") REFERENCES "Device"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProvisioningToken" ADD CONSTRAINT "ProvisioningToken_createdByUserId_fkey" FOREIGN KEY ("createdByUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Job" ADD CONSTRAINT "Job_deviceId_fkey" FOREIGN KEY ("deviceId") REFERENCES "Device"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Job" ADD CONSTRAINT "Job_createdByUserId_fkey" FOREIGN KEY ("createdByUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Job" ADD CONSTRAINT "Job_firmwareId_fkey" FOREIGN KEY ("firmwareId") REFERENCES "Firmware"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "JobHistory" ADD CONSTRAINT "JobHistory_jobId_fkey" FOREIGN KEY ("jobId") REFERENCES "Job"("id") ON DELETE CASCADE ON UPDATE CASCADE;
