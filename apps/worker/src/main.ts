import { DeleteMessageCommand, ReceiveMessageCommand, SQSClient } from '@aws-sdk/client-sqs';
import { readFileSync } from 'node:fs';
import type { Server } from 'node:http';
import { connect, type IClientOptions, type MqttClient } from 'mqtt';
import {
  configurationShadowDocumentsTopic,
  isConfigurationShadowDocumentsTopic,
  normalizeConfigurationShadowDocument
} from './configuration-shadow';
import { IngestDeliveryBuffer, type IngestDeliveryMessage } from './ingest-delivery-buffer';
import { FileIngestDeliveryStore } from './file-ingest-delivery-store';
import { loadLocalEnv } from './load-env';
import { validateWorkerRuntime } from './runtime-config';
import { startWorkerAdminServer } from './worker-admin-server';

loadLocalEnv();
validateWorkerRuntime();

const region = process.env.AWS_IOT_REGION ?? process.env.AWS_REGION ?? 'eu-central-1';
const queueUrl = process.env.AWS_SQS_TELEMETRY_QUEUE_URL;
const pollIntervalMs = Number(process.env.WORKER_POLL_INTERVAL_MS ?? 5000);
const iotEndpoint = process.env.AWS_IOT_ENDPOINT;
const mqttProtocol = process.env.WORKER_MQTT_PROTOCOL === 'mqtt' ? 'mqtt' : 'mqtts';
const mqttPort = positiveInteger(
  process.env.WORKER_MQTT_PORT,
  mqttProtocol === 'mqtts' ? 8883 : 1883
);
const mqttClientId = process.env.AWS_IOT_CLIENT_ID ?? 'iot-manager-worker-dev';
const topicPrefix = process.env.AWS_IOT_TOPIC_PREFIX ?? 'iot/v1/dev/devices';
const configurationShadowName = process.env.AWS_IOT_CONFIG_SHADOW_NAME ?? 'config';
const ingestUrl =
  process.env.IOT_INGEST_URL ??
  `${(process.env.API_INTERNAL_URL ?? 'http://localhost:3000/api').replace(/\/$/, '')}/iot-ingest/messages`;
const ingestSecret = process.env.IOT_INGEST_SECRET;
const sqs = new SQSClient({ region });
const deliveryStatePath = process.env.WORKER_INGEST_BUFFER_PATH;
const deliveryStateStore = deliveryStatePath
  ? new FileIngestDeliveryStore(deliveryStatePath)
  : undefined;

function positiveInteger(raw: string | undefined, fallback: number, minimum = 1) {
  const parsed = Number(raw);
  return Number.isInteger(parsed) && parsed >= minimum ? parsed : fallback;
}

const deliveryBuffer = new IngestDeliveryBuffer(
  (message) => postIngest(message.topic, message.payload, message.receivedAt),
  {
    capacity: positiveInteger(process.env.WORKER_INGEST_BUFFER_CAPACITY, 1024),
    maxAttempts: positiveInteger(process.env.WORKER_INGEST_RETRY_ATTEMPTS, 10),
    retryBaseMs: positiveInteger(process.env.WORKER_INGEST_RETRY_BASE_MS, 250, 50),
    retryMaxMs: positiveInteger(process.env.WORKER_INGEST_RETRY_MAX_MS, 30_000, 100),
    deadLetterCapacity: positiveInteger(process.env.WORKER_INGEST_DEAD_LETTER_CAPACITY, 256),
    stateStore: deliveryStateStore
  }
);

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

async function postIngest(
  topic: string,
  payload: Record<string, unknown>,
  receivedAt = new Date().toISOString()
) {
  const response = await fetch(ingestUrl, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(ingestSecret ? { 'x-iot-ingest-secret': ingestSecret } : {})
    },
    body: JSON.stringify({
      topic,
      payload,
      receivedAt
    })
  });

  if (!response.ok) {
    const body = await response.text().catch(() => '');
    throw new IngestApiError(response.status, body);
  }
}

class IngestApiError extends Error {
  readonly retryable: boolean;

  constructor(
    readonly status: number,
    responseBody: string
  ) {
    const safeBody = responseBody.slice(0, 256);
    super(`Ingest API returned ${status}${safeBody ? `: ${safeBody}` : ''}`);
    this.name = 'IngestApiError';
    this.retryable = status === 408 || status === 425 || status === 429 || status >= 500;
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
  if (mqttProtocol === 'mqtt') {
    return {
      clientId: mqttClientId,
      protocol: 'mqtt',
      clean: true,
      keepalive: 60,
      reconnectPeriod: Number(process.env.AWS_IOT_RECONNECT_MS ?? 3000)
    };
  }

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

  const client = connect(`${mqttProtocol}://${iotEndpoint}:${mqttPort}`, mqttOptions());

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

    const queuedMessage: IngestDeliveryMessage = {
      topic: normalized.topic,
      payload: normalized.payload,
      receivedAt: new Date().toISOString()
    };
    const queued = deliveryBuffer.enqueue(queuedMessage);
    if (queued.evicted) {
      console.error('MQTT ingest buffer full; oldest lower-priority message evicted', {
        evictedTopic: queued.evicted.topic,
        queued: queued.queued
      });
    }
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

function startDeliveryBuffer() {
  return setInterval(() => {
    void deliveryBuffer.drainOnce().then((result) => {
      if (result.status === 'delivered') {
        console.log('AWS IoT MQTT message forwarded to backend', {
          topic: result.message.topic,
          remaining: result.remaining
        });
      } else if (result.status === 'retry_scheduled') {
        console.warn('MQTT ingest delivery retry scheduled', {
          topic: result.message.topic,
          attempt: result.attempt,
          retryInMs: result.retryInMs,
          error: result.error
        });
      } else if (result.status === 'dropped') {
        console.error('MQTT ingest delivery permanently failed', {
          topic: result.message.topic,
          attempts: result.attempts,
          retryable: result.retryable,
          error: result.error
        });
      }
    });
  }, 100);
}

function shutdown(
  client: MqttClient | null,
  sqsTimer: NodeJS.Timeout | null,
  deliveryTimer: NodeJS.Timeout,
  adminServer: Server | null
) {
  if (sqsTimer) {
    clearInterval(sqsTimer);
  }
  clearInterval(deliveryTimer);
  adminServer?.close();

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
  const deliveryTimer = startDeliveryBuffer();
  const adminSecret = process.env.WORKER_ADMIN_SECRET?.trim();
  const adminServer = adminSecret
    ? await startWorkerAdminServer(deliveryBuffer, {
        secret: adminSecret,
        host: process.env.WORKER_ADMIN_HOST ?? '127.0.0.1',
        port: positiveInteger(process.env.WORKER_ADMIN_PORT, 3101)
      })
    : null;
  if (adminServer) {
    console.log(
      `Worker administration endpoint listening on port ${process.env.WORKER_ADMIN_PORT ?? '3101'}.`
    );
  }

  if (!mqttClient && !sqsTimer) {
    console.log('Worker running in mock mode. Real MQTT ingest is disabled.');
  }

  process.once('SIGINT', () => shutdown(mqttClient, sqsTimer, deliveryTimer, adminServer));
  process.once('SIGTERM', () => shutdown(mqttClient, sqsTimer, deliveryTimer, adminServer));
}

void main().catch((error) => {
  console.error('Worker failed to start', error);
  process.exit(1);
});
