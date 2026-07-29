import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import {
  CreateJobCommand,
  DescribeJobExecutionCommand,
  DescribeThingCommand,
  IoTClient
} from '@aws-sdk/client-iot';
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
  readonly topicPrefix = process.env.AWS_IOT_TOPIC_PREFIX ?? 'iot/dev/devices';
  readonly configurationShadowName = process.env.AWS_IOT_CONFIG_SHADOW_NAME ?? 'config';
  readonly mqttClientId =
    process.env.AWS_IOT_API_CLIENT_ID ?? `${process.env.AWS_IOT_CLIENT_ID ?? 'iot-manager'}-api`;
  readonly firmwareBucket = process.env.AWS_S3_FIRMWARE_BUCKET ?? '';
  readonly telemetryQueueUrl = process.env.AWS_SQS_TELEMETRY_QUEUE_URL ?? '';

  readonly iot = new IoTClient({ region: this.region });
  readonly s3 = new S3Client({ region: this.region });
  readonly sqs = new SQSClient({ region: this.region });
  private mqttClient: MqttClient | null = null;
  private mqttConnection: Promise<MqttClient> | null = null;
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
      mqttCertConfigured: Boolean(process.env.AWS_IOT_CERT_PATH && process.env.AWS_IOT_KEY_PATH),
      firmwareBucketConfigured: Boolean(this.firmwareBucket),
      firmwareDistributionConfigured: this.isFirmwareDistributionConfigured(),
      telemetryQueueConfigured: Boolean(this.telemetryQueueUrl)
    };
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
          sha256: input.packageSha256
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
        'AWS IoT MQTT is temporarily unavailable. The message was not acknowledged by the broker.'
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

    const connection = new Promise<MqttClient>((resolve, reject) => {
      const client = connect(`mqtts://${this.iotEndpoint}:8883`, this.mqttOptions());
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
      });
    });

    this.mqttConnection = connection;
    return connection;
  }

  private mqttOptions(): IClientOptions {
    const cert = this.fileFromEnv('AWS_IOT_CERT_PATH');
    const key = this.fileFromEnv('AWS_IOT_KEY_PATH');
    const ca = this.fileFromEnv('AWS_IOT_CA_PATH');

    if (!cert || !key) {
      throw new Error('Set AWS_IOT_CERT_PATH and AWS_IOT_KEY_PATH to publish MQTT commands.');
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

  private fileFromEnv(envName: string) {
    const filePath = process.env[envName];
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
