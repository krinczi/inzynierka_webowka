export interface IngestDeliveryMessage {
  topic: string;
  payload: Record<string, unknown>;
  receivedAt: string;
}

export interface BufferedIngestDelivery extends IngestDeliveryMessage {
  attempts: number;
  nextAttemptAt: number;
}

export interface IngestDeadLetter extends IngestDeliveryMessage {
  id: string;
  attempts: number;
  error: string;
  failedAt: string;
}

export interface IngestDeliveryState {
  version: 1;
  queue: BufferedIngestDelivery[];
  deadLetters: IngestDeadLetter[];
}

export interface IngestDeliveryStateStore {
  load(): IngestDeliveryState;
  save(state: IngestDeliveryState): void;
}

export interface IngestDeliveryBufferOptions {
  capacity: number;
  maxAttempts: number;
  retryBaseMs: number;
  retryMaxMs: number;
  deadLetterCapacity?: number;
  stateStore?: IngestDeliveryStateStore;
}

export type IngestDrainResult =
  | { status: 'idle' }
  | { status: 'delivered'; message: IngestDeliveryMessage; remaining: number }
  | {
      status: 'retry_scheduled';
      message: IngestDeliveryMessage;
      attempt: number;
      retryInMs: number;
      error: string;
    }
  | {
      status: 'dropped';
      message: IngestDeliveryMessage;
      attempts: number;
      error: string;
      retryable: boolean;
    };

export class IngestDeliveryBuffer {
  private readonly queue: BufferedIngestDelivery[] = [];
  private readonly deadLetters: IngestDeadLetter[] = [];
  private draining = false;
  private deliveredCount = 0;
  private droppedCount = 0;
  private retryCount = 0;

  constructor(
    private readonly deliver: (message: IngestDeliveryMessage) => Promise<void>,
    private readonly options: IngestDeliveryBufferOptions
  ) {
    if (!Number.isInteger(options.capacity) || options.capacity < 1) {
      throw new Error('Ingest delivery buffer capacity must be a positive integer.');
    }
    if (!Number.isInteger(options.maxAttempts) || options.maxAttempts < 1) {
      throw new Error('Ingest delivery buffer maxAttempts must be a positive integer.');
    }
    if (
      options.deadLetterCapacity !== undefined &&
      (!Number.isInteger(options.deadLetterCapacity) || options.deadLetterCapacity < 1)
    ) {
      throw new Error('Ingest delivery dead-letter capacity must be a positive integer.');
    }

    const restored = options.stateStore?.load();
    if (restored) {
      if (restored.queue.length > options.capacity) {
        throw new Error('Persisted ingest queue exceeds the configured buffer capacity.');
      }
      this.queue.push(...restored.queue.map((entry) => structuredClone(entry)));
      const deadLetterCapacity = options.deadLetterCapacity ?? 256;
      this.deadLetters.push(
        ...restored.deadLetters.slice(-deadLetterCapacity).map((entry) => ({
          ...structuredClone(entry),
          id: entry.id || randomUUID()
        }))
      );
      this.droppedCount = this.deadLetters.length;
    }
  }

  enqueue(message: IngestDeliveryMessage) {
    let evicted: IngestDeliveryMessage | null = null;
    if (this.queue.length >= this.options.capacity) {
      const telemetryIndex = this.queue.findIndex((entry) => entry.topic.endsWith('/telemetry'));
      const [removed] = this.queue.splice(telemetryIndex >= 0 ? telemetryIndex : 0, 1);
      evicted = removed ?? null;
      if (removed) {
        this.droppedCount++;
        this.addDeadLetter(
          removed,
          'Message evicted because the durable ingest buffer reached its capacity.',
          Date.now()
        );
      }
    }

    this.queue.push({ ...message, attempts: 0, nextAttemptAt: 0 });
    this.persist();
    return { queued: this.queue.length, evicted };
  }

