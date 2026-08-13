import { DeleteMessageCommand, ReceiveMessageCommand, SQSClient } from '@aws-sdk/client-sqs';
import { readFileSync } from 'node:fs';
import { connect, type IClientOptions, type MqttClient } from 'mqtt';
import {
  configurationShadowDocumentsTopic,
  isConfigurationShadowDocumentsTopic,
  normalizeConfigurationShadowDocument
} from './configuration-shadow';
import { loadLocalEnv } from './load-env';

loadLocalEnv();

const region = process.env.AWS_IOT_REGION ?? process.env.AWS_REGION ?? 'eu-central-1';
const queueUrl = process.env.AWS_SQS_TELEMETRY_QUEUE_URL;
const pollIntervalMs = Number(process.env.WORKER_POLL_INTERVAL_MS ?? 5000);
const iotEndpoint = process.env.AWS_IOT_ENDPOINT;
const mqttClientId = process.env.AWS_IOT_CLIENT_ID ?? 'iot-manager-worker-dev';
const topicPrefix = process.env.AWS_IOT_TOPIC_PREFIX ?? 'iot/v1/dev/devices';
const configurationShadowName = process.env.AWS_IOT_CONFIG_SHADOW_NAME ?? 'config';
const ingestUrl =
  process.env.IOT_INGEST_URL ??
  `${(process.env.API_INTERNAL_URL ?? 'http://localhost:3000/api').replace(/\/$/, '')}/iot-ingest/messages`;
const ingestSecret = process.env.IOT_INGEST_SECRET;
const sqs = new SQSClient({ region });

const subscriptions = [
  `${topicPrefix}/+/status`,
  `${topicPrefix}/+/telemetry`,
  `${topicPrefix}/+/capabilities`,
  `${topicPrefix}/+/alerts`,
  `${topicPrefix}/+/diagnostics`,
  `${topicPrefix}/+/cmd/result`,
  configurationShadowDocumentsTopic(configurationShadowName),
  `${topicPrefix}/+/jobs/result`
];

async function postIngest(topic: string, payload: Record<string, unknown>) {
  const response = await fetch(ingestUrl, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(ingestSecret ? { 'x-iot-ingest-secret': ingestSecret } : {})
    },
    body: JSON.stringify({
      topic,
      payload,
      receivedAt: new Date().toISOString()
    })
  });

  if (!response.ok) {
    const body = await response.text().catch(() => '');
    throw new Error(`Ingest API returned ${response.status}: ${body}`);
  }
}

function parseJsonPayload(topic: string, payload: Buffer) {
  try {
    const parsed = JSON.parse(payload.toString('utf8')) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('Payload is not a JSON object.');
    }
    return parsed as Record<string, unknown>;
  } catch (error) {
    console.error('Invalid MQTT JSON payload', {
      topic,
      error: error instanceof Error ? error.message : error
    });
    return null;
  }
}

function fileFromEnv(envName: string) {
  const filePath = process.env[envName];
  if (!filePath) {
    return undefined;
  }

  return readFileSync(filePath);
}

function mqttOptions(): IClientOptions {
  const cert = fileFromEnv('AWS_IOT_CERT_PATH');
  const key = fileFromEnv('AWS_IOT_KEY_PATH');
  const ca = fileFromEnv('AWS_IOT_CA_PATH');

  if (!cert || !key) {
    throw new Error('Set AWS_IOT_CERT_PATH and AWS_IOT_KEY_PATH to run MQTT worker.');
  }

  return {
    clientId: mqttClientId,
    protocol: 'mqtts',
    clean: true,
    keepalive: 60,
    reconnectPeriod: Number(process.env.AWS_IOT_RECONNECT_MS ?? 3000),
    cert,
    key,
    ca
  };
}

