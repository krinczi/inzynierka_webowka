import { BadRequestException, Injectable, Optional, UnauthorizedException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { PrismaService } from '../common/prisma/prisma.service';
import { MockDataStore } from '../common/store/mock-data.store';
import {
  ConnectionStatus,
  CommandRecord,
  CommandStatus,
  ConfigurationSyncStatus,
  DeviceAccessRole,
  DeviceConfiguration,
  DeviceCapabilities,
  DeviceMetricCapability,
  SensorBus,
  SensorCapabilityState,
  UnsupportedSensorDevice,
  DeviceLifecycleStatus,
  DeviceRecord,
  CredentialRetirementStatus,
  CredentialState,
  DiagnosticLogRecord,
  EventRecord,
  EventSeverity,
  EventStatus,
  FirmwareIntegrityStatus,
  JobHistoryRecord,
  JobRecord,
  JobStatus,
  LogLevel,
  ProvisioningTokenRecord,
  ProvisioningStatus,
  TelemetryRecord
} from '../common/types';
import { parseReportedConfigurationMessage } from '../configuration/configuration.contract';
import { RealtimeGateway } from '../messaging/realtime.gateway';
import { IotIngestMessageDto } from './dto/iot-ingest-message.dto';
import { parseDeviceAlertMessage, parseDeviceDiagnosticMessage } from './iot-event.contract';

interface ParsedTopic {
  deviceId: string;
  channel: string;
}

@Injectable()
export class IotIngestService {
  private readonly topicPrefix = process.env.AWS_IOT_TOPIC_PREFIX ?? 'iot/v1/dev/devices';
  private readonly ingestSecret = process.env.IOT_INGEST_SECRET ?? '';

  constructor(
    private readonly store: MockDataStore,
    private readonly realtime: RealtimeGateway,
    @Optional() private readonly prisma?: PrismaService
  ) {}

  async ingest(dto: IotIngestMessageDto, ingestSecret?: string) {
    this.assertAuthorized(ingestSecret);
    const parsedTopic = this.parseTopic(dto.topic);
    const payload = this.assertPayloadDevice(parsedTopic.deviceId, dto.payload);
    await this.store.ready();
    const existingDevice = this.store.devices.find(
      (device) => device.deviceId === parsedTopic.deviceId
    );
    if (existingDevice?.status === DeviceLifecycleStatus.Decommissioned) {
      return {
        accepted: true,
        ignored: true,
        type: parsedTopic.channel,
        deviceId: parsedTopic.deviceId,
        status: ConnectionStatus.Offline,
        reason: 'DEVICE_DECOMMISSIONED'
      };
    }
    const ingestedAt = dto.receivedAt ?? new Date().toISOString();
    const receivedAt = this.timestampToIso(payload.ts) ?? ingestedAt;

    switch (parsedTopic.channel) {
      case 'status':
        return this.ingestStatus(parsedTopic.deviceId, payload, receivedAt);
      case 'telemetry':
        return this.ingestTelemetry(parsedTopic.deviceId, payload, receivedAt, ingestedAt);
      case 'capabilities':
        return this.ingestCapabilities(parsedTopic.deviceId, payload, receivedAt);
      case 'alerts':
        return this.ingestAlert(parsedTopic.deviceId, payload, receivedAt);
      case 'diagnostics':
        return this.ingestDiagnostic(parsedTopic.deviceId, payload, receivedAt);
      case 'cmd/result':
        return this.ingestCommandResult(parsedTopic.deviceId, payload, receivedAt);
      case 'config/reported':
        return this.ingestReportedConfig(parsedTopic.deviceId, payload, receivedAt);
      case 'jobs/result':
        return this.ingestJobResult(parsedTopic.deviceId, payload, receivedAt);
      default:
        throw new BadRequestException(`Nieobsługiwany kanał MQTT: ${parsedTopic.channel}`);
    }
  }

  private assertAuthorized(ingestSecret?: string) {
    if (this.ingestSecret && ingestSecret !== this.ingestSecret) {
      throw new UnauthorizedException('Nieprawidłowy sekret ingest MQTT.');
    }
  }

  private parseTopic(topic: string): ParsedTopic {
    const prefixParts = this.normalizeTopic(this.topicPrefix).split('/');
    const topicParts = this.normalizeTopic(topic).split('/');
    const matchesPrefix = prefixParts.every((part, index) => topicParts[index] === part);

    if (!matchesPrefix || topicParts.length < prefixParts.length + 2) {
      throw new BadRequestException(`Topic nie pasuje do prefiksu ${this.topicPrefix}.`);
    }

    return {
      deviceId: topicParts[prefixParts.length],
      channel: topicParts.slice(prefixParts.length + 1).join('/')
    };
  }

  private normalizeTopic(topic: string) {
    return topic.replace(/^\/+|\/+$/g, '');
  }

  private assertPayloadDevice(
    topicDeviceId: string,
    payload: Record<string, unknown>
  ): Record<string, unknown> {
    if (payload.deviceId && payload.deviceId !== topicDeviceId) {
      throw new BadRequestException('deviceId w payloadzie nie zgadza się z topicem MQTT.');
    }

    return {
      ...payload,
      deviceId: topicDeviceId
    };
  }

  private async ingestStatus(
    deviceId: string,
    payload: Record<string, unknown>,
    receivedAt: string
  ) {
    const device = await this.getOrCreateDevice(deviceId, payload);
    const state = String(payload.state ?? 'online').toLowerCase();
    device.connectionStatus =
      state === 'offline' ? ConnectionStatus.Offline : ConnectionStatus.Online;
    device.status = state === 'error' ? DeviceLifecycleStatus.Error : DeviceLifecycleStatus.Active;
    device.lastSeenAt = receivedAt;
    device.awsIotConnected = device.connectionStatus === ConnectionStatus.Online;
    device.updatedAt = receivedAt;

    if (typeof payload.firmwareVersion === 'string' && payload.firmwareVersion.trim()) {
      device.firmwareVersion = payload.firmwareVersion;
    }

    this.applyInteractionStatus(device, payload.interaction, receivedAt);
    const credentialLifecycleEvent = this.applyProvisioningStatus(
      device,
      payload.provisioning,
      receivedAt
    );
    await this.reconcileProvisioningToken(device, receivedAt);

    if (credentialLifecycleEvent) {
      const event: EventRecord = {
        id: randomUUID(),
        deviceId: device.id,
        severity: credentialLifecycleEvent.severity,
        code: credentialLifecycleEvent.code,
        message: credentialLifecycleEvent.message,
        status: EventStatus.New,
        createdAt: receivedAt
      };
      this.store.events.push(event);
      await this.persistEvent(event);
      this.trimByNewest(this.store.events, 2_000, 'createdAt');
    }

    await this.persistDevice(device);
    this.publishRealtime('iot.status', {
      deviceId,
      status: device.connectionStatus,
      interactionMode: device.debugMode,
      provisioningStatus: device.provisioningStatus,
      credentialState: device.credentialState,
      credentialStateUpdatedAt: device.credentialStateUpdatedAt,
      credentialRetirementStatus: device.credentialRetirementStatus,
      hardwareUid: device.hardwareUid,
      receivedAt
    });
    return {
      accepted: true,
      type: 'status',
      deviceId,
      status: device.connectionStatus,
      interactionMode: device.debugMode,
      provisioningStatus: device.provisioningStatus,
      credentialState: device.credentialState,
      credentialStateUpdatedAt: device.credentialStateUpdatedAt,
      credentialRetirementStatus: device.credentialRetirementStatus,
      hardwareUid: device.hardwareUid
    };
  }

  private applyInteractionStatus(
    device: DeviceRecord,
    rawInteraction: unknown,
    receivedAt: string
  ) {
    if (rawInteraction === undefined) {
      return;
    }

    if (
      typeof rawInteraction !== 'object' ||
      rawInteraction === null ||
      Array.isArray(rawInteraction)
    ) {
      throw new BadRequestException('Pole interaction w statusie musi być obiektem.');
    }

    const interaction = rawInteraction as Record<string, unknown>;
    if (typeof interaction.active !== 'boolean') {
      throw new BadRequestException('Pole interaction.active musi być wartością boolean.');
    }

    const remainingSeconds = interaction.remainingSeconds;
    if (
      !Number.isInteger(remainingSeconds) ||
      (remainingSeconds as number) < 0 ||
      (remainingSeconds as number) > 1800
    ) {
      throw new BadRequestException(
        'Pole interaction.remainingSeconds musi być liczbą całkowitą od 0 do 1800.'
      );
    }

    device.debugMode.enabled = interaction.active;
    device.debugMode.expiresAt = interaction.active
      ? new Date(Date.parse(receivedAt) + (remainingSeconds as number) * 1000).toISOString()
      : null;
    device.debugMode.logLevel = interaction.active
      ? LogLevel.Debug
      : device.configuration.reported.diagnostics.logLevel;
  }

  private applyProvisioningStatus(
    device: DeviceRecord,
    rawProvisioning: unknown,
    receivedAt: string
  ) {
    if (rawProvisioning === undefined) {
      return;
    }

    if (
      typeof rawProvisioning !== 'object' ||
      rawProvisioning === null ||
      Array.isArray(rawProvisioning)
    ) {
      throw new BadRequestException('Pole provisioning w statusie musi być obiektem.');
    }

    const provisioning = rawProvisioning as Record<string, unknown>;
    const hardwareUid =
      typeof provisioning.hardwareUid === 'string'
        ? provisioning.hardwareUid.trim().toUpperCase()
        : '';
    const state = String(provisioning.state ?? '').toUpperCase();
    const rawCertificateId = provisioning.certificateId;
    const certificateId =
      typeof rawCertificateId === 'string' ? rawCertificateId.trim().toLowerCase() : '';
    const statusByState: Record<string, ProvisioningStatus> = {
      UNPROVISIONED: ProvisioningStatus.NotStarted,
      TOKEN_ISSUED: ProvisioningStatus.TokenIssued,
      IN_PROGRESS: ProvisioningStatus.InProgress,
      PROVISIONED: ProvisioningStatus.Provisioned,
      FAILED: ProvisioningStatus.Failed
    };
    const credentialStateByName: Record<string, CredentialState> = {
      EMPTY: CredentialState.Empty,
      PENDING_REGISTRATION: CredentialState.PendingRegistration,
      PROVISIONED: CredentialState.Provisioned,
      ROTATION_REQUESTED: CredentialState.RotationRequested,
      ROTATION_PENDING: CredentialState.RotationPending,
      ROTATION_VALIDATING: CredentialState.RotationValidating
    };

    if (!/^[0-9A-F]{24}$/.test(hardwareUid)) {
      throw new BadRequestException('Pole provisioning.hardwareUid ma nieprawidłowy format.');
    }
    if (!statusByState[state]) {
      throw new BadRequestException('Pole provisioning.state ma nieobsługiwaną wartość.');
    }
    const rawCredentialState = provisioning.credentialState;
    if (
      rawCredentialState !== undefined &&
      !credentialStateByName[String(rawCredentialState).toUpperCase()]
    ) {
      throw new BadRequestException('Pole provisioning.credentialState ma nieobsługiwaną wartość.');
    }
    if (rawCertificateId !== undefined && certificateId && !/^[0-9a-f]{64}$/.test(certificateId)) {
      throw new BadRequestException('Pole provisioning.certificateId ma nieprawidłowy format.');
    }
    if (device.hardwareUid && device.hardwareUid !== hardwareUid) {
      throw new BadRequestException('UID sprzętowy nie zgadza się z przypisanym urządzeniem.');
    }
    if (
      this.store.devices.some(
        (entry) => entry.id !== device.id && entry.hardwareUid === hardwareUid
      )
    ) {
      throw new BadRequestException('UID sprzętowy jest już przypisany do innego urządzenia.');
    }

    device.hardwareUid = hardwareUid;
    const reportedStatus = statusByState[state];
    const hasPendingBackendFlow = [
      ProvisioningStatus.TokenIssued,
      ProvisioningStatus.InProgress
    ].includes(device.provisioningStatus);
    if (!(reportedStatus === ProvisioningStatus.NotStarted && hasPendingBackendFlow)) {
      device.provisioningStatus = reportedStatus;
    }

    const previousCredentialState = device.credentialState;
    const rotationInProgress = [
      CredentialState.RotationRequested,
      CredentialState.RotationPending,
      CredentialState.RotationValidating
    ].includes(device.credentialState);
    const reportedCredentialState =
      rawCredentialState === undefined
        ? reportedStatus === ProvisioningStatus.Provisioned && !rotationInProgress
          ? CredentialState.Provisioned
          : device.credentialState
        : credentialStateByName[String(rawCredentialState).toUpperCase()];
    if (device.credentialState !== reportedCredentialState) {
      device.credentialState = reportedCredentialState;
      device.credentialStateUpdatedAt = receivedAt;
    }

    return this.applyCertificateLifecycle(
      device,
      previousCredentialState,
      reportedCredentialState,
      certificateId,
      receivedAt
    );
  }

  private applyCertificateLifecycle(
    device: DeviceRecord,
    previousState: CredentialState,
    reportedState: CredentialState,
    certificateId: string,
    receivedAt: string
  ): { severity: EventSeverity; code: string; message: string } | null {
    if (!certificateId) {
      return null;
    }

    if (reportedState === CredentialState.RotationRequested) {
      if (!device.activeCertificateId) {
        device.activeCertificateId = certificateId;
      }
      return null;
    }

    if (
      reportedState === CredentialState.RotationPending ||
      reportedState === CredentialState.RotationValidating
    ) {
      if (certificateId !== device.activeCertificateId) {
        device.candidateCertificateId = certificateId;
      }
      return null;
    }

    if (reportedState !== CredentialState.Provisioned) {
      return null;
    }

    if (!device.activeCertificateId) {
      device.activeCertificateId = certificateId;
      device.candidateCertificateId = null;
      return null;
    }

    if (certificateId === device.activeCertificateId) {
      if (
        device.candidateCertificateId &&
        device.candidateCertificateId !== device.activeCertificateId &&
        [
          CredentialState.RotationRequested,
          CredentialState.RotationPending,
          CredentialState.RotationValidating
        ].includes(previousState)
      ) {
        device.candidateCertificateId = null;
        device.previousCertificateId = null;
        device.credentialRetirementStatus = CredentialRetirementStatus.None;
        device.credentialRetirementError = null;
        device.credentialRetirementUpdatedAt = receivedAt;
        device.credentialRetiredAt = null;
        return {
          severity: EventSeverity.Warning,
          code: 'CREDENTIAL_ROTATION_ROLLED_BACK',
          message: 'Urządzenie powróciło do poprzedniego certyfikatu.'
        };
      }
      return null;
    }

    device.previousCertificateId = device.activeCertificateId;
    device.activeCertificateId = certificateId;
    device.candidateCertificateId = null;
    device.credentialRetirementStatus = CredentialRetirementStatus.Pending;
    device.credentialRetirementError = null;
    device.credentialRetirementUpdatedAt = receivedAt;
    device.credentialRetiredAt = null;
    return {
      severity: EventSeverity.Info,
      code: 'CREDENTIAL_ROTATION_READY_FOR_RETIREMENT',
      message: 'Nowy certyfikat został zatwierdzony; poprzedni oczekuje na kontrolowane wycofanie.'
    };
  }

  private async ingestCapabilities(
    deviceId: string,
    payload: Record<string, unknown>,
    receivedAt: string
  ) {
    const integer = (value: unknown, name: string, minimum: number, maximum: number) => {
      if (!Number.isInteger(value) || Number(value) < minimum || Number(value) > maximum) {
        throw new BadRequestException(`Nieprawidłowe pole capabilities.${name}.`);
      }
      return Number(value);
    };
    const text = (
      value: unknown,
      name: string,
      maximum: number,
      pattern?: RegExp,
      allowEmpty = false
    ) => {
      if (
        typeof value !== 'string' ||
        (!allowEmpty && value.length === 0) ||
        value.length > maximum ||
        (pattern && !pattern.test(value))
      ) {
        throw new BadRequestException(`Nieprawidłowe pole capabilities.${name}.`);
      }
      return value;
    };
    const buses = new Set<SensorBus>([
      'INTERNAL',
      'ADC',
      'I2C',
      'SPI',
      'UART',
      'CAN',
      'ONEWIRE',
      'DIGITAL',
      'VIRTUAL'
    ]);
    const states = new Set<SensorCapabilityState>([
      'UNKNOWN',
      'AVAILABLE',
      'UNAVAILABLE',
      'ERROR',
      'UNSUPPORTED'
    ]);
    const schemaVersion = integer(payload.schemaVersion, 'schemaVersion', 1, 1);
    const registryVersion = integer(payload.registryVersion, 'registryVersion', 1, 0xffff);
    const maxSlots = integer(payload.maxSlots, 'maxSlots', 1, 32);
    const registeredMask = integer(payload.registeredMask, 'registeredMask', 0, 0xffffffff);
    if (!Array.isArray(payload.metrics) || payload.metrics.length > maxSlots) {
      throw new BadRequestException('Nieprawidłowa lista capabilities.metrics.');
    }

    const slots = new Set<number>();
    const ids = new Set<string>();
    const metrics: DeviceMetricCapability[] = payload.metrics.map((raw, index) => {
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
        throw new BadRequestException(`Nieprawidłowa metryka capabilities.metrics[${index}].`);
      }
      const item = raw as Record<string, unknown>;
      const slot = integer(item.slot, `metrics[${index}].slot`, 0, maxSlots - 1);
      const id = text(item.id, `metrics[${index}].id`, 31, /^[a-z][a-z0-9_.-]{0,30}$/);
      const bus = text(item.bus, `metrics[${index}].bus`, 12) as SensorBus;
      const state = text(item.state, `metrics[${index}].state`, 16) as SensorCapabilityState;
      if (slots.has(slot) || ids.has(id) || !buses.has(bus) || !states.has(state)) {
        throw new BadRequestException('Capabilities zawiera duplikat lub nieobsługiwaną wartość.');
      }
      slots.add(slot);
      ids.add(id);
      const minimumMilli = integer(
        item.minimumMilli,
        `metrics[${index}].minimumMilli`,
        -0x80000000,
        0x7fffffff
      );
      const maximumMilli = integer(
        item.maximumMilli,
        `metrics[${index}].maximumMilli`,
        -0x80000000,
        0x7fffffff
      );
      if (maximumMilli !== 0 && minimumMilli > maximumMilli) {
        throw new BadRequestException('Zakres capability ma odwrócone granice.');
      }
      return {
        slot,
        id,
        label: text(item.label, `metrics[${index}].label`, 47),
        unit: text(item.unit, `metrics[${index}].unit`, 15, undefined, true),
        driver: text(item.driver, `metrics[${index}].driver`, 31),
        bus,
        state,
        minimumMilli,
        maximumMilli
      };
    });

    const calculatedMask = metrics.reduce((mask, metric) => mask + 2 ** metric.slot, 0);
    if (calculatedMask !== registeredMask) {
      throw new BadRequestException('registeredMask nie odpowiada liście metryk.');
    }

    const unsupportedPayload = payload.unsupportedDevices ?? [];
    if (!Array.isArray(unsupportedPayload) || unsupportedPayload.length > 8) {
      throw new BadRequestException('Nieprawidłowa lista unsupportedDevices.');
    }
    const unsupportedDevices: UnsupportedSensorDevice[] = unsupportedPayload.map((raw, index) => {
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
        throw new BadRequestException(`Nieprawidłowy unsupportedDevices[${index}].`);
      }
      const item = raw as Record<string, unknown>;
      const bus = text(item.bus, `unsupportedDevices[${index}].bus`, 12) as SensorBus;
      if (!buses.has(bus)) {
        throw new BadRequestException('Nieobsługiwana magistrala sensora.');
      }
      return {
        bus,
        address: integer(item.address, `unsupportedDevices[${index}].address`, 0, 0xffff),
        identifier: text(item.identifier, `unsupportedDevices[${index}].identifier`, 64),
        reason: text(item.reason, `unsupportedDevices[${index}].reason`, 96)
      };
    });

    const device = await this.getOrCreateDevice(deviceId, payload);
    const capabilities: DeviceCapabilities = {
      schemaVersion,
      registryVersion,
      maxSlots,
      registeredMask,
      metrics,
      unsupportedDevices,
      updatedAt: receivedAt
    };
    device.capabilities = capabilities;
    device.lastSeenAt = receivedAt;
    device.connectionStatus = ConnectionStatus.Online;
    device.awsIotConnected = true;
    device.updatedAt = receivedAt;
    await this.persistDevice(device);
    this.publishRealtime('iot.capabilities', {
      deviceId,
      metricCount: metrics.length,
      unsupportedCount: unsupportedDevices.length,
      receivedAt
    });
    return {
      accepted: true,
      type: 'capabilities',
      deviceId,
      metricCount: metrics.length,
      unsupportedCount: unsupportedDevices.length
    };
  }

  private async ingestTelemetry(
    deviceId: string,
    payload: Record<string, unknown>,
    recordedAt: string,
    ingestedAt: string
  ) {
    const device = await this.getOrCreateDevice(deviceId, payload);
    const legacyMetrics = [
      ['voltage', 'V', ['voltage', 'vbat', 'batteryVoltage']],
      ['current', 'A', ['current', 'ampere']],
      ['temperature', 'degC', ['temperature', 'temp']],
      ['humidity', '%', ['humidity', 'hum']],
      ['signal', '%', ['signal', 'rssi']]
    ] as const;
    const telemetryRecords: TelemetryRecord[] = [];
    const measurements = payload.measurements;
    if (
      payload.sampleId !== undefined &&
      (typeof payload.sampleId !== 'string' ||
        !/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,95}$/.test(payload.sampleId))
    ) {
      throw new BadRequestException('Pole sampleId telemetrii ma nieprawidłowy format.');
    }
    const sampleId =
      typeof payload.sampleId === 'string' &&
      /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,95}$/.test(payload.sampleId)
        ? payload.sampleId
        : null;
    const knownRecordIds = new Set(this.store.telemetry.map((entry) => entry.id));
    const appendRecord = (metric: string, value: number, unit: string) => {
      const id = sampleId ? `${device.id}:${sampleId}:${metric}` : randomUUID();
      if (knownRecordIds.has(id)) return;
      knownRecordIds.add(id);
      telemetryRecords.push({ id, deviceId: device.id, metric, value, unit, recordedAt });
    };

    if (Array.isArray(measurements)) {
      if (measurements.length > 32) {
        throw new BadRequestException('Payload telemetrii przekracza limit 32 pomiarów.');
      }
      const seenMetrics = new Set<string>();
      for (const [index, raw] of measurements.entries()) {
        if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
          throw new BadRequestException(`Nieprawidłowy measurements[${index}].`);
        }
        const measurement = raw as Record<string, unknown>;
        const metric = String(measurement.metric ?? '');
        const unit = String(measurement.unit ?? '');
        const value = this.numberValue(measurement.value);
        const quality = String(measurement.quality ?? 'GOOD');
        const slot = Number(measurement.slot);
        const registeredCapability = device.capabilities?.metrics.find(
          (capability) => capability.id === metric
        );
        if (
          !/^[a-z][a-z0-9_.-]{0,30}$/.test(metric) ||
          !Number.isInteger(slot) ||
          slot < 0 ||
          slot > 31 ||
          unit.length > 15 ||
          value === null ||
          seenMetrics.has(metric) ||
          !['GOOD', 'STALE', 'ERROR', 'UNAVAILABLE'].includes(quality) ||
          (device.capabilities != null &&
            (!registeredCapability ||
              registeredCapability.slot !== slot ||
              registeredCapability.unit !== unit))
        ) {
          throw new BadRequestException(`Nieprawidłowy measurements[${index}].`);
        }
        seenMetrics.add(metric);
        if (quality === 'ERROR' || quality === 'UNAVAILABLE') continue;
        appendRecord(metric, value, unit);
      }
    } else {
      const telemetryPayload = this.telemetryPayload(payload);
      for (const [metric, unit, sourceKeys] of legacyMetrics) {
        const value = this.firstNumberValue(telemetryPayload, sourceKeys);
        if (value === null) continue;
        appendRecord(metric, value, unit);
      }
    }

    if (telemetryRecords.length === 0) {
      if (!sampleId) {
        throw new BadRequestException('Payload telemetrii nie zawiera pól liczbowych.');
      }

      /* QoS 1 replays update presence with broker-ingest time. */
      device.lastSeenAt = ingestedAt;
      device.connectionStatus = ConnectionStatus.Online;
      device.awsIotConnected = true;
      device.updatedAt = ingestedAt;
      await this.persistDevice(device);
      return { accepted: true, duplicate: true, type: 'telemetry', deviceId, inserted: 0 };
    }

    this.store.telemetry.push(...telemetryRecords);
    const inserted = telemetryRecords.length;

    device.lastSeenAt = ingestedAt;
    device.connectionStatus = ConnectionStatus.Online;
    device.awsIotConnected = true;
    device.updatedAt = ingestedAt;
    await this.persistDevice(device);
    await this.persistTelemetry(telemetryRecords);
    this.trimByNewest(this.store.telemetry, 5_000, 'recordedAt');
    this.publishRealtime('iot.telemetry', { deviceId, inserted, receivedAt: ingestedAt });
    return { accepted: true, duplicate: false, type: 'telemetry', deviceId, inserted };
  }

  private async ingestAlert(
    deviceId: string,
    payload: Record<string, unknown>,
    receivedAt: string
  ) {
    const alert = parseDeviceAlertMessage(payload);
    const device = await this.getOrCreateDevice(deviceId, payload);
    device.lastSeenAt = receivedAt;
    device.connectionStatus = ConnectionStatus.Online;
    device.awsIotConnected = true;
    device.updatedAt = receivedAt;
    await this.persistDevice(device);

    /* Build the idempotency key after canonical ID reconciliation. */
    const recordId = `${device.id}:${alert.eventId}`;
    const existing = this.store.events.find((entry) => entry.id === recordId);

    if (existing) {
      return {
        accepted: true,
        duplicate: true,
        type: 'alert',
        deviceId,
        severity: existing.severity
      };
    }

    const suppressionSuffix = alert.suppressedCount
      ? ` (${alert.suppressedCount} similar events suppressed)`
      : '';

    const event: EventRecord = {
      id: recordId,
      deviceId: device.id,
      severity: alert.severity,
      code: alert.code,
      message: `${alert.message}${suppressionSuffix}`,
      status: EventStatus.New,
      createdAt: receivedAt
    };
    this.store.events.push(event);

    await this.persistEvent(event);
    this.trimByNewest(this.store.events, 2_000, 'createdAt');
    this.publishRealtime('iot.alert', { deviceId, severity: alert.severity, receivedAt });
    return { accepted: true, duplicate: false, type: 'alert', deviceId, severity: alert.severity };
  }

  private async ingestDiagnostic(
    deviceId: string,
    payload: Record<string, unknown>,
    receivedAt: string
  ) {
    const diagnostic = parseDeviceDiagnosticMessage(payload);
    const device = await this.getOrCreateDevice(deviceId, payload);
    device.lastSeenAt = receivedAt;
    device.connectionStatus = ConnectionStatus.Online;
    device.awsIotConnected = true;
    device.updatedAt = receivedAt;
    await this.persistDevice(device);

    /* The canonical device ID deduplicates parallel MQTT deliveries. */
    const recordId = `${device.id}:${diagnostic.logId}`;
    const existing = this.store.diagnosticLogs.find((entry) => entry.id === recordId);

    if (existing) {
      return { accepted: true, duplicate: true, type: 'diagnostic', deviceId };
    }

    const suppressionSuffix = diagnostic.suppressedCount
      ? ` (${diagnostic.suppressedCount} similar logs suppressed)`
      : '';
    const diagnosticLog: DiagnosticLogRecord = {
      id: recordId,
      deviceId: device.id,
      level: diagnostic.level,
      message: `[${diagnostic.source}/${diagnostic.code}] ${diagnostic.message}${suppressionSuffix}`,
      createdAt: receivedAt
    };
    this.store.diagnosticLogs.push(diagnosticLog);

    await this.persistDiagnosticLog(diagnosticLog);
    this.trimByNewest(this.store.diagnosticLogs, 500, 'createdAt');
    this.publishRealtime('iot.diagnostic', { deviceId, receivedAt });
    return { accepted: true, duplicate: false, type: 'diagnostic', deviceId };
  }

  private async ingestCommandResult(
    deviceId: string,
    payload: Record<string, unknown>,
    receivedAt: string
  ) {
    const device = await this.getOrCreateDevice(deviceId, payload);
    const commandId = typeof payload.commandId === 'string' ? payload.commandId.trim() : '';
    const rawStatus = String(payload.status ?? '').toUpperCase();

    if (!commandId) {
      throw new BadRequestException('Wynik komendy nie zawiera commandId.');
    }

    if (rawStatus !== CommandStatus.Acked && rawStatus !== CommandStatus.Failed) {
      throw new BadRequestException('Status wyniku komendy musi mieć wartość ACKED albo FAILED.');
    }

    const status = rawStatus as CommandStatus;
    const message = String(
      payload.message ??
        (status === CommandStatus.Acked
          ? 'Komenda wykonana przez STM32.'
          : 'Komenda odrzucona przez STM32.')
    );
    const executedAt = this.timestampToIso(payload.executedAt) ?? receivedAt;
    const command = this.store.commands.find(
      (entry) => entry.commandId === commandId && entry.deviceId === device.id
    );

    if (command) {
      command.status = status;
      command.resultMessage = message;
      command.executedAt = executedAt;
      await this.persistCommandResult(command);

      const eventId = `${device.id}:command-result:${commandId}:${status}`;
      if (!this.store.events.some((entry) => entry.id === eventId)) {
        const event: EventRecord = {
          id: eventId,
          deviceId: device.id,
          severity: status === CommandStatus.Acked ? EventSeverity.Info : EventSeverity.Warning,
          code: status === CommandStatus.Acked ? 'COMMAND_ACKED' : 'COMMAND_FAILED',
          message: `${command.type}: ${message}`,
          status: EventStatus.New,
          createdAt: receivedAt
        };
        this.store.events.push(event);
        await this.persistEvent(event);
        this.trimByNewest(this.store.events, 2_000, 'createdAt');
      }

      if (command.type === 'provisioning.apply') {
        device.provisioningStatus =
          status === CommandStatus.Acked
            ? ProvisioningStatus.Provisioned
            : ProvisioningStatus.Failed;
        await this.settleProvisioningToken(command.commandId, status, receivedAt);
      }
      if (command.type === 'provisioning.cancel') {
        await this.settleProvisioningRevocation(command.commandId, status, receivedAt);
      }
      if (command.type === 'jobs.cancel' && status === CommandStatus.Acked) {
        const value =
          command.value && typeof command.value === 'object' && !Array.isArray(command.value)
            ? (command.value as Record<string, unknown>)
            : {};
        const requestedJobId = typeof value.jobId === 'string' ? value.jobId : '';
        const job = this.store.jobs.find(
          (entry) =>
            entry.deviceId === device.id &&
            entry.status === JobStatus.CancelRequested &&
            (entry.id === requestedJobId || entry.awsJobId === requestedJobId)
        );
        if (job) {
          job.status = JobStatus.Canceled;
          job.progressPercent = 100;
          job.otaPhase = 'CANCELED';
          job.updatedAt = receivedAt;
          device.currentJobId = null;
          const history: JobHistoryRecord = {
            id: `${job.id}:device-canceled:${command.commandId}`,
            jobId: job.id,
            status: JobStatus.Canceled,
            message: 'STM32 potwierdził przerwanie aktywnego transferu.',
            createdAt: receivedAt
          };
          await this.persistJobResult(job);
          await this.persistJobHistory(history);
          this.store.jobHistory.push(history);
        }
      }
      if (command.type === 'credentials.rotate' && status === CommandStatus.Acked) {
        device.credentialState = CredentialState.RotationRequested;
        device.credentialStateUpdatedAt = receivedAt;
        device.candidateCertificateId = null;
        device.previousCertificateId = null;
        device.credentialRetirementStatus = CredentialRetirementStatus.None;
        device.credentialRetirementError = null;
        device.credentialRetirementUpdatedAt = receivedAt;
        device.credentialRetiredAt = null;
      }
    }

    device.lastSeenAt = receivedAt;
    device.connectionStatus = ConnectionStatus.Online;
    device.awsIotConnected = true;
    device.updatedAt = receivedAt;
    await this.persistDevice(device);
    this.publishRealtime('iot.command.result', {
      deviceId,
      commandId,
      status,
      commandUpdated: Boolean(command),
      receivedAt
    });

    return {
      accepted: true,
      type: 'cmd/result',
      deviceId,
      commandId,
      status,
      commandUpdated: Boolean(command)
    };
  }

  private async ingestReportedConfig(
    deviceId: string,
    payload: Record<string, unknown>,
    receivedAt: string
  ) {
    const reported = parseReportedConfigurationMessage(payload);
    const device = await this.getOrCreateDevice(deviceId, payload);
    const previousSync = { ...device.configurationSync };
    const matchesCurrentRequest = reported.requestVersion === device.configurationVersion;
    const matchesDesiredState = reported.configVersion === device.configurationVersion;
    const syncStatus =
      matchesCurrentRequest || (reported.status === 'APPLIED' && matchesDesiredState)
        ? reported.status === 'APPLIED'
          ? ConfigurationSyncStatus.Applied
          : ConfigurationSyncStatus.Rejected
        : ConfigurationSyncStatus.Pending;

    device.configuration.reported = reported.configuration;
    device.configurationSync = {
      status: syncStatus,
      requestVersion: reported.requestVersion,
      reportedVersion: reported.configVersion,
      message: reported.message,
      reportedAt: receivedAt
    };
    device.lastSeenAt = receivedAt;
    device.connectionStatus = ConnectionStatus.Online;
    device.awsIotConnected = true;
    device.updatedAt = receivedAt;

    await this.persistDevice(device);

    const isNewResult =
      matchesCurrentRequest &&
      (previousSync.requestVersion !== reported.requestVersion ||
        previousSync.reportedVersion !== reported.configVersion ||
        previousSync.status !== syncStatus);
    if (isNewResult) {
      const event: EventRecord = {
        id: randomUUID(),
        deviceId: device.id,
        severity:
          syncStatus === ConfigurationSyncStatus.Rejected
            ? EventSeverity.Warning
            : EventSeverity.Info,
        code:
          syncStatus === ConfigurationSyncStatus.Rejected ? 'CONFIG_REJECTED' : 'CONFIG_APPLIED',
        message: reported.message,
        status:
          syncStatus === ConfigurationSyncStatus.Rejected ? EventStatus.New : EventStatus.Resolved,
        createdAt: receivedAt
      };
      this.store.events.push(event);
      await this.persistEvent(event);
      this.trimByNewest(this.store.events, 2_000, 'createdAt');
    }

    this.publishRealtime('iot.config.reported', {
      deviceId,
      status: syncStatus,
      requestVersion: reported.requestVersion,
      reportedVersion: reported.configVersion,
      receivedAt
    });
    return {
      accepted: true,
      type: 'config/reported',
      deviceId,
      status: syncStatus,
      requestVersion: reported.requestVersion,
      reportedVersion: reported.configVersion
    };
  }

  private async ingestJobResult(
    deviceId: string,
    payload: Record<string, unknown>,
    receivedAt: string
  ) {
    const device = await this.getOrCreateDevice(deviceId, payload);
    const jobId = typeof payload.jobId === 'string' ? payload.jobId : device.currentJobId;
    const job = jobId
      ? this.store.jobs.find((entry) => entry.id === jobId || entry.awsJobId === jobId)
      : null;
    let history: JobHistoryRecord | null = null;

    if (job) {
      job.status = this.jobStatus(payload.status);
      job.progressPercent = this.numberValue(payload.progressPercent) ?? job.progressPercent;
      job.integrityStatus = this.integrityStatus(payload.integrityStatus);
      job.updatedAt = receivedAt;
      history = {
        id: randomUUID(),
        jobId: job.id,
        status: job.status,
        message: String(payload.message ?? 'Wynik joba odebrany z MQTT.'),
        createdAt: receivedAt
      };
      if (this.isTerminalJobStatus(job.status) && device.currentJobId === job.id) {
        device.currentJobId = null;
      }
      await this.persistJobResult(job);
      await this.persistJobHistory(history);
      this.store.jobHistory.push(history);
    }

    device.lastSeenAt = receivedAt;
    device.updatedAt = receivedAt;
    await this.persistDevice(device);
    this.publishRealtime('iot.job.result', { deviceId, jobId, receivedAt });
    return { accepted: true, type: 'jobs/result', deviceId, jobUpdated: Boolean(job) };
  }

  private async getOrCreateDevice(deviceId: string, payload: Record<string, unknown>) {
    await this.store.ready();
    const existing = this.store.devices.find((device) => device.deviceId === deviceId);
    if (existing) {
      /* Repair legacy synthetic Thing names without replacing custom names. */
      if (existing.awsThingName === `thing-${deviceId}`) {
        existing.awsThingName = deviceId;
      }
      return existing;
    }

    const now = new Date().toISOString();
    const defaultConfig: DeviceConfiguration = {
      telemetry: {
        frequencySeconds: 30,
        enabledMetrics: ['temperature', 'voltage', 'current', 'signal']
      },
      diagnostics: { logLevel: LogLevel.Info, maxMessageBytes: 512 },
      network: {
        mqttKeepAliveSeconds: 60,
        addressingMode: 'DHCP',
        dhcpFallbackEnabled: true,
        ipv4Address: '0.0.0.0',
        subnetMask: '0.0.0.0',
        gateway: '0.0.0.0',
        dnsPrimary: '0.0.0.0',
        dnsSecondary: '0.0.0.0'
      },
      firmware: { allowRollback: false }
    };
    const device: DeviceRecord = {
      id: randomUUID(),
      deviceId,
      serialNumber: `AUTO-${deviceId}`,
      name: `STM32H753 ${deviceId}`,
      status: DeviceLifecycleStatus.Active,
      connectionStatus: ConnectionStatus.Online,
      lastSeenAt: now,
      firmwareVersion:
        typeof payload.firmwareVersion === 'string' ? payload.firmwareVersion : '0.0.0',
      configurationVersion: 1,
      awsThingName: deviceId,
      awsIotConnected: true,
      hardwareUid: null,
      capabilities: null,
      debugMode: {
        enabled: false,
        expiresAt: null,
        logLevel: LogLevel.Info
      },
      currentJobId: null,
      provisioningStatus: ProvisioningStatus.NotStarted,
      credentialState: CredentialState.Empty,
      credentialStateUpdatedAt: null,
      activeCertificateId: null,
      candidateCertificateId: null,
      previousCertificateId: null,
      credentialRetirementStatus: CredentialRetirementStatus.None,
      credentialRetirementError: null,
      credentialRetirementUpdatedAt: null,
      credentialRetiredAt: null,
      decommissionedAt: null,
      decommissionReason: null,
      decommissionCloudOnly: false,
      recommissionedAt: null,
      recommissionChallengeHash: null,
      recommissionChallengeExpiresAt: null,
      recommissionChallengeCreatedByUserId: null,
      recommissionChallengeConsumedAt: null,
      configuration: {
        desired: defaultConfig,
        reported: defaultConfig
      },
      configurationSync: {
        status: ConfigurationSyncStatus.Pending,
        requestVersion: 1,
        reportedVersion: 0,
        message: 'Oczekiwanie na konfigurację raportowaną przez urządzenie.',
        reportedAt: null
      },
      createdAt: now,
      updatedAt: now
    };

    this.store.devices.push(device);
    await this.persistDevice(device);
    return device;
  }

  private timestampToIso(value: unknown) {
    const timestamp = this.numberValue(value);
    if (timestamp === null) {
      return null;
    }

    const millis = timestamp < 10_000_000_000 ? timestamp * 1000 : timestamp;
    const date = new Date(millis);
    return Number.isNaN(date.getTime()) ? null : date.toISOString();
  }

  private numberValue(value: unknown) {
    if (typeof value === 'number') {
      return Number.isFinite(value) ? value : null;
    }

    if (typeof value !== 'string') {
      return null;
    }

    const normalized = value.trim().replace(',', '.');
    const match = normalized.match(/-?\d+(?:\.\d+)?/);
    if (!match) {
      return null;
    }

    const parsed = Number(match[0]);
    return Number.isFinite(parsed) ? parsed : null;
  }

  private firstNumberValue(payload: Record<string, unknown>, keys: readonly string[]) {
    for (const key of keys) {
      const value = this.numberValue(payload[key]);
      if (value !== null) {
        return value;
      }
    }

    return null;
  }

  private telemetryPayload(payload: Record<string, unknown>) {
    const nestedTelemetry =
      payload.telemetry &&
      typeof payload.telemetry === 'object' &&
      !Array.isArray(payload.telemetry)
        ? (payload.telemetry as Record<string, unknown>)
        : {};
    const nestedMetrics =
      payload.metrics && typeof payload.metrics === 'object' && !Array.isArray(payload.metrics)
        ? (payload.metrics as Record<string, unknown>)
        : {};

    return {
      ...payload,
      ...nestedTelemetry,
      ...nestedMetrics
    };
  }

  private jobStatus(value: unknown) {
    const status = String(value ?? '').toLowerCase();
    if (status === 'downloading') return JobStatus.Downloading;
    if (status === 'installing') return JobStatus.Installing;
    if (status === 'trial') return JobStatus.Trial;
    if (status === 'in_progress' || status === 'inprogress') return JobStatus.InProgress;
    if (status === 'succeeded' || status === 'success') return JobStatus.Succeeded;
    if (status === 'failed' || status === 'error') return JobStatus.Failed;
    if (status === 'retrying') return JobStatus.Retrying;
    if (status === 'rolled_back' || status === 'rollback') return JobStatus.RolledBack;
    if (status === 'rejected') return JobStatus.Rejected;
    if (status === 'canceled') return JobStatus.Canceled;
    if (status === 'timed_out') return JobStatus.TimedOut;
    return JobStatus.Queued;
  }

  private integrityStatus(value: unknown) {
    const status = String(value ?? '').toLowerCase();
    if (status === 'valid') return FirmwareIntegrityStatus.Valid;
    if (status === 'invalid') return FirmwareIntegrityStatus.Invalid;
    return FirmwareIntegrityStatus.Pending;
  }

  private trimByNewest<T extends object>(entries: T[], limit: number, dateField: keyof T) {
    if (entries.length <= limit) {
      return;
    }

    entries.sort((left, right) => String(right[dateField]).localeCompare(String(left[dateField])));
    entries.splice(limit);
  }

  private capabilitiesForPersistence(capabilities: DeviceCapabilities) {
    return {
      schemaVersion: capabilities.schemaVersion,
      registryVersion: capabilities.registryVersion,
      maxSlots: capabilities.maxSlots,
      registeredMask: capabilities.registeredMask,
      metrics: capabilities.metrics,
      unsupportedDevices: capabilities.unsupportedDevices
    };
  }

  private async persistDevice(device: DeviceRecord) {
    if (!this.prisma?.shouldUsePrisma()) {
      return;
    }

    const persisted = await this.prisma.device.upsert({
      where: { deviceId: device.deviceId },
      create: {
        id: device.id,
        deviceId: device.deviceId,
        serialNumber: device.serialNumber,
        name: device.name,
        status: device.status,
        connectionStatus: device.connectionStatus,
        lastSeenAt: this.dateOrNull(device.lastSeenAt),
        firmwareVersion: device.firmwareVersion,
        configurationVersion: device.configurationVersion,
        configurationDesired: JSON.parse(JSON.stringify(device.configuration.desired)),
        configurationReported: JSON.parse(JSON.stringify(device.configuration.reported)),
        configurationRequestVersion: device.configurationSync.requestVersion,
        configurationReportedVersion: device.configurationSync.reportedVersion,
        configurationSyncStatus: device.configurationSync.status,
        configurationSyncMessage: device.configurationSync.message,
        configurationReportedAt: this.dateOrNull(device.configurationSync.reportedAt),
        awsThingName: device.awsThingName,
        awsIotConnected: device.awsIotConnected,
        hardwareUid: device.hardwareUid,
        sensorCapabilities: device.capabilities
          ? JSON.parse(JSON.stringify(this.capabilitiesForPersistence(device.capabilities)))
          : undefined,
        capabilitiesUpdatedAt: this.dateOrNull(device.capabilities?.updatedAt ?? null),
        debugEnabled: device.debugMode.enabled,
        debugExpiresAt: this.dateOrNull(device.debugMode.expiresAt),
        debugLogLevel: device.debugMode.logLevel,
        provisioningStatus: device.provisioningStatus,
        credentialState: device.credentialState,
        credentialStateUpdatedAt: this.dateOrNull(device.credentialStateUpdatedAt),
        activeCertificateId: device.activeCertificateId,
        candidateCertificateId: device.candidateCertificateId,
        previousCertificateId: device.previousCertificateId,
        credentialRetirementStatus: device.credentialRetirementStatus,
        credentialRetirementError: device.credentialRetirementError,
        credentialRetirementUpdatedAt: this.dateOrNull(device.credentialRetirementUpdatedAt),
        credentialRetiredAt: this.dateOrNull(device.credentialRetiredAt),
        currentJobId: device.currentJobId,
        createdAt: new Date(device.createdAt),
        updatedAt: new Date(device.updatedAt)
      },
      update: {
        name: device.name,
        status: device.status,
        connectionStatus: device.connectionStatus,
        lastSeenAt: this.dateOrNull(device.lastSeenAt),
        firmwareVersion: device.firmwareVersion,
        configurationVersion: device.configurationVersion,
        configurationDesired: JSON.parse(JSON.stringify(device.configuration.desired)),
        configurationReported: JSON.parse(JSON.stringify(device.configuration.reported)),
        configurationRequestVersion: device.configurationSync.requestVersion,
        configurationReportedVersion: device.configurationSync.reportedVersion,
        configurationSyncStatus: device.configurationSync.status,
        configurationSyncMessage: device.configurationSync.message,
        configurationReportedAt: this.dateOrNull(device.configurationSync.reportedAt),
        awsThingName: device.awsThingName,
        awsIotConnected: device.awsIotConnected,
        hardwareUid: device.hardwareUid,
        sensorCapabilities: device.capabilities
          ? JSON.parse(JSON.stringify(this.capabilitiesForPersistence(device.capabilities)))
          : undefined,
        capabilitiesUpdatedAt: this.dateOrNull(device.capabilities?.updatedAt ?? null),
        debugEnabled: device.debugMode.enabled,
        debugExpiresAt: this.dateOrNull(device.debugMode.expiresAt),
        debugLogLevel: device.debugMode.logLevel,
        provisioningStatus: device.provisioningStatus,
        credentialState: device.credentialState,
        credentialStateUpdatedAt: this.dateOrNull(device.credentialStateUpdatedAt),
        activeCertificateId: device.activeCertificateId,
        candidateCertificateId: device.candidateCertificateId,
        previousCertificateId: device.previousCertificateId,
        credentialRetirementStatus: device.credentialRetirementStatus,
        credentialRetirementError: device.credentialRetirementError,
        credentialRetirementUpdatedAt: this.dateOrNull(device.credentialRetirementUpdatedAt),
        credentialRetiredAt: this.dateOrNull(device.credentialRetiredAt),
        currentJobId: device.currentJobId,
        updatedAt: new Date(device.updatedAt)
      }
    });

    /* Reuse the persisted ID when the device already exists. */
    if (persisted?.id && persisted.id !== device.id) {
      const previousId = device.id;
      this.rebindDeviceReferences(previousId, persisted.id);
      device.id = persisted.id;
      device.serialNumber = persisted.serialNumber;
      device.createdAt = persisted.createdAt.toISOString();
    }
  }

  private rebindDeviceReferences(previousId: string, persistedId: string) {
    const collections: Array<Array<{ deviceId: string }>> = [
      this.store.assignments,
      this.store.telemetry,
      this.store.events,
      this.store.diagnosticLogs,
      this.store.commands,
      this.store.configurationHistory,
      this.store.provisioningTokens,
      this.store.jobs
    ];

    for (const collection of collections) {
      for (const record of collection) {
        if (record.deviceId === previousId) {
          record.deviceId = persistedId;
        }
      }
    }
  }

  private async persistTelemetry(records: TelemetryRecord[]) {
    if (!this.prisma?.shouldUsePrisma() || records.length === 0) {
      return;
    }

    await this.prisma.telemetry.createMany({
      data: records.map((record) => ({
        id: record.id,
        deviceId: record.deviceId,
        metric: record.metric,
        value: record.value,
        unit: record.unit,
        recordedAt: new Date(record.recordedAt)
      })),
      skipDuplicates: true
    });
  }

  private async persistEvent(event: EventRecord) {
    if (!this.prisma?.shouldUsePrisma()) {
      return;
    }

    await this.prisma.event.upsert({
      where: { id: event.id },
      create: {
        id: event.id,
        deviceId: event.deviceId,
        severity: event.severity,
        code: event.code,
        message: event.message,
        status: event.status,
        acknowledgedByUserId: event.acknowledgedByUserId,
        acknowledgedAt: this.dateOrNull(event.acknowledgedAt),
        createdAt: new Date(event.createdAt)
      },
      update: {
        severity: event.severity,
        code: event.code,
        message: event.message,
        status: event.status,
        acknowledgedByUserId: event.acknowledgedByUserId,
        acknowledgedAt: this.dateOrNull(event.acknowledgedAt)
      }
    });
  }

  private async persistCommandResult(command: CommandRecord) {
    if (!this.prisma?.shouldUsePrisma()) {
      return;
    }

    const prisma = this.prisma as PrismaService & {
      command: {
        updateMany: (args: unknown) => Promise<unknown>;
      };
    };
    await prisma.command.updateMany({
      where: { commandId: command.commandId, deviceId: command.deviceId },
      data: {
        status: command.status,
        resultMessage: command.resultMessage,
        executedAt: command.executedAt ? new Date(command.executedAt) : null
      }
    });
  }

  private async settleProvisioningToken(
    commandId: string,
    status: CommandStatus,
    receivedAt: string
  ) {
    const token = this.store.provisioningTokens.find(
      (entry) => entry.activationCommandId === commandId
    );
    if (!token || token.consumedAt) {
      return;
    }

    if (token.revokedAt) {
      token.activationCommandId = null;
      token.activationStartedAt = null;
      token.claimedByUserId = null;
      await this.persistProvisioningToken(token);
      return;
    }

    if (status === CommandStatus.Acked) {
      await this.claimDeviceOwnership(token, receivedAt);
      token.consumedAt = receivedAt;
      token.nextAttemptAt = null;
    } else {
      token.activationCommandId = null;
      token.activationStartedAt = null;
      token.claimedByUserId = null;
      token.nextAttemptAt = new Date(
        Date.parse(receivedAt) + Math.min(2 ** Math.min(token.attempts, 6), 60) * 1000
      ).toISOString();
    }
    await this.persistProvisioningToken(token);
  }

  private async reconcileProvisioningToken(device: DeviceRecord, receivedAt: string) {
    if (
      device.provisioningStatus !== ProvisioningStatus.Provisioned &&
      device.provisioningStatus !== ProvisioningStatus.Failed
    ) {
      return;
    }

    const pendingTokens = this.store.provisioningTokens.filter(
      (token) =>
        token.deviceId === device.id &&
        token.activationCommandId &&
        !token.consumedAt &&
        !token.revokedAt
    );
    for (const token of pendingTokens) {
      if (device.provisioningStatus === ProvisioningStatus.Provisioned) {
        await this.claimDeviceOwnership(token, receivedAt);
        token.consumedAt = receivedAt;
        token.nextAttemptAt = null;
      } else {
        token.activationCommandId = null;
        token.activationStartedAt = null;
        token.claimedByUserId = null;
        token.nextAttemptAt = new Date(
          Date.parse(receivedAt) + Math.min(2 ** Math.min(token.attempts, 6), 60) * 1000
        ).toISOString();
      }
      await this.persistProvisioningToken(token);
    }
  }

  private async claimDeviceOwnership(token: ProvisioningTokenRecord, claimedAt: string) {
    const claimantId = token.claimedByUserId;
    if (!claimantId) {
      return;
    }

    const assignments = this.store.assignments.filter(
      (assignment) => assignment.deviceId === token.deviceId
    );
    const claimantAssignment = assignments.find((assignment) => assignment.userId === claimantId);
    if (assignments.length > 0 && !claimantAssignment) {
      throw new BadRequestException(
        'Nie można zakończyć przejęcia: urządzenie zostało przypisane do innego konta.'
      );
    }

    if (claimantAssignment) {
      claimantAssignment.role = DeviceAccessRole.Owner;
    } else {
      this.store.assignments.push({
        userId: claimantId,
        deviceId: token.deviceId,
        role: DeviceAccessRole.Owner,
        createdAt: claimedAt
      });
    }

    if (this.prisma?.shouldUsePrisma()) {
      await this.prisma.deviceAssignment.upsert({
        where: { userId_deviceId: { userId: claimantId, deviceId: token.deviceId } },
        create: {
          userId: claimantId,
          deviceId: token.deviceId,
          role: DeviceAccessRole.Owner,
          createdAt: new Date(claimedAt)
        },
        update: { role: DeviceAccessRole.Owner }
      });
    }

    const claimant = this.store.users.find((user) => user.id === claimantId);
    const event: EventRecord = {
      id: randomUUID(),
      deviceId: token.deviceId,
      severity: EventSeverity.Info,
      code: 'DEVICE_OWNERSHIP_CLAIMED',
      message: `Urządzenie przypisano do właściciela ${claimant?.email ?? claimantId} po potwierdzeniu STM32.`,
      status: EventStatus.Resolved,
      createdAt: claimedAt
    };
    this.store.events.push(event);
    await this.persistEvent(event);
  }

  private async settleProvisioningRevocation(
    commandId: string,
    status: CommandStatus,
    receivedAt: string
  ) {
    const token = this.store.provisioningTokens.find(
      (entry) => entry.revocationCommandId === commandId
    );
    if (!token) return;
    if (status === CommandStatus.Acked) {
      token.revocationCompletedAt = receivedAt;
      token.activationCommandId = null;
      token.activationStartedAt = null;
    }
    await this.persistProvisioningToken(token);
  }

  private async persistProvisioningToken(token: ProvisioningTokenRecord) {
    if (!this.prisma?.shouldUsePrisma()) {
      return;
    }

    await this.prisma.provisioningToken.upsert({
      where: { id: token.id },
      create: {
        id: token.id,
        deviceId: token.deviceId,
        tokenHash: token.tokenHash,
        tokenHint: token.tokenHint,
        expiresAt: new Date(token.expiresAt),
        maxAttempts: token.maxAttempts,
        attempts: token.attempts,
        lastAttemptAt: token.lastAttemptAt ? new Date(token.lastAttemptAt) : null,
        nextAttemptAt: token.nextAttemptAt ? new Date(token.nextAttemptAt) : null,
        activationCommandId: token.activationCommandId,
        activationStartedAt: token.activationStartedAt ? new Date(token.activationStartedAt) : null,
        activationHardwareUid: token.activationHardwareUid,
        claimedByUserId: token.claimedByUserId ?? null,
        consumedAt: token.consumedAt ? new Date(token.consumedAt) : null,
        revokedAt: token.revokedAt ? new Date(token.revokedAt) : null,
        revokedByUserId: token.revokedByUserId,
        revocationCommandId: token.revocationCommandId,
        revocationStartedAt: token.revocationStartedAt ? new Date(token.revocationStartedAt) : null,
        revocationCompletedAt: token.revocationCompletedAt
          ? new Date(token.revocationCompletedAt)
          : null,
        createdByUserId: token.createdByUserId,
        createdAt: new Date(token.createdAt)
      },
      update: {
        attempts: token.attempts,
        lastAttemptAt: token.lastAttemptAt ? new Date(token.lastAttemptAt) : null,
        nextAttemptAt: token.nextAttemptAt ? new Date(token.nextAttemptAt) : null,
        activationCommandId: token.activationCommandId,
        activationStartedAt: token.activationStartedAt ? new Date(token.activationStartedAt) : null,
        activationHardwareUid: token.activationHardwareUid,
        claimedByUserId: token.claimedByUserId ?? null,
        consumedAt: token.consumedAt ? new Date(token.consumedAt) : null,
        revokedAt: token.revokedAt ? new Date(token.revokedAt) : null,
        revokedByUserId: token.revokedByUserId,
        revocationCommandId: token.revocationCommandId,
        revocationStartedAt: token.revocationStartedAt ? new Date(token.revocationStartedAt) : null,
        revocationCompletedAt: token.revocationCompletedAt
          ? new Date(token.revocationCompletedAt)
          : null
      }
    });
  }

  private async persistJobResult(job: JobRecord) {
    if (!this.prisma?.shouldUsePrisma()) {
      return;
    }

    await this.prisma.job.update({
      where: { id: job.id },
      data: {
        status: job.status,
        progressPercent: job.progressPercent,
        integrityStatus: job.integrityStatus,
        updatedAt: new Date(job.updatedAt)
      }
    });
  }

  private async persistJobHistory(history: JobHistoryRecord) {
    if (!this.prisma?.shouldUsePrisma()) {
      return;
    }

    await this.prisma.jobHistory.upsert({
      where: { id: history.id },
      create: {
        id: history.id,
        jobId: history.jobId,
        status: history.status,
        message: history.message,
        createdAt: new Date(history.createdAt)
      },
      update: {
        status: history.status,
        message: history.message
      }
    });
  }

  private isTerminalJobStatus(status: JobStatus) {
    return [
      JobStatus.Succeeded,
      JobStatus.Failed,
      JobStatus.RolledBack,
      JobStatus.Rejected,
      JobStatus.Canceled,
      JobStatus.TimedOut
    ].includes(status);
  }

  private async persistDiagnosticLog(log: DiagnosticLogRecord) {
    if (!this.prisma?.shouldUsePrisma()) {
      return;
    }

    await this.prisma.diagnosticLog.upsert({
      where: { id: log.id },
      create: {
        id: log.id,
        deviceId: log.deviceId,
        level: log.level,
        message: log.message,
        createdAt: new Date(log.createdAt)
      },
      update: {
        level: log.level,
        message: log.message
      }
    });
  }

  private dateOrNull(value: string | undefined | null) {
    return value ? new Date(value) : null;
  }

  private publishRealtime(channel: string, payload: unknown) {
    this.realtime.publish(channel, payload);
  }
}
