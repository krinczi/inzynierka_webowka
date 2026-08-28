import { ConflictException, Injectable, ServiceUnavailableException } from '@nestjs/common';
import {
  CancelJobExecutionCommand,
  CreateJobCommand,
  DescribeCertificateCommand,
  DescribeJobExecutionCommand,
  DescribeThingCommand,
  DetachPolicyCommand,
  DetachThingPrincipalCommand,
  IoTClient,
  ListPrincipalPoliciesCommand,
  ListThingPrincipalsCommand,
  UpdateCertificateCommand
} from '@aws-sdk/client-iot';
import { DynamoDBClient, UpdateItemCommand } from '@aws-sdk/client-dynamodb';
import { GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { SQSClient } from '@aws-sdk/client-sqs';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { connect, type IClientOptions, type MqttClient } from 'mqtt';

@Injectable()
export class AwsIotService {
  readonly region = process.env.AWS_IOT_REGION ?? process.env.AWS_REGION ?? 'eu-central-1';
  readonly iotEndpoint = process.env.AWS_IOT_ENDPOINT ?? '';
  readonly topicPrefix = process.env.AWS_IOT_TOPIC_PREFIX ?? 'iot/v1/dev/devices';
  readonly configurationShadowName = process.env.AWS_IOT_CONFIG_SHADOW_NAME ?? 'config';
  readonly mqttClientId =
    process.env.AWS_IOT_API_CLIENT_ID ?? `${process.env.AWS_IOT_CLIENT_ID ?? 'iot-manager'}-api`;
  readonly firmwareBucket = process.env.AWS_S3_FIRMWARE_BUCKET ?? '';
  readonly telemetryQueueUrl = process.env.AWS_SQS_TELEMETRY_QUEUE_URL ?? '';
  readonly allowedDevicesTable = process.env.AWS_IOT_ALLOWED_DEVICES_TABLE ?? '';

  readonly iot = new IoTClient({ region: this.region });
  readonly dynamodb = new DynamoDBClient({ region: this.region });
  readonly s3 = new S3Client({ region: this.region });
  readonly sqs = new SQSClient({ region: this.region });
  private mqttClient: MqttClient | null = null;
  private mqttConnection: Promise<MqttClient> | null = null;
  private mqttState: 'IDLE' | 'CONNECTING' | 'CONNECTED' | 'DEGRADED' = 'IDLE';
  private lastMqttConnectedAt: string | null = null;
  private lastMqttErrorAt: string | null = null;
  private readonly mqttConnectTimeoutMs = this.positiveTimeout(
    process.env.AWS_IOT_CONNECT_TIMEOUT_MS,
    10_000
  );
  private readonly mqttPublishTimeoutMs = this.positiveTimeout(
    process.env.AWS_IOT_PUBLISH_TIMEOUT_MS,
    10_000
  );

  isConfigured() {
    return {
      region: this.region,
      iotEndpointConfigured: Boolean(this.iotEndpoint),
      topicPrefix: this.topicPrefix,
      configurationShadowName: this.configurationShadowName,
      mqttCertConfigured: Boolean(
        this.mqttCredentialPath('CERT') && this.mqttCredentialPath('KEY')
      ),
      firmwareBucketConfigured: Boolean(this.firmwareBucket),
      firmwareDistributionConfigured: this.isFirmwareDistributionConfigured(),
      telemetryQueueConfigured: Boolean(this.telemetryQueueUrl),
      provisioningAllowlistConfigured: Boolean(this.allowedDevicesTable),
      connectionState: this.mqttConnectionState(),
      lastConnectedAt: this.lastMqttConnectedAt,
      lastErrorAt: this.lastMqttErrorAt
    };
  }

  async reconnectMqtt() {
    if (!this.iotEndpoint || !this.mqttCredentialPath('CERT') || !this.mqttCredentialPath('KEY')) {
      return this.isConfigured();
    }
    try {
      await this.getMqttClient();
      return this.isConfigured();
    } catch {
      throw new ServiceUnavailableException(
        'Nie udało się odtworzyć połączenia z AWS IoT. Aplikacja ponowi próbę przy następnej operacji.'
      );
    }
  }

  isFirmwareDistributionConfigured() {
    return Boolean(this.firmwareBucket);
  }

  async uploadFirmwareArtifact(input: { key: string; body: Buffer; checksumSha256: string }) {
    if (!this.firmwareBucket) {
      return {
        uploaded: false,
        key: input.key
      };
    }

    try {
      await this.s3.send(
        new PutObjectCommand({
          Bucket: this.firmwareBucket,
          Key: input.key,
          Body: input.body,
          ContentType: 'application/octet-stream',
          ChecksumSHA256: Buffer.from(input.checksumSha256, 'hex').toString('base64'),
          Metadata: {
            packageFormat: 'OTA3'
          }
        })
      );
      return {
        uploaded: true,
        key: input.key
      };
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      console.error('AWS S3 firmware upload failed', { key: input.key, reason });
      throw new ServiceUnavailableException(
        'Magazyn firmware S3 jest chwilowo niedostępny. Pakiet nie został zapisany.'
      );
    }
  }

  async createFirmwareIotJob(input: {
    thingName: string;
    awsJobId: string;
    s3Key: string;
    imageVersion: number;
    packageSize: number;
    packageSha256: string;
    rollback?: { authorized: true; fromVersion: number };
  }) {
    if (!this.firmwareBucket) {
      throw new ServiceUnavailableException(
        'AWS_S3_FIRMWARE_BUCKET nie jest skonfigurowany. Pakiet nie może zostać wdrożony.'
      );
    }

    try {
      const thing = await this.iot.send(
        new DescribeThingCommand({
          thingName: input.thingName
        })
      );
      if (!thing.thingArn) {
        throw new Error(`AWS IoT Thing ${input.thingName} nie ma ARN.`);
      }

      const artifactUrl = await getSignedUrl(
        this.s3,
        new GetObjectCommand({
          Bucket: this.firmwareBucket,
          Key: input.s3Key
        }),
        {
          expiresIn: 3600
        }
      );
      const document = {
        schemaVersion: 1,
        operation: 'stage-file',
        mode: 'download',
        artifact: {
          artifactType: 'firmware',
          version: input.imageVersion,
          url: artifactUrl,
          size: input.packageSize,
          sha256: input.packageSha256,
          ...(input.rollback
            ? {
                rollbackAuthorized: 1,
                rollbackFromVersion: input.rollback.fromVersion
              }
            : {})
        }
      };

      const response = await this.iot.send(
        new CreateJobCommand({
          jobId: input.awsJobId,
          targets: [thing.thingArn],
          targetSelection: 'SNAPSHOT',
          description: `Signed STM32H753 firmware v${input.imageVersion}`,
          document: JSON.stringify(document),
          timeoutConfig: {
            inProgressTimeoutInMinutes: 10
          }
        })
      );

      return {
        sentToAws: true,
        awsJobId: response.jobId ?? input.awsJobId,
        jobArn: response.jobArn
      };
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      console.error('AWS IoT firmware job creation failed', {
        awsJobId: input.awsJobId,
        thingName: input.thingName,
        reason
      });
      throw new ServiceUnavailableException(
        'Nie udało się utworzyć AWS IoT Job. Pakiet pozostaje bezpiecznie zapisany w S3.'
      );
    }
  }

  async describeFirmwareJob(awsJobId: string, thingName: string) {
    try {
      const response = await this.iot.send(
        new DescribeJobExecutionCommand({
          jobId: awsJobId,
          thingName
        })
      );
      return response.execution ?? null;
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      console.error('AWS IoT job status refresh failed', { awsJobId, thingName, reason });
      throw new ServiceUnavailableException('Nie udało się pobrać bieżącego statusu AWS IoT Job.');
    }
  }

  async cancelFirmwareJob(awsJobId: string, thingName: string) {
    try {
      await this.iot.send(
        new CancelJobExecutionCommand({
          jobId: awsJobId,
          thingName,
          force: true,
          statusDetails: { reason: 'Canceled by IoT Manager operator' }
        })
      );
      return { canceled: true };
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      console.error('AWS IoT job cancellation failed', { awsJobId, thingName, reason });
      throw new ServiceUnavailableException('Nie udało się anulować wykonania AWS IoT Job.');
    }
  }

  async retireDeviceCertificate(input: {
    thingName: string;
    activeCertificateId: string;
    retiringCertificateId: string;
  }) {
    if (input.activeCertificateId === input.retiringCertificateId) {
      throw new ConflictException('Aktywny certyfikat nie może zostać wycofany.');
    }

    try {
      const [activeDescription, retiringDescription, attachedPrincipals] = await Promise.all([
        this.iot.send(new DescribeCertificateCommand({ certificateId: input.activeCertificateId })),
        this.iot.send(
          new DescribeCertificateCommand({ certificateId: input.retiringCertificateId })
        ),
        this.listAllThingPrincipals(input.thingName)
      ]);
      const activeCertificate = activeDescription.certificateDescription;
      const retiringCertificate = retiringDescription.certificateDescription;
      const activeArn = activeCertificate?.certificateArn;
      const retiringArn = retiringCertificate?.certificateArn;

      if (
        !activeArn ||
        activeCertificate?.status !== 'ACTIVE' ||
        !attachedPrincipals.includes(activeArn)
      ) {
        throw new ConflictException(
          'AWS nie potwierdził aktywnego certyfikatu urządzenia; wycofanie zostało przerwane.'
        );
      }
      if (!retiringArn) {
        throw new ConflictException('AWS nie zwrócił ARN wycofywanego certyfikatu.');
      }

      if (!['INACTIVE', 'REVOKED'].includes(retiringCertificate?.status ?? '')) {
        await this.iot.send(
          new UpdateCertificateCommand({
            certificateId: input.retiringCertificateId,
            newStatus: 'INACTIVE'
          })
        );
      }

      const attachedPolicies = await this.listAllPrincipalPolicies(retiringArn);
      for (const policy of attachedPolicies) {
        if (policy.policyName) {
          await this.iot.send(
            new DetachPolicyCommand({ policyName: policy.policyName, target: retiringArn })
          );
        }
      }

      if (attachedPrincipals.includes(retiringArn)) {
        await this.iot.send(
          new DetachThingPrincipalCommand({
            thingName: input.thingName,
            principal: retiringArn
          })
        );
      }

      return {
        retired: true,
        status: 'INACTIVE' as const,
        detachedPolicies: attachedPolicies.filter((entry) => entry.policyName).length,
        detachedFromThing: attachedPrincipals.includes(retiringArn)
      };
    } catch (error) {
      if (error instanceof ConflictException) {
        throw error;
      }
      const reason = error instanceof Error ? error.message : String(error);
      console.error('AWS IoT certificate retirement failed', {
        thingName: input.thingName,
        reason
      });
      throw new ServiceUnavailableException(
        'AWS IoT nie zakończył wycofania poprzedniego certyfikatu. Operację można bezpiecznie ponowić.'
      );
    }
  }

  async deactivateDeviceCertificate(input: { thingName: string; certificateId: string }) {
    try {
      const [description, attachedPrincipals] = await Promise.all([
        this.iot.send(new DescribeCertificateCommand({ certificateId: input.certificateId })),
        this.listAllThingPrincipals(input.thingName)
      ]);
      const certificate = description.certificateDescription;
      const certificateArn = certificate?.certificateArn;
      if (!certificateArn) {
        throw new ConflictException('AWS nie zwrócił ARN certyfikatu urządzenia.');
      }

      const alreadyDisabled = ['INACTIVE', 'REVOKED'].includes(certificate.status ?? '');
      if (!alreadyDisabled && !attachedPrincipals.includes(certificateArn)) {
        throw new ConflictException(
          'Aktywny certyfikat nie jest przypięty do wskazanego Thing; operację przerwano.'
        );
      }

      if (!alreadyDisabled) {
        await this.iot.send(
          new UpdateCertificateCommand({
            certificateId: input.certificateId,
            newStatus: 'INACTIVE'
          })
        );
      }

      const attachedPolicies = await this.listAllPrincipalPolicies(certificateArn);
      for (const policy of attachedPolicies) {
        if (policy.policyName) {
          await this.iot.send(
            new DetachPolicyCommand({ policyName: policy.policyName, target: certificateArn })
          );
        }
      }

      if (attachedPrincipals.includes(certificateArn)) {
        await this.iot.send(
          new DetachThingPrincipalCommand({
            thingName: input.thingName,
            principal: certificateArn
          })
        );
      }

      return {
        deactivated: true,
        certificateStatus:
          certificate.status === 'REVOKED' ? ('REVOKED' as const) : ('INACTIVE' as const),
        detachedPolicies: attachedPolicies.filter((entry) => entry.policyName).length,
        detachedFromThing: attachedPrincipals.includes(certificateArn)
      };
    } catch (error) {
      if (error instanceof ConflictException) {
        throw error;
      }
      const reason = error instanceof Error ? error.message : String(error);
      console.error('AWS IoT device certificate deactivation failed', {
        thingName: input.thingName,
        reason
      });
      throw new ServiceUnavailableException(
        'AWS IoT nie zakończył dezaktywacji certyfikatu urządzenia. Operację można bezpiecznie ponowić.'
      );
    }
  }

  async disableProvisioningIdentity(input: { hardwareUid: string; thingName: string }) {
    if (!this.allowedDevicesTable) {
      throw new ServiceUnavailableException(
        'AWS_IOT_ALLOWED_DEVICES_TABLE nie jest skonfigurowany. Bezpieczne wycofanie urządzenia zostało przerwane.'
      );
    }

    const decommissionedAt = new Date().toISOString();
    try {
      await this.dynamodb.send(
        new UpdateItemCommand({
          TableName: this.allowedDevicesTable,
          Key: {
            hardwareUid: { S: input.hardwareUid }
          },
          ConditionExpression: 'attribute_exists(hardwareUid) AND thingName = :thingName',
          UpdateExpression: 'SET #enabled = :disabled, decommissionedAt = :decommissionedAt',
          ExpressionAttributeNames: {
            '#enabled': 'enabled'
          },
          ExpressionAttributeValues: {
            ':disabled': { BOOL: false },
            ':thingName': { S: input.thingName },
            ':decommissionedAt': { S: decommissionedAt }
          }
        })
      );

      return {
        disabled: true,
        decommissionedAt
      };
    } catch (error) {
      if (error instanceof Error && error.name === 'ConditionalCheckFailedException') {
        throw new ConflictException(
          'UID nie istnieje w allowliście albo jest przypisany do innego Thing. Wycofanie zostało przerwane.'
        );
      }
      const reason = error instanceof Error ? error.message : String(error);
      console.error('AWS IoT provisioning identity disable failed', {
        thingName: input.thingName,
        reason
      });
      throw new ServiceUnavailableException(
        'Nie udało się wyłączyć UID w allowliście provisioningowej. Operację można bezpiecznie ponowić.'
      );
    }
  }

  async enableProvisioningIdentity(input: { hardwareUid: string; thingName: string }) {
    if (!this.allowedDevicesTable) {
      throw new ServiceUnavailableException(
        'AWS_IOT_ALLOWED_DEVICES_TABLE nie jest skonfigurowany. Ponowne dopuszczenie urządzenia zostało przerwane.'
      );
    }

    try {
      await this.dynamodb.send(
        new UpdateItemCommand({
          TableName: this.allowedDevicesTable,
          Key: { hardwareUid: { S: input.hardwareUid } },
          ConditionExpression: 'attribute_exists(hardwareUid) AND thingName = :thingName',
          UpdateExpression: 'SET #enabled = :enabled REMOVE decommissionedAt',
          ExpressionAttributeNames: { '#enabled': 'enabled' },
          ExpressionAttributeValues: {
            ':enabled': { BOOL: true },
            ':thingName': { S: input.thingName }
          }
        })
      );
      return { enabled: true };
    } catch (error) {
      if (error instanceof Error && error.name === 'ConditionalCheckFailedException') {
        throw new ConflictException(
          'UID nie istnieje w allowliście albo jest przypisany do innego Thing.'
        );
      }
      const reason = error instanceof Error ? error.message : String(error);
      console.error('AWS IoT provisioning identity enable failed', {
        thingName: input.thingName,
        reason
      });
      throw new ServiceUnavailableException(
        'Nie udało się ponownie włączyć UID w allowliście provisioningowej.'
      );
    }
  }

  private async listAllThingPrincipals(thingName: string) {
    const principals: string[] = [];
    let nextToken: string | undefined;
    do {
      const page = await this.iot.send(
        new ListThingPrincipalsCommand({ thingName, nextToken, maxResults: 100 })
      );
      principals.push(...(page.principals ?? []));
      nextToken = page.nextToken;
    } while (nextToken);
    return principals;
  }

  private async listAllPrincipalPolicies(principal: string) {
    const policies: Array<{ policyName?: string }> = [];
    let marker: string | undefined;
    do {
      const page = await this.iot.send(
        new ListPrincipalPoliciesCommand({ principal, marker, pageSize: 100 })
      );
      policies.push(...(page.policies ?? []));
      marker = page.nextMarker;
    } while (marker);
    return policies;
  }

  async updateDeviceShadow(deviceId: string, desiredState: unknown) {
    const topic = this.shadowTopicFor(deviceId, 'update');
    const payload = {
      state: {
        desired: desiredState
      },
      clientToken: `cfg-${randomUUID()}`
    };

    return this.publishTopic(topic, payload);
  }

  async createIotJob(deviceId: string, document: unknown) {
    return this.publishDeviceMessage(deviceId, 'jobs', document);
  }

  async publishCommand(deviceId: string, command: unknown) {
    return this.publishDeviceMessage(deviceId, 'cmd', command);
  }

  async publishDeviceMessage(deviceId: string, channel: string, payload: unknown, retain = false) {
    const topic = this.topicFor(deviceId, channel);
    return this.publishTopic(topic, payload, retain);
  }

  private async publishTopic(topic: string, payload: unknown, retain = false) {
    if (!this.iotEndpoint) {
      return {
        sentToAws: false,
        topic,
        payload
      };
    }

    try {
      const client = await this.getMqttClient();
      await this.publishMqtt(client, topic, payload, retain);
      console.log('AWS IoT MQTT message published', { topic });
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      console.error('AWS IoT MQTT publish failed', { topic, reason });
      throw new ServiceUnavailableException(
        'AWS IoT MQTT jest chwilowo niedostępny. Broker nie potwierdził wiadomości. Operacja nie została zastosowana i można ją bezpiecznie ponowić.'
      );
    }

    return {
      sentToAws: true,
      topic,
      payload
    };
  }

  topicFor(deviceId: string, channel: string) {
    return `${this.topicPrefix}/${deviceId}/${channel}`;
  }

  shadowTopicFor(deviceId: string, operation: string) {
    return `$aws/things/${deviceId}/shadow/name/${this.configurationShadowName}/${operation}`;
  }

  private async getMqttClient() {
    if (this.mqttClient?.connected) {
      return this.mqttClient;
    }

    if (this.mqttConnection) {
      return this.mqttConnection;
    }

    this.mqttState = 'CONNECTING';
    let options: IClientOptions;
    try {
      options = this.mqttOptions();
    } catch (error) {
      this.mqttState = 'DEGRADED';
      this.lastMqttErrorAt = new Date().toISOString();
      throw error;
    }

    const connection = new Promise<MqttClient>((resolve, reject) => {
      const client = connect(`mqtts://${this.iotEndpoint}:8883`, options);
      let settled = false;

      const cleanupInitialListeners = () => {
        clearTimeout(connectTimer);
        client.off('connect', onConnect);
        client.off('error', onInitialError);
        client.off('close', onInitialClose);
      };

      const rejectConnection = (error: Error) => {
        if (settled) {
          return;
        }

        settled = true;
        cleanupInitialListeners();
        this.mqttConnection = null;
        this.mqttState = 'DEGRADED';
        this.lastMqttErrorAt = new Date().toISOString();
        client.end(true);
        reject(error);
      };

      const onConnect = () => {
        if (settled) {
          return;
        }

        settled = true;
        cleanupInitialListeners();
        this.mqttClient = client;
        this.mqttConnection = null;
        this.mqttState = 'CONNECTED';
        this.lastMqttConnectedAt = new Date().toISOString();
        this.lastMqttErrorAt = null;
        console.log(`AWS IoT MQTT publisher connected as ${this.mqttClientId}.`);
        resolve(client);
      };
      const onInitialError = (error: Error) => {
        rejectConnection(error);
      };
      const onInitialClose = () => {
        rejectConnection(new Error('MQTT connection closed before CONNACK.'));
      };
      const connectTimer = setTimeout(() => {
        rejectConnection(
          new Error(`MQTT connection timed out after ${this.mqttConnectTimeoutMs} ms.`)
        );
      }, this.mqttConnectTimeoutMs);

      client.once('connect', onConnect);
      client.once('error', onInitialError);
      client.once('close', onInitialClose);
      client.on('error', (error) => console.error('AWS IoT MQTT publisher error', error.message));
      client.on('close', () => {
        if (this.mqttClient === client) {
          this.mqttClient = null;
        }
        this.mqttState = 'DEGRADED';
        this.lastMqttErrorAt = new Date().toISOString();
      });
    });

    this.mqttConnection = connection;
    return connection;
  }

  private mqttConnectionState() {
    if (this.mqttClient?.connected) return 'CONNECTED' as const;
    if (this.mqttConnection) return 'CONNECTING' as const;
    if (!this.iotEndpoint || !this.mqttCredentialPath('CERT') || !this.mqttCredentialPath('KEY')) {
      return 'DISABLED' as const;
    }
    return this.mqttState;
  }

  private mqttOptions(): IClientOptions {
    const cert = this.fileFromPath(this.mqttCredentialPath('CERT'));
    const key = this.fileFromPath(this.mqttCredentialPath('KEY'));
    const ca = this.fileFromPath(this.mqttCredentialPath('CA'));

    if (!cert || !key) {
      throw new Error(
        'Set AWS_IOT_API_CERT_PATH and AWS_IOT_API_KEY_PATH (or their shared AWS_IOT equivalents) to publish MQTT commands.'
      );
    }

    return {
      clientId: this.mqttClientId,
      protocol: 'mqtts',
      clean: true,
      keepalive: 60,
      reconnectPeriod: 0,
      connectTimeout: this.mqttConnectTimeoutMs,
      cert,
      key,
      ca
    };
  }

  private mqttCredentialPath(kind: 'CERT' | 'KEY' | 'CA') {
    return process.env[`AWS_IOT_API_${kind}_PATH`] ?? process.env[`AWS_IOT_${kind}_PATH`];
  }

  private fileFromPath(filePath: string | undefined) {
    if (!filePath) {
      return undefined;
    }

    return readFileSync(filePath);
  }

  private publishMqtt(client: MqttClient, topic: string, payload: unknown, retain: boolean) {
    return new Promise<void>((resolve, reject) => {
      let settled = false;
      const cleanup = () => {
        clearTimeout(publishTimer);
        client.off('close', onClose);
        client.off('error', onError);
      };
      const finish = (error?: Error) => {
        if (settled) {
          return;
        }

        settled = true;
        cleanup();
        if (error) {
          reject(error);
        } else {
          resolve();
        }
      };
      const onClose = () => {
        finish(new Error('MQTT connection closed before PUBACK.'));
      };
      const onError = (error: Error) => {
        finish(error);
      };

      const publishTimer = setTimeout(() => {
        if (this.mqttClient === client) {
          this.mqttClient = null;
        }
        finish(new Error(`MQTT PUBACK timed out after ${this.mqttPublishTimeoutMs} ms.`));
        client.end(true);
      }, this.mqttPublishTimeoutMs);
      client.once('close', onClose);
      client.once('error', onError);

      try {
        client.publish(topic, JSON.stringify(payload), { qos: 1, retain }, (error) => {
          if (error) {
            finish(error);
            return;
          }

          finish();
        });
      } catch (error) {
        finish(error instanceof Error ? error : new Error(String(error)));
      }
    });
  }

  private positiveTimeout(rawValue: string | undefined, fallback: number) {
    const parsed = Number(rawValue);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
  }
}
