import { describe, expect, it, vi } from 'vitest';
import { IngestDeliveryBuffer, type IngestDeliveryMessage } from './ingest-delivery-buffer';
import type { IngestDeliveryState, IngestDeliveryStateStore } from './ingest-delivery-buffer';

const message = (topic = 'iot/v1/dev/devices/device-1/status'): IngestDeliveryMessage => ({
  topic,
  payload: { deviceId: 'device-1' },
  receivedAt: '2026-08-26T12:00:00.000Z'
});

const options = {
  capacity: 3,
  maxAttempts: 3,
  retryBaseMs: 100,
  retryMaxMs: 1_000
};

describe('IngestDeliveryBuffer', () => {
  it('retries an API startup failure and preserves the original receive time', async () => {
    const deliver = vi
      .fn<(message: IngestDeliveryMessage) => Promise<void>>()
      .mockRejectedValueOnce(new Error('fetch failed'))
      .mockResolvedValueOnce();
    const buffer = new IngestDeliveryBuffer(deliver, options);
    buffer.enqueue(message());

    await expect(buffer.drainOnce(1_000)).resolves.toMatchObject({
      status: 'retry_scheduled',
      attempt: 1,
      retryInMs: 100
    });
    await expect(buffer.drainOnce(1_099)).resolves.toEqual({ status: 'idle' });
    await expect(buffer.drainOnce(1_100)).resolves.toMatchObject({ status: 'delivered' });
    expect(deliver).toHaveBeenLastCalledWith(
      expect.objectContaining({ receivedAt: '2026-08-26T12:00:00.000Z' })
    );
  });

  it('drops a message only after the configured number of attempts', async () => {
    const buffer = new IngestDeliveryBuffer(
      vi.fn().mockRejectedValue(new Error('API unavailable')),
      options
    );
    buffer.enqueue(message());

    await buffer.drainOnce(1_000);
    await buffer.drainOnce(1_100);
    await expect(buffer.drainOnce(1_300)).resolves.toMatchObject({
      status: 'dropped',
      attempts: 3
    });
    expect(buffer.stats()).toMatchObject({ queued: 0, retries: 2, dropped: 1 });
  });

  it('evicts oldest telemetry before status when the buffer is full', () => {
    const buffer = new IngestDeliveryBuffer(vi.fn().mockResolvedValue(undefined), {
      ...options,
      capacity: 2
    });
    buffer.enqueue(message('iot/v1/dev/devices/device-1/status'));
    buffer.enqueue(message('iot/v1/dev/devices/device-1/telemetry'));

    const result = buffer.enqueue(message('iot/v1/dev/devices/device-1/alerts'));

    expect(result.evicted?.topic).toMatch(/telemetry$/);
    expect(buffer.stats()).toMatchObject({ queued: 2, dropped: 1, deadLetters: 1 });
  });

  it('dead-letters a permanent API rejection without retrying it', async () => {
    const error = Object.assign(new Error('Ingest API returned 400'), { retryable: false });
    const deliver = vi.fn().mockRejectedValue(error);
    const store = stateStore();
    const buffer = new IngestDeliveryBuffer(deliver, { ...options, stateStore: store });
    buffer.enqueue(message());

    await expect(buffer.drainOnce(1_000)).resolves.toMatchObject({
      status: 'dropped',
      attempts: 1,
      retryable: false
    });
    expect(buffer.stats()).toMatchObject({ queued: 0, deadLetters: 1 });
    expect(store.state.deadLetters).toHaveLength(1);
  });

  it('restores queued messages from durable state after a restart', async () => {
    const store = stateStore();
    const first = new IngestDeliveryBuffer(vi.fn().mockResolvedValue(undefined), {
      ...options,
      stateStore: store
    });
    first.enqueue(message());

    const deliver = vi.fn().mockResolvedValue(undefined);
    const restored = new IngestDeliveryBuffer(deliver, { ...options, stateStore: store });
    expect(restored.stats()).toMatchObject({ queued: 1 });
    await expect(restored.drainOnce(1_000)).resolves.toMatchObject({ status: 'delivered' });
    expect(deliver).toHaveBeenCalledWith(message());
    expect(store.state.queue).toHaveLength(0);
  });

  it('supports paging, replaying and deleting dead letters', async () => {
    const deliver = vi
      .fn<(message: IngestDeliveryMessage) => Promise<void>>()
      .mockRejectedValue(Object.assign(new Error('invalid'), { retryable: false }));
    const buffer = new IngestDeliveryBuffer(deliver, options);
    buffer.enqueue(message());
    await buffer.drainOnce(1_000);

    const page = buffer.deadLetterPage(0, 10);
    expect(page.total).toBe(1);
    expect(page.items[0].id).toBeTruthy();
    expect(buffer.replayDeadLetter(page.items[0].id)).toBe(true);
    expect(buffer.stats()).toMatchObject({ queued: 1, deadLetters: 0 });

    await buffer.drainOnce(2_000);
    expect(buffer.deleteDeadLetter(buffer.deadLetterPage().items[0].id)).toBe(true);
    expect(buffer.stats().deadLetters).toBe(0);
  });
});

function stateStore(): IngestDeliveryStateStore & { state: IngestDeliveryState } {
  return {
    state: { version: 1, queue: [], deadLetters: [] },
    load() {
      return structuredClone(this.state);
    },
    save(state) {
      this.state = structuredClone(state);
    }
  };
}
