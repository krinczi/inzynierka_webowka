import { BadRequestException, Injectable } from '@nestjs/common';
import { createHash, verify, type KeyObject } from 'node:crypto';
import { basename } from 'node:path';
import { loadFirmwareTrustAnchor } from './firmware-trust-anchor';

const OTA_HEADER_SIZE = 1024;
const OTA_SLOT_SIZE = 512 * 1024;
const OTA_MAGIC = 0x3341_544f;
const OTA_FORMAT = 1;
const OTA_TARGET_STM32H753 = 0x0753_0001;
const OTA_PRIMARY_VECTOR_ADDRESS = 0x0802_0400;
const OTA_SIGNING_CONTEXT = Buffer.from('STM32H753-OTA3', 'utf8');

export interface ValidatedFirmwarePackage {
  version: string;
  imageVersion: number;
  fileName: string;
  sizeBytes: number;
  checksum: string;
  payloadChecksum: string;
  signingKeyFingerprint: string;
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

function isValidInitialStackPointer(value: number) {
  const inKnownRam =
    (value > 0x2000_0000 && value <= 0x2002_0000) ||
    (value > 0x2400_0000 && value <= 0x2408_0000) ||
    (value > 0x3000_0000 && value <= 0x3004_8000) ||
    (value > 0x3800_0000 && value <= 0x3801_0000);
  return inKnownRam && (value & 0x7) === 0;
}

function packageError(message: string): never {
  throw new BadRequestException(message);
}

export function validateOtaPackage(
  packageBytes: Buffer,
  originalName: string,
  verificationKey: KeyObject,
  signingKeyFingerprint: string
): ValidatedFirmwarePackage {
  const fileName = basename(originalName);
  if (!fileName.toLowerCase().endsWith('.ota.bin')) {
    packageError('Pakiet firmware musi mieć rozszerzenie .ota.bin.');
  }
  if (packageBytes.length < OTA_HEADER_SIZE + 8 || packageBytes.length > OTA_SLOT_SIZE) {
    packageError('Rozmiar pakietu OTA wykracza poza zakres slotu 512 KiB.');
  }

  const header = packageBytes.subarray(0, OTA_HEADER_SIZE);
  const payload = packageBytes.subarray(OTA_HEADER_SIZE);
  const imageVersion = header.readUInt32LE(12);
  const imageSize = header.readUInt32LE(16);
  const storedHeaderCrc = header.readUInt32LE(OTA_HEADER_SIZE - 4);
  if (
    header.readUInt32LE(0) !== OTA_MAGIC ||
    header.readUInt16LE(4) !== OTA_FORMAT ||
    header.readUInt16LE(6) !== OTA_HEADER_SIZE ||
    header.readUInt32LE(8) !== OTA_TARGET_STM32H753 ||
    imageVersion === 0 ||
    imageSize !== payload.length ||
    header.readUInt32LE(20) !== OTA_HEADER_SIZE ||
    header.readUInt32LE(24) !== OTA_PRIMARY_VECTOR_ADDRESS ||
    storedHeaderCrc !== crc32(header.subarray(0, OTA_HEADER_SIZE - 4))
  ) {
    packageError('Nagłówek OTA3 jest nieprawidłowy lub uszkodzony.');
  }

  const initialStackPointer = payload.readUInt32LE(0);
  const resetHandler = payload.readUInt32LE(4);
  if (
    !isValidInitialStackPointer(initialStackPointer) ||
    (resetHandler & 1) === 0 ||
    resetHandler < OTA_PRIMARY_VECTOR_ADDRESS ||
    resetHandler >= OTA_PRIMARY_VECTOR_ADDRESS + imageSize
  ) {
    packageError('Tablica wektorów obrazu firmware jest nieprawidłowa.');
  }

  const expectedPayloadSha256 = header.subarray(32, 64);
  const actualPayloadSha256 = createHash('sha256').update(payload).digest();
  if (!actualPayloadSha256.equals(expectedPayloadSha256)) {
    packageError('SHA-256 payloadu nie zgadza się z manifestem OTA3.');
  }

  const signedFields = Buffer.alloc(12);
  signedFields.writeUInt32BE(OTA_TARGET_STM32H753, 0);
  signedFields.writeUInt32BE(imageVersion, 4);
  signedFields.writeUInt32BE(imageSize, 8);
  const signedMessage = Buffer.concat([OTA_SIGNING_CONTEXT, signedFields, expectedPayloadSha256]);
  const signatureValid = verify(
    'sha256',
    signedMessage,
    { key: verificationKey, dsaEncoding: 'ieee-p1363' },
    header.subarray(64, 128)
  );
  if (!signatureValid) {
    packageError('Podpis ECDSA-P256 pakietu firmware jest nieprawidłowy.');
  }

  return {
    version: String(imageVersion),
    imageVersion,
    fileName,
    sizeBytes: packageBytes.length,
    checksum: `sha256:${createHash('sha256').update(packageBytes).digest('hex')}`,
    payloadChecksum: `sha256:${actualPayloadSha256.toString('hex')}`,
    signingKeyFingerprint
  };
}

@Injectable()
export class FirmwarePackageService {
  validate(packageBytes: Buffer, originalName: string) {
    const trustAnchor = loadFirmwareTrustAnchor();
    return validateOtaPackage(packageBytes, originalName, trustAnchor.key, trustAnchor.fingerprint);
  }

  trustAnchorInfo() {
    const trustAnchor = loadFirmwareTrustAnchor();
    return {
      algorithm: 'ECDSA-P256',
      packageFormat: 'OTA3',
      fingerprint: trustAnchor.fingerprint,
      source: trustAnchor.source
    };
  }
}
