import { describe, expect, it } from 'vitest';
import { validateRuntimeSecurity } from './runtime-security';

const secureProductionEnvironment = {
  NODE_ENV: 'production',
  JWT_ACCESS_SECRET: 'a'.repeat(40),
  JWT_REFRESH_SECRET: 'b'.repeat(40),
  IOT_INGEST_SECRET: 'c'.repeat(40),
  WORKER_ADMIN_SECRET: 'd'.repeat(40),
  WORKER_ADMIN_URL: 'http://worker:3101',
  COOKIE_SECURE: 'true',
  FRONTEND_ORIGIN: 'https://iot.example.com',
  APP_DATA_MODE: 'prisma',
  DATABASE_URL: 'postgresql://iot:strong-password@postgres:5432/iot_app',
  AWS_IOT_REGION: 'eu-north-1',
  AWS_IOT_ENDPOINT: 'example-ats.iot.eu-north-1.amazonaws.com',
  AWS_IOT_API_CLIENT_ID: 'iot-manager-api-production',
  AWS_IOT_TOPIC_PREFIX: 'iot/v1/prod/devices',
  AWS_IOT_API_CERT_PATH: '/run/secrets/aws-iot/certificate.pem.crt',
  AWS_IOT_API_KEY_PATH: '/run/secrets/aws-iot/private.pem.key',
  AWS_IOT_API_CA_PATH: '/run/secrets/aws-iot/AmazonRootCA1.pem',
  AWS_IOT_ALLOWED_DEVICES_TABLE: 'allowed-devices-production',
  AWS_S3_FIRMWARE_BUCKET: 'iot-firmware-production'
} as NodeJS.ProcessEnv;

describe('runtime security validation', () => {
  it('accepts a hardened production environment', () => {
    expect(() => validateRuntimeSecurity(secureProductionEnvironment)).not.toThrow();
  });

  it('rejects placeholder secrets in production', () => {
    expect(() =>
      validateRuntimeSecurity({
        ...secureProductionEnvironment,
        JWT_ACCESS_SECRET: 'change-me-access-secret-change-me'
      })
    ).toThrow(/JWT_ACCESS_SECRET/);
  });

  it('rejects insecure cookies and origins in production', () => {
    expect(() =>
      validateRuntimeSecurity({
        ...secureProductionEnvironment,
        COOKIE_SECURE: 'false'
      })
    ).toThrow(/COOKIE_SECURE/);
    expect(() =>
      validateRuntimeSecurity({
        ...secureProductionEnvironment,
        FRONTEND_ORIGIN: 'http://iot.example.com'
      })
    ).toThrow(/HTTPS/);
  });

  it('rejects mock data mode and incomplete AWS configuration in production', () => {
    expect(() =>
      validateRuntimeSecurity({
        ...secureProductionEnvironment,
        APP_DATA_MODE: 'mock'
      })
    ).toThrow(/APP_DATA_MODE/);
    expect(() =>
      validateRuntimeSecurity({
        ...secureProductionEnvironment,
        AWS_IOT_ENDPOINT: ''
      })
    ).toThrow(/AWS_IOT_ENDPOINT/);
  });

  it('does not impose production-only rules on local development', () => {
    expect(() => validateRuntimeSecurity({ NODE_ENV: 'development' })).not.toThrow();
  });
});
