import { JwtService } from '@nestjs/jwt';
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
