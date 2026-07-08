import { describe, expect, it } from 'vitest';
import { MockDataStore } from '../common/store/mock-data.store';
import { SystemRole } from '../common/types';
import { DevicesService } from './devices.service';

describe('DevicesService', () => {
  it('returns devices available for a regular user', async () => {
    const store = new MockDataStore();
    await store.ready();
    const operator = store.users.find((user) => user.email === 'operator@example.com');
    const service = new DevicesService(store);

    const devices = await service.list({
      sub: operator!.id,
      email: operator!.email,
      systemRole: SystemRole.User
    });

    expect(devices).toHaveLength(1);
    expect(devices[0].deviceId).toBe('stm32h753-prod-001');
  });
});
