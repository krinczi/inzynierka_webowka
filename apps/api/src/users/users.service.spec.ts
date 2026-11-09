import { ConflictException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import { MockDataStore } from '../common/store/mock-data.store';
import { SystemRole } from '../common/types';
import { UsersService } from './users.service';

describe('UsersService', () => {
  it('creates a one-time invitation while storing only its hash', async () => {
    const store = new MockDataStore();
    await store.ready();
    const admin = store.users.find((user) => user.systemRole === SystemRole.SystemAdmin)!;
    const service = new UsersService(store);

    const invitation = await service.createInvitation(
      { name: 'Nowy użytkownik', email: 'NEW.USER@example.invalid' },
      { sub: admin.id, email: admin.email, systemRole: admin.systemRole }
    );

    expect(invitation).toMatchObject({
      email: 'new.user@example.invalid',
      token: expect.stringMatching(/^INV-/),
      expiresAt: expect.any(String)
    });
    expect(store.userInvitations[0]).toMatchObject({
      email: 'new.user@example.invalid',
      tokenHash: expect.stringMatching(/^[a-f0-9]{64}$/),
      consumedAt: null,
      revokedAt: null
    });
    expect(store.userInvitations[0]).not.toHaveProperty('token');
  });

  it('does not invite an email that already has an account', async () => {
    const store = new MockDataStore();
    await store.ready();
    const admin = store.users.find((user) => user.systemRole === SystemRole.SystemAdmin)!;
    const service = new UsersService(store);

    await expect(
      service.createInvitation(
        { name: admin.name, email: admin.email },
        { sub: admin.id, email: admin.email, systemRole: admin.systemRole }
      )
    ).rejects.toBeInstanceOf(ConflictException);
  });
});
