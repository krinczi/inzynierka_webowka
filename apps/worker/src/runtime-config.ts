import { isAbsolute } from 'node:path';

const INSECURE_MARKERS = ['change-me', 'replace-with', 'development-only'];

export function validateWorkerRuntime(env: NodeJS.ProcessEnv = process.env) {
  if (env.NODE_ENV !== 'production') {
    return;
  }

  assertConfigured('IOT_INGEST_SECRET', env.IOT_INGEST_SECRET);
  assertConfigured('WORKER_ADMIN_SECRET', env.WORKER_ADMIN_SECRET);
  if (!env.IOT_INGEST_URL?.trim() && !env.API_INTERNAL_URL?.trim()) {
    throw new Error('IOT_INGEST_URL or API_INTERNAL_URL must be configured in production.');
  }

  const mqttEnabled = Boolean(env.AWS_IOT_ENDPOINT?.trim());
  const sqsEnabled = Boolean(env.AWS_SQS_TELEMETRY_QUEUE_URL?.trim());
  if (!mqttEnabled && !sqsEnabled) {
    throw new Error('Production worker requires AWS_IOT_ENDPOINT or AWS_SQS_TELEMETRY_QUEUE_URL.');
  }

  assertConfigured('AWS_IOT_REGION', env.AWS_IOT_REGION ?? env.AWS_REGION);
  if (mqttEnabled) {
    if (env.WORKER_MQTT_PROTOCOL && env.WORKER_MQTT_PROTOCOL !== 'mqtts') {
      throw new Error('Production worker requires WORKER_MQTT_PROTOCOL=mqtts.');
    }
    assertConfigured('AWS_IOT_ENDPOINT', env.AWS_IOT_ENDPOINT);
    assertConfigured('AWS_IOT_CLIENT_ID', env.AWS_IOT_CLIENT_ID);
    const topicPrefix = assertConfigured('AWS_IOT_TOPIC_PREFIX', env.AWS_IOT_TOPIC_PREFIX);
    if (!/^iot\/v\d+\//.test(topicPrefix)) {
      throw new Error('AWS_IOT_TOPIC_PREFIX must use a versioned contract such as iot/v1/.');
    }
    assertConfigured('AWS_IOT_CERT_PATH', env.AWS_IOT_CERT_PATH);
    assertConfigured('AWS_IOT_KEY_PATH', env.AWS_IOT_KEY_PATH);
    assertConfigured('AWS_IOT_CA_PATH', env.AWS_IOT_CA_PATH);
    const bufferPath = assertConfigured('WORKER_INGEST_BUFFER_PATH', env.WORKER_INGEST_BUFFER_PATH);
    if (!isAbsolute(bufferPath)) {
      throw new Error('WORKER_INGEST_BUFFER_PATH must be absolute in production.');
    }
  }
}

function assertConfigured(name: string, value: string | undefined) {
  const normalized = value?.trim() ?? '';
  if (!normalized || INSECURE_MARKERS.some((marker) => normalized.toLowerCase().includes(marker))) {
    throw new Error(`${name} must be configured in production.`);
  }
  return normalized;
}
