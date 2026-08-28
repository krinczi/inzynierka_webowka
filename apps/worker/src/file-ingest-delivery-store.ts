import {
  closeSync,
  existsSync,
  fsyncSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  writeFileSync
} from 'node:fs';
import { dirname } from 'node:path';
import type { IngestDeliveryState, IngestDeliveryStateStore } from './ingest-delivery-buffer';

const EMPTY_STATE: IngestDeliveryState = { version: 1, queue: [], deadLetters: [] };

export class FileIngestDeliveryStore implements IngestDeliveryStateStore {
  constructor(private readonly filePath: string) {}

  load(): IngestDeliveryState {
    if (!existsSync(this.filePath)) {
      return structuredClone(EMPTY_STATE);
    }

    const parsed = JSON.parse(readFileSync(this.filePath, 'utf8')) as unknown;
    if (!isDeliveryState(parsed)) {
      throw new Error(`Durable ingest buffer ${this.filePath} has an invalid format.`);
    }
    return parsed;
  }

  save(state: IngestDeliveryState) {
    const directory = dirname(this.filePath);
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    const temporaryPath = `${this.filePath}.${process.pid}.tmp`;
    const descriptor = openSync(temporaryPath, 'w', 0o600);
    try {
      writeFileSync(descriptor, `${JSON.stringify(state)}\n`, 'utf8');
      fsyncSync(descriptor);
    } finally {
      closeSync(descriptor);
    }
    renameSync(temporaryPath, this.filePath);
  }
}

function isDeliveryState(value: unknown): value is IngestDeliveryState {
  if (!value || typeof value !== 'object') {
    return false;
  }
  const state = value as Partial<IngestDeliveryState>;
  return (
    state.version === 1 &&
    Array.isArray(state.queue) &&
    state.queue.every(
      (entry) =>
        isMessage(entry) &&
        (entry.id === undefined || typeof entry.id === 'string') &&
        Number.isInteger(entry.attempts) &&
        entry.attempts >= 0 &&
        Number.isFinite(entry.nextAttemptAt)
    ) &&
    Array.isArray(state.deadLetters) &&
    state.deadLetters.every(
      (entry) =>
        isMessage(entry) &&
        Number.isInteger(entry.attempts) &&
        entry.attempts >= 0 &&
        typeof entry.error === 'string' &&
        typeof entry.failedAt === 'string'
    )
  );
}

function isMessage(value: unknown): value is {
  topic: string;
  payload: Record<string, unknown>;
  receivedAt: string;
  attempts: number;
  id?: string;
  nextAttemptAt: number;
  error: string;
  failedAt: string;
} {
  if (!value || typeof value !== 'object') {
    return false;
  }
  const message = value as Record<string, unknown>;
  return (
    typeof message.topic === 'string' &&
    typeof message.receivedAt === 'string' &&
    Boolean(message.payload) &&
    typeof message.payload === 'object' &&
    !Array.isArray(message.payload)
  );
}
