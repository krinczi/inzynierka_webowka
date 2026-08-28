import { afterEach, describe, expect, it, vi } from 'vitest';
import { WorkerAdminService } from './worker-admin.service';

describe('WorkerAdminService', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it('uses the protected worker endpoint and clamps pagination', async () => {
    vi.stubEnv('WORKER_ADMIN_URL', 'http://worker:3101');
    vi.stubEnv('WORKER_ADMIN_SECRET', 'worker-secret');
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: vi.fn().mockResolvedValue({ items: [], total: 0 })
    });
    vi.stubGlobal('fetch', fetchMock);
    const service = new WorkerAdminService();

    await service.listDeadLetters('-1', '1000');

    expect(fetchMock).toHaveBeenCalledWith(
      'http://worker:3101/dead-letters?offset=0&limit=100',
      expect.objectContaining({
        headers: { Authorization: 'Bearer worker-secret' }
      })
    );
  });
});
