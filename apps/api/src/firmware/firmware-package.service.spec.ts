import { BadRequestException } from '@nestjs/common';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { validateOtaPackage } from './firmware-package.service';

const HEADER_SIZE = 1024;
const MAGIC = 0x3341_544f;
const TARGET = 0x0753_0001;
const VECTOR_ADDRESS = 0x0802_0400;

describe('validateOtaPackage', () => {
  it('accepts a correctly signed STM32H753 OTA3 package', () => {
    const { privateKey, publicKey } = generateKeyPairSync('ec', {
      namedCurve: 'prime256v1'
    });
    const firmware = createPackage(privateKey, 7);

    expect(
      validateOtaPackage(firmware, 'stm32-v7.ota.bin', publicKey, 'test-fingerprint')
    ).toMatchObject({
      version: '7',
      imageVersion: 7,
      fileName: 'stm32-v7.ota.bin',
      sizeBytes: firmware.length,
      signingKeyFingerprint: 'test-fingerprint'
    });
  });

  it('rejects a package modified after signing', () => {
    const { privateKey, publicKey } = generateKeyPairSync('ec', {
      namedCurve: 'prime256v1'
    });
    const firmware = createPackage(privateKey, 8);
    firmware[HEADER_SIZE + 12] ^= 0x01;

    expect(() =>
      validateOtaPackage(firmware, 'stm32-v8.ota.bin', publicKey, 'test-fingerprint')
    ).toThrow(BadRequestException);
  });

  it('rejects a valid package signed by a different key', () => {
    const signer = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
    const verifier = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
    const firmware = createPackage(signer.privateKey, 9);

    expect(() =>
      validateOtaPackage(firmware, 'stm32-v9.ota.bin', verifier.publicKey, 'test-fingerprint')
    ).toThrow('Podpis ECDSA-P256');
  });
});

function createPackage(
  privateKey: ReturnType<typeof generateKeyPairSync>['privateKey'],
  version: number
) {
  const payload = Buffer.alloc(96, 0xa5);
  payload.writeUInt32LE(0x2408_0000, 0);
  payload.writeUInt32LE(VECTOR_ADDRESS + 33, 4);
  const payloadHash = createHash('sha256').update(payload).digest();

  const header = Buffer.alloc(HEADER_SIZE, 0);
  header.writeUInt32LE(MAGIC, 0);
  header.writeUInt16LE(1, 4);
  header.writeUInt16LE(HEADER_SIZE, 6);
  header.writeUInt32LE(TARGET, 8);
  header.writeUInt32LE(version, 12);
  header.writeUInt32LE(payload.length, 16);
  header.writeUInt32LE(HEADER_SIZE, 20);
  header.writeUInt32LE(VECTOR_ADDRESS, 24);
  payloadHash.copy(header, 32);

  const fields = Buffer.alloc(12);
  fields.writeUInt32BE(TARGET, 0);
  fields.writeUInt32BE(version, 4);
  fields.writeUInt32BE(payload.length, 8);
  const signature = sign(
    'sha256',
    Buffer.concat([Buffer.from('STM32H753-OTA3'), fields, payloadHash]),
    { key: privateKey, dsaEncoding: 'ieee-p1363' }
  );
  signature.copy(header, 64);
  header.writeUInt32LE(crc32(header.subarray(0, HEADER_SIZE - 4)), HEADER_SIZE - 4);
  return Buffer.concat([header, payload]);
}

function crc32(bytes: Buffer) {
  let crc = 0xffff_ffff;
  for (const value of bytes) {
    crc ^= value;
    for (let bit = 0; bit < 8; bit += 1) {
      const mask = -(crc & 1);
      crc = (crc >>> 1) ^ (0xedb8_8320 & mask);
    }
  }
  return ~crc >>> 0;
}
