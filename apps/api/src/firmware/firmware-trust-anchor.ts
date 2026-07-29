import { createHash, createPublicKey, type KeyObject } from 'node:crypto';
import { readFileSync } from 'node:fs';

/*
 * Public ECDSA P-256 key matching the STM32 bootloader trust anchor.
 * This is not a secret. OTA signing private keys must never be available to
 * this application.
 */
const DEFAULT_PUBLIC_KEY_BASE64 =
  'BMsZC6PBvLLH1/UYfHVtdOrYKZv04GVkqtqiGa0C7sZLj2KrDd0PE/C0QudBQ+foLK3kF56NPIEsHMrJpINYFak=';

function base64Url(bytes: Buffer) {
  return bytes.toString('base64').replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/u, '');
}

function rawPublicKey(key: KeyObject) {
  const jwk = key.export({ format: 'jwk' });
  if (jwk.kty !== 'EC' || jwk.crv !== 'P-256' || !jwk.x || !jwk.y) {
    throw new Error('OTA verification key must be an ECDSA P-256 public key.');
  }

  return Buffer.concat([
    Buffer.from([0x04]),
    Buffer.from(jwk.x, 'base64url'),
    Buffer.from(jwk.y, 'base64url')
  ]);
}

function defaultPublicKey() {
  const raw = Buffer.from(DEFAULT_PUBLIC_KEY_BASE64, 'base64');
  if (raw.length !== 65 || raw[0] !== 0x04) {
    throw new Error('Built-in OTA public trust anchor is invalid.');
  }

  return createPublicKey({
    key: {
      kty: 'EC',
      crv: 'P-256',
      x: base64Url(raw.subarray(1, 33)),
      y: base64Url(raw.subarray(33, 65))
    },
    format: 'jwk'
  });
}

export function loadFirmwareTrustAnchor() {
  const configuredPath = process.env.OTA_FIRMWARE_PUBLIC_KEY_PATH?.trim();
  const key = configuredPath ? createPublicKey(readFileSync(configuredPath)) : defaultPublicKey();
  const raw = rawPublicKey(key);

  return {
    key,
    fingerprint: createHash('sha256').update(raw).digest('hex'),
    source: configuredPath ? 'configured-file' : 'built-in-product-key'
  };
}
