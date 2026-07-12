import { Injectable } from '@nestjs/common';
import { IoTClient } from '@aws-sdk/client-iot';
import { S3Client } from '@aws-sdk/client-s3';
import { SQSClient } from '@aws-sdk/client-sqs';
import { readFileSync } from 'node:fs';
import { connect, type IClientOptions, type MqttClient } from 'mqtt';

@Injectable()
export class AwsIotService {
  readonly region = process.env.AWS_IOT_REGION ?? process.env.AWS_REGION ?? 'eu-central-1';
  readonly iotEndpoint = process.env.AWS_IOT_ENDPOINT ?? '';
  readonly topicPrefix = process.env.AWS_IOT_TOPIC_PREFIX ?? 'iot/dev/devices';
  readonly mqttClientId =
    process.env.AWS_IOT_API_CLIENT_ID ??
    `${process.env.AWS_IOT_CLIENT_ID ?? 'iot-manager'}-api`;
  readonly firmwareBucket = process.env.AWS_S3_FIRMWARE_BUCKET ?? '';
  readonly telemetryQueueUrl = process.env.AWS_SQS_TELEMETRY_QUEUE_URL ?? '';

  readonly iot = new IoTClient({ region: this.region });
  readonly s3 = new S3Client({ region: this.region });
  readonly sqs = new SQSClient({ region: this.region });
  private mqttClient: MqttClient | null = null;
  private mqttConnection: Promise<MqttClient> | null = null;

  isConfigured() {
    return {
      region: this.region,
      iotEndpointConfigured: Boolean(this.iotEndpoint),
      topicPrefix: this.topicPrefix,
      mqttCertConfigured: Boolean(process.env.AWS_IOT_CERT_PATH && process.env.AWS_IOT_KEY_PATH),
      firmwareBucketConfigured: Boolean(this.firmwareBucket),
      telemetryQueueConfigured: Boolean(this.telemetryQueueUrl)
    };
  }

  async updateDeviceShadow(deviceId: string, desiredState: unknown) {
    return this.publishDeviceMessage(deviceId, 'config/desired', desiredState);
  }

  async createIotJob(deviceId: string, document: unknown) {
    return this.publishDeviceMessage(deviceId, 'jobs', document);
  }

  async publishCommand(deviceId: string, command: unknown) {
    return this.publishDeviceMessage(deviceId, 'cmd', command);
  }

  async publishDeviceMessage(deviceId: string, channel: string, payload: unknown) {
    const topic = this.topicFor(deviceId, channel);

    if (!this.iotEndpoint) {
      return {
        sentToAws: false,
        topic,
        payload
      };
    }

    const client = await this.getMqttClient();
    await this.publishMqtt(client, topic, payload);
    console.log('AWS IoT MQTT message published', { topic });

    return {
      sentToAws: true,
      topic,
      payload
    };
  }

  topicFor(deviceId: string, channel: string) {
    return `${this.topicPrefix}/${deviceId}/${channel}`;
  }

  private async getMqttClient() {
    if (this.mqttClient?.connected) {
      return this.mqttClient;
    }

    if (this.mqttConnection) {
      return this.mqttConnection;
    }

    this.mqttConnection = new Promise((resolve, reject) => {
      const client = connect(`mqtts://${this.iotEndpoint}:8883`, this.mqttOptions());

      const onConnect = () => {
        cleanup();
        this.mqttClient = client;
        console.log(`AWS IoT MQTT publisher connected as ${this.mqttClientId}.`);
        resolve(client);
      };
      const onError = (error: Error) => {
        cleanup();
        this.mqttConnection = null;
        reject(error);
      };
      const cleanup = () => {
        client.off('connect', onConnect);
        client.off('error', onError);
      };

      client.once('connect', onConnect);
      client.once('error', onError);
      client.on('error', (error) => console.error('AWS IoT MQTT publisher error', error.message));
      client.on('close', () => {
        this.mqttClient = null;
        this.mqttConnection = null;
      });
    });

    return this.mqttConnection;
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
      reconnectPeriod: Number(process.env.AWS_IOT_RECONNECT_MS ?? 3000),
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

  private publishMqtt(client: MqttClient, topic: string, payload: unknown) {
    return new Promise<void>((resolve, reject) => {
      client.publish(topic, JSON.stringify(payload), { qos: 1 }, (error) => {
        if (error) {
          reject(error);
          return;
        }

        resolve();
      });
    });
  }
}