  async drainOnce(now = Date.now()): Promise<IngestDrainResult> {
    if (this.draining) {
      return { status: 'idle' };
    }
    const message = this.queue[0];
    if (!message || message.nextAttemptAt > now) {
      return { status: 'idle' };
    }

    this.draining = true;
    try {
      await this.deliver(this.publicMessage(message));
      this.queue.shift();
      this.deliveredCount++;
      this.persist();
      return { status: 'delivered', message, remaining: this.queue.length };
    } catch (error) {
      message.attempts++;
      const description = error instanceof Error ? error.message : String(error);
      const retryable = this.isRetryable(error);
      if (!retryable || message.attempts >= this.options.maxAttempts) {
        this.queue.shift();
        this.droppedCount++;
        this.addDeadLetter(message, description, now);
        this.persist();
        return {
          status: 'dropped',
          message,
          attempts: message.attempts,
          error: description,
          retryable
        };
      }

      const retryInMs = Math.min(
        this.options.retryMaxMs,
        this.options.retryBaseMs * 2 ** (message.attempts - 1)
      );
      message.nextAttemptAt = now + retryInMs;
      this.retryCount++;
      this.persist();
      return {
        status: 'retry_scheduled',
        message,
        attempt: message.attempts,
        retryInMs,
        error: description
      };
    } finally {
      this.draining = false;
    }
  }

  stats() {
    return {
      queued: this.queue.length,
      delivered: this.deliveredCount,
      retries: this.retryCount,
      dropped: this.droppedCount,
      deadLetters: this.deadLetters.length
    };
  }

  deadLetterPage(offset = 0, limit = 50) {
    const safeOffset = Math.max(0, Math.trunc(offset));
    const safeLimit = Math.min(100, Math.max(1, Math.trunc(limit)));
    const newestFirst = [...this.deadLetters].reverse();
    return {
      items: newestFirst
        .slice(safeOffset, safeOffset + safeLimit)
        .map((entry) => structuredClone(entry)),
      total: newestFirst.length,
      offset: safeOffset,
      limit: safeLimit,
      stats: this.stats()
    };
  }

  replayDeadLetter(id: string) {
    const index = this.deadLetters.findIndex((entry) => entry.id === id);
    if (index < 0) {
      return false;
    }
    const [entry] = this.deadLetters.splice(index, 1);
    this.enqueue(this.publicMessage(entry));
    return true;
  }

  replayAllDeadLetters() {
    const ids = this.deadLetters.map((entry) => entry.id);
    let replayed = 0;
    for (const id of ids) {
      if (this.replayDeadLetter(id)) replayed++;
    }
    return replayed;
  }

  deleteDeadLetter(id: string) {
    const index = this.deadLetters.findIndex((entry) => entry.id === id);
    if (index < 0) {
      return false;
    }
    this.deadLetters.splice(index, 1);
    this.persist();
    return true;
  }

  clearDeadLetters() {
    const deleted = this.deadLetters.length;
    this.deadLetters.splice(0);
    this.persist();
    return deleted;
  }

  private isRetryable(error: unknown) {
    if (error && typeof error === 'object' && 'retryable' in error) {
      return (error as { retryable?: unknown }).retryable !== false;
    }
    return true;
  }

  private persist() {
    this.options.stateStore?.save({
      version: 1,
      queue: this.queue.map((entry) => structuredClone(entry)),
      deadLetters: this.deadLetters.map((entry) => structuredClone(entry))
    });
  }

  private addDeadLetter(message: BufferedIngestDelivery, error: string, failedAt: number) {
    this.deadLetters.push({
      id: randomUUID(),
      topic: message.topic,
      payload: structuredClone(message.payload),
      receivedAt: message.receivedAt,
      attempts: message.attempts,
      error,
      failedAt: new Date(failedAt).toISOString()
    });
    const capacity = this.options.deadLetterCapacity ?? 256;
    if (this.deadLetters.length > capacity) {
      this.deadLetters.splice(0, this.deadLetters.length - capacity);
    }
  }

  private publicMessage(message: IngestDeliveryMessage): IngestDeliveryMessage {
    return {
      topic: message.topic,
      payload: message.payload,
      receivedAt: message.receivedAt
    };
  }
}
import { randomUUID } from 'node:crypto';
