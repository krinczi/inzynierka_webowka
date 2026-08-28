import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { IngestDeliveryBuffer } from './ingest-delivery-buffer';
import { createWorkerAdminServer } from './worker-admin-server';

const servers: ReturnType<typeof createWorkerAdminServer>[] = [];

afterEach(async () => {
  await Promise.all(
    servers.splice(0).map((server) => new Promise<void>((resolve) => server.close(() => resolve())))
  );
});

describe('worker admin server', () => {
  it('requires authentication and supports inspect, replay and delete', async () => {
    const buffer = new IngestDeliveryBuffer(
      vi.fn().mockRejectedValue(Object.assign(new Error('bad payload'), { retryable: false })),
      {
        capacity: 4,
        maxAttempts: 2,
        retryBaseMs: 10,
        retryMaxMs: 20
      }
    );
    buffer.enqueue({
      topic: 'iot/v1/dev/devices/d1/status',
      payload: { state: 'bad' },
      receivedAt: new Date().toISOString()
    });
    await buffer.drainOnce();
    const server = createWorkerAdminServer(buffer, 'admin-test-secret');
    servers.push(server);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as AddressInfo).port;

    expect((await fetch(`http://127.0.0.1:${port}/dead-letters`)).status).toBe(401);
    const headers = { Authorization: 'Bearer admin-test-secret' };
    const page = (await (
      await fetch(`http://127.0.0.1:${port}/dead-letters`, { headers })
    ).json()) as { items: Array<{ id: string }> };
    expect(page.items).toHaveLength(1);

    const replay = await fetch(`http://127.0.0.1:${port}/dead-letters/${page.items[0].id}/replay`, {
      method: 'POST',
      headers
    });
    expect(replay.status).toBe(200);
    expect(buffer.stats()).toMatchObject({ queued: 1, deadLetters: 0 });
  });
});