function startMqttWorker() {
  if (!iotEndpoint) {
    return null;
  }

  const client = connect(`mqtts://${iotEndpoint}:8883`, mqttOptions());

  client.on('connect', () => {
    console.log(`MQTT worker connected to AWS IoT as ${mqttClientId}.`);
    for (const topic of subscriptions) {
      client.subscribe(topic, { qos: 1 }, (error) => {
        if (error) {
          console.error('MQTT subscribe failed', topic, error.message);
        } else {
          console.log('MQTT subscribed', topic);
        }
      });
    }
  });

  client.on('message', (topic, payload) => {
    console.log('AWS IoT MQTT message received', { topic });

    const parsed = parseJsonPayload(topic, payload);
    if (!parsed) {
      return;
    }

    const normalized = isConfigurationShadowDocumentsTopic(topic, configurationShadowName)
      ? normalizeConfigurationShadowDocument(topic, parsed, topicPrefix, configurationShadowName)
      : { topic, payload: parsed };
    if (!normalized) {
      console.log('AWS IoT configuration Shadow update has no reported state yet', { topic });
      return;
    }

    void postIngest(normalized.topic, normalized.payload)
      .then(() =>
        console.log('AWS IoT MQTT message forwarded to backend', {
          topic: normalized.topic,
          sourceTopic: topic
        })
      )
      .catch((error) => {
        console.error('Failed to forward MQTT message to backend', {
          topic,
          error: error instanceof Error ? error.message : error
        });
      });
  });

  client.on('reconnect', () => console.log('MQTT reconnecting...'));
  client.on('error', (error) => console.error('MQTT worker error', error.message));
  client.on('close', () => console.log('MQTT connection closed.'));

  return client;
}

async function pollSqsOnce() {
  if (!queueUrl) {
    console.log(
      'Worker running in mock mode. Set AWS_IOT_ENDPOINT or AWS_SQS_TELEMETRY_QUEUE_URL.'
    );
    return;
  }

  const result = await sqs.send(
    new ReceiveMessageCommand({
      QueueUrl: queueUrl,
      MaxNumberOfMessages: 10,
      WaitTimeSeconds: 10
    })
  );

  for (const message of result.Messages ?? []) {
    try {
      const body = JSON.parse(message.Body ?? '{}') as { topic?: string; payload?: unknown };
      if (
        typeof body.topic === 'string' &&
        body.payload &&
        typeof body.payload === 'object' &&
        !Array.isArray(body.payload)
      ) {
        await postIngest(body.topic, body.payload as Record<string, unknown>);
      } else {
        console.log('Received SQS IoT message without topic/payload envelope', message.MessageId);
      }

      if (message.ReceiptHandle) {
        await sqs.send(
          new DeleteMessageCommand({
            QueueUrl: queueUrl,
            ReceiptHandle: message.ReceiptHandle
          })
        );
      }
    } catch (error) {
      console.error('SQS IoT message processing failed', {
        messageId: message.MessageId,
        error: error instanceof Error ? error.message : error
      });
    }
  }
}

function startSqsWorker() {
  if (!queueUrl) {
    return null;
  }

  void pollSqsOnce();
  return setInterval(() => {
    void pollSqsOnce().catch((error) => {
      console.error('Worker poll failed', error);
    });
  }, pollIntervalMs);
}

function shutdown(client: MqttClient | null, sqsTimer: NodeJS.Timeout | null) {
  if (sqsTimer) {
    clearInterval(sqsTimer);
  }

  if (client) {
    client.end(false, {}, () => process.exit(0));
    return;
  }

  process.exit(0);
}

async function main() {
  console.log(`Telemetry worker started in ${process.env.NODE_ENV ?? 'development'} mode.`);
  const mqttClient = startMqttWorker();
  const sqsTimer = mqttClient ? null : startSqsWorker();

  if (!mqttClient && !sqsTimer) {
    console.log('Worker running in mock mode. Real MQTT ingest is disabled.');
  }

  process.once('SIGINT', () => shutdown(mqttClient, sqsTimer));
  process.once('SIGTERM', () => shutdown(mqttClient, sqsTimer));
}

void main().catch((error) => {
  console.error('Worker failed to start', error);
  process.exit(1);
});
