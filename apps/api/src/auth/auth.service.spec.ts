import { JwtService } from '@nestjs/jwt';
import { createHash } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { PrismaService } from '../common/prisma/prisma.service';
import { MockDataStore } from '../common/store/mock-data.store';
import { AuthService } from './auth.service';

describe('AuthService persistence', () => {
  it('persists a registered user together with an independent auth session', async () => {
    const store = new MockDataStore();
    const jwt = {
      signAsync: vi
        .fn()
        .mockResolvedValueOnce('access-token')
        .mockResolvedValueOnce('refresh-token')
    } as unknown as JwtService;
    const prisma = {
      shouldUsePrisma: vi.fn().mockReturnValue(true),
      user: { upsert: vi.fn().mockResolvedValue(undefined) },
      authSession: { upsert: vi.fn().mockResolvedValue(undefined) }
    } as unknown as PrismaService;
    const service = new AuthService(store, jwt, prisma);

    const session = await service.register({
      name: 'Nowy operator',
      email: 'new.operator@example.invalid',
      password: 'Strong-password-123!'
    });

    expect(session.accessToken).toBe('access-token');
    expect(prisma.user.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({
          email: 'new.operator@example.invalid'
        })
      })
    );
    expect(prisma.authSession.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({
          userId: expect.any(String),
          refreshTokenHash: expect.any(String)
        })
      })
    );
  });

  it('keeps sessions from two browsers independent', async () => {
    const store = new MockDataStore();
    await store.ready();
    const jwt = new JwtService();
    const service = new AuthService(store, jwt);
    const credentials = { email: 'admin@example.com', password: 'admin123' };

    const first = await service.login(credentials);
    const second = await service.login(credentials);
    const refreshedFirst = await service.refresh(first.refreshToken);
    await service.logout(store.users[0].id, decodeSessionId(jwt, second.refreshToken));

    await expect(service.refresh(refreshedFirst.refreshToken)).resolves.toBeDefined();
    await expect(service.refresh(second.refreshToken)).rejects.toThrow(
      'Sesja została unieważniona.'
    );
  }, 20_000);

  it('allows production registration with a valid one-time administrator invitation', async () => {
    const previousNodeEnv = process.env.NODE_ENV;
    const previousRegistration = process.env.PUBLIC_REGISTRATION_ENABLED;
    const previousAccessSecret = process.env.JWT_ACCESS_SECRET;
    const previousRefreshSecret = process.env.JWT_REFRESH_SECRET;
    process.env.NODE_ENV = 'production';
    process.env.PUBLIC_REGISTRATION_ENABLED = 'false';
    process.env.JWT_ACCESS_SECRET = 'test-access-secret';
    process.env.JWT_REFRESH_SECRET = 'test-refresh-secret';
    try {
      const store = new MockDataStore();
      await store.ready();
      const jwt = new JwtService();
      const service = new AuthService(store, jwt);
      const token = 'INV-valid-registration-token-123456';
      store.userInvitations.push({
        id: 'invitation-1',
        email: 'invited@example.invalid',
        name: 'Zaproszony użytkownik',
        tokenHash: createHash('sha256').update(token, 'utf8').digest('hex'),
        expiresAt: new Date(Date.now() + 60_000).toISOString(),
        consumedAt: null,
        revokedAt: null,
        createdByUserId: store.users[0].id,
        createdAt: new Date().toISOString()
      });

      await expect(
        service.register({
          name: 'Zaproszony użytkownik',
          email: 'invited@example.invalid',
          password: 'Strong-password-123!',
          invitationToken: token
        })
      ).resolves.toMatchObject({
        user: { email: 'invited@example.invalid' }
      });
      expect(store.userInvitations[0].consumedAt).toEqual(expect.any(String));

      await expect(
        service.register({
          name: 'Druga próba',
          email: 'other@example.invalid',
          password: 'Strong-password-123!',
          invitationToken: token
        })
      ).rejects.toThrow('Rejestracja wymaga ważnego zaproszenia');
    } finally {
      if (previousNodeEnv === undefined) {
        delete process.env.NODE_ENV;
      } else {
        process.env.NODE_ENV = previousNodeEnv;
      }
      if (previousRegistration === undefined) {
        delete process.env.PUBLIC_REGISTRATION_ENABLED;
      } else {
        process.env.PUBLIC_REGISTRATION_ENABLED = previousRegistration;
      }
      if (previousAccessSecret === undefined) {
        delete process.env.JWT_ACCESS_SECRET;
      } else {
        process.env.JWT_ACCESS_SECRET = previousAccessSecret;
      }
      if (previousRefreshSecret === undefined) {
        delete process.env.JWT_REFRESH_SECRET;
      } else {
        process.env.JWT_REFRESH_SECRET = previousRefreshSecret;
      }
    }
  });

  it('rejects a refresh token when its server-side browser session has expired', async () => {
    const store = new MockDataStore();
    await store.ready();
    const jwt = new JwtService();
    const service = new AuthService(store, jwt);
    const session = await service.login({ email: 'admin@example.com', password: 'admin123' });
    const sessionId = decodeSessionId(jwt, session.refreshToken);
    const sessions = (
      service as unknown as {
        memorySessions: Map<string, { expiresAt: Date }>;
      }
    ).memorySessions;

    sessions.get(sessionId)!.expiresAt = new Date(Date.now() - 1);

    await expect(service.refresh(session.refreshToken)).rejects.toThrow(
      'Sesja została unieważniona.'
    );
  }, 10_000);
});

function decodeSessionId(jwt: JwtService, token: string) {
  return (jwt.decode(token) as { sid: string }).sid;
}
