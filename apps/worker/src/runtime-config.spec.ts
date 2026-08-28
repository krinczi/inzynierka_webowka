import { describe, expect, it } from 'vitest';
import { validateWorkerRuntime } from './runtime-config';

const productionMqttEnvironment = {
  NODE_ENV: 'production',
  IOT_INGEST_SECRET: 'a'.repeat(40),
  WORKER_ADMIN_SECRET: 'b'.repeat(40),
  API_INTERNAL_URL: 'http://api:3000/api',
  AWS_IOT_REGION: 'eu-north-1',
  AWS_IOT_ENDPOINT: 'example-ats.iot.eu-north-1.amazonaws.com',
  AWS_IOT_CLIENT_ID: 'iot-manager-worker-production',
  AWS_IOT_TOPIC_PREFIX: 'iot/v1/prod/devices',
  AWS_IOT_CERT_PATH: '/run/secrets/aws-iot/certificate.pem.crt',
  AWS_IOT_KEY_PATH: '/run/secrets/aws-iot/private.pem.key',
  AWS_IOT_CA_PATH: '/run/secrets/aws-iot/AmazonRootCA1.pem',
  WORKER_INGEST_BUFFER_PATH: '/var/lib/iot-manager/ingest-buffer.json'
} as NodeJS.ProcessEnv;

describe('worker runtime validation', () => {
  it('accepts a durable production MQTT configuration', () => {
    expect(() => validateWorkerRuntime(productionMqttEnvironment)).not.toThrow();
  });

  it('rejects production mock mode and a volatile MQTT buffer', () => {
    expect(() =>
      validateWorkerRuntime({
        NODE_ENV: 'production',
        IOT_INGEST_SECRET: 'a'.repeat(40),
        WORKER_ADMIN_SECRET: 'b'.repeat(40),
        API_INTERNAL_URL: 'http://api:3000/api'
      })
    ).toThrow(/AWS_IOT_ENDPOINT/);
    expect(() =>
      validateWorkerRuntime({
        ...productionMqttEnvironment,
        WORKER_INGEST_BUFFER_PATH: 'ingest-buffer.json'
      })
    ).toThrow(/absolute/);
  });

  it('allows a production SQS transport without MQTT certificate files', () => {
    expect(() =>
      validateWorkerRuntime({
        NODE_ENV: 'production',
        IOT_INGEST_SECRET: 'a'.repeat(40),
        WORKER_ADMIN_SECRET: 'b'.repeat(40),
        IOT_INGEST_URL: 'http://api:3000/api/iot-ingest/messages',
        AWS_IOT_REGION: 'eu-north-1',
        AWS_SQS_TELEMETRY_QUEUE_URL: 'https://sqs.eu-north-1.amazonaws.com/123/telemetry'
      })
    ).not.toThrow();
  });

  it('keeps development configuration permissive', () => {
    expect(() => validateWorkerRuntime({ NODE_ENV: 'development' })).not.toThrow();
  });
});
