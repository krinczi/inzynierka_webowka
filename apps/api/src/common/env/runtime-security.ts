const MIN_SECRET_LENGTH = 32;
const INSECURE_MARKERS = [
  'change-me',
  'replace-with',
  'local-access',
  'local-refresh',
  'local-ingest',
  'development-only'
];

function assertStrongSecret(name: string, value: string | undefined) {
  const normalized = value?.trim() ?? '';
  if (
    normalized.length < MIN_SECRET_LENGTH ||
    INSECURE_MARKERS.some((marker) => normalized.toLowerCase().includes(marker))
  ) {
    throw new Error(
      `${name} must contain at least ${MIN_SECRET_LENGTH} characters and must not use a placeholder value.`
    );
  }
}

function assertConfigured(name: string, value: string | undefined) {
  const normalized = value?.trim() ?? '';
  if (!normalized || INSECURE_MARKERS.some((marker) => normalized.toLowerCase().includes(marker))) {
    throw new Error(`${name} must be configured in production.`);
  }
  return normalized;
}

export function validateRuntimeSecurity(env: NodeJS.ProcessEnv = process.env) {
  if (env.NODE_ENV !== 'production') {
    return;
  }

  assertStrongSecret('JWT_ACCESS_SECRET', env.JWT_ACCESS_SECRET);
  assertStrongSecret('JWT_REFRESH_SECRET', env.JWT_REFRESH_SECRET);
  assertStrongSecret('IOT_INGEST_SECRET', env.IOT_INGEST_SECRET);
  assertStrongSecret('WORKER_ADMIN_SECRET', env.WORKER_ADMIN_SECRET);
  assertConfigured('WORKER_ADMIN_URL', env.WORKER_ADMIN_URL);

  if (env.APP_DATA_MODE?.toLowerCase() !== 'prisma') {
    throw new Error('APP_DATA_MODE=prisma is required in production.');
  }
  const databaseUrl = assertConfigured('DATABASE_URL', env.DATABASE_URL);
  if (!/^postgres(?:ql)?:\/\//i.test(databaseUrl)) {
    throw new Error('DATABASE_URL must point to PostgreSQL in production.');
  }

  assertConfigured('AWS_IOT_REGION', env.AWS_IOT_REGION ?? env.AWS_REGION);
  assertConfigured('AWS_IOT_ENDPOINT', env.AWS_IOT_ENDPOINT);
  assertConfigured('AWS_IOT_API_CLIENT_ID', env.AWS_IOT_API_CLIENT_ID);
  const topicPrefix = assertConfigured('AWS_IOT_TOPIC_PREFIX', env.AWS_IOT_TOPIC_PREFIX);
  if (!/^iot\/v\d+\//.test(topicPrefix)) {
    throw new Error('AWS_IOT_TOPIC_PREFIX must use a versioned contract such as iot/v1/.');
  }
  assertConfigured('AWS_IOT_API_CERT_PATH', env.AWS_IOT_API_CERT_PATH ?? env.AWS_IOT_CERT_PATH);
  assertConfigured('AWS_IOT_API_KEY_PATH', env.AWS_IOT_API_KEY_PATH ?? env.AWS_IOT_KEY_PATH);
  assertConfigured('AWS_IOT_API_CA_PATH', env.AWS_IOT_API_CA_PATH ?? env.AWS_IOT_CA_PATH);
  assertConfigured('AWS_IOT_ALLOWED_DEVICES_TABLE', env.AWS_IOT_ALLOWED_DEVICES_TABLE);
  assertConfigured('AWS_S3_FIRMWARE_BUCKET', env.AWS_S3_FIRMWARE_BUCKET);

  if (env.JWT_ACCESS_SECRET === env.JWT_REFRESH_SECRET) {
    throw new Error('JWT_ACCESS_SECRET and JWT_REFRESH_SECRET must be different.');
  }
  if (env.COOKIE_SECURE !== 'true') {
    throw new Error('COOKIE_SECURE=true is required in production.');
  }

  const origins = (env.FRONTEND_ORIGIN ?? '')
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);
  if (!origins.length || origins.some((origin) => !origin.startsWith('https://'))) {
    throw new Error('Every FRONTEND_ORIGIN must use HTTPS in production.');
  }
}
