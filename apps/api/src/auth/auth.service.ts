import {
  ConflictException,
  ForbiddenException,
  Injectable,
  UnauthorizedException
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import * as argon2 from 'argon2';
import { createHash, randomUUID } from 'node:crypto';
import { PrismaService } from '../common/prisma/prisma.service';
import { MockDataStore } from '../common/store/mock-data.store';
import { SessionUser, SystemRole, UserInvitationRecord, UserRecord } from '../common/types';
import { LoginDto } from './dto/login.dto';
import { RegisterDto } from './dto/register.dto';
import { isPublicRegistrationEnabled } from './auth-policy';
import { jwtAccessSecret, jwtRefreshSecret } from './jwt-secrets';

interface SessionResult {
  accessToken: string;
  refreshToken: string;
  user: Omit<UserRecord, 'passwordHash' | 'refreshTokenHash'>;
}

interface StoredAuthSession {
  id: string;
  userId: string;
  refreshTokenHash: string;
  expiresAt: Date;
  revokedAt: Date | null;
}

const REFRESH_SESSION_MS = 7 * 24 * 60 * 60 * 1000;

@Injectable()
export class AuthService {
  private readonly memorySessions = new Map<string, StoredAuthSession>();

  constructor(
    private readonly store: MockDataStore,
    private readonly jwtService: JwtService,
    private readonly prisma?: PrismaService
  ) {}

  async register(dto: RegisterDto): Promise<SessionResult> {
    await this.store.ready();
    const email = dto.email.toLowerCase();
    const invitation = dto.invitationToken
      ? await this.findValidInvitation(dto.invitationToken, email)
      : null;
    if (!isPublicRegistrationEnabled() && !invitation) {
      throw new ForbiddenException('Rejestracja wymaga ważnego zaproszenia od administratora.');
    }
    if (dto.invitationToken && !invitation) {
      throw new ForbiddenException('Zaproszenie jest nieprawidłowe, wygasło albo zostało użyte.');
    }
    const existing = this.store.users.find((user) => user.email === email);

    if (existing) {
      throw new ConflictException('Użytkownik z takim adresem e-mail już istnieje.');
    }

    const user: UserRecord = {
      id: randomUUID(),
      email,
      name: dto.name,
      passwordHash: await argon2.hash(dto.password),
      systemRole: SystemRole.User,
      createdAt: new Date().toISOString()
    };

    this.store.users.push(user);
    await this.persistUser(user);
    if (invitation) {
      await this.consumeInvitation(invitation);
    }
    return this.issueSession(user);
  }

  private async findValidInvitation(rawToken: string, email: string) {
    const tokenHash = createHash('sha256').update(rawToken.trim(), 'utf8').digest('hex');
    let invitation: UserInvitationRecord | null = null;

    if (this.prisma?.shouldUsePrisma()) {
      const persisted = await this.prisma.userInvitation.findUnique({ where: { tokenHash } });
      if (persisted) {
        invitation = {
          id: persisted.id,
          email: persisted.email,
          name: persisted.name,
          tokenHash: persisted.tokenHash,
          expiresAt: persisted.expiresAt.toISOString(),
          consumedAt: persisted.consumedAt?.toISOString() ?? null,
          revokedAt: persisted.revokedAt?.toISOString() ?? null,
          createdByUserId: persisted.createdByUserId,
          createdAt: persisted.createdAt.toISOString()
        };
      }
    } else {
      invitation =
        this.store.userInvitations.find((entry) => entry.tokenHash === tokenHash) ?? null;
    }

    if (
      !invitation ||
      invitation.email !== email ||
      invitation.consumedAt ||
      invitation.revokedAt ||
      Date.parse(invitation.expiresAt) <= Date.now()
    ) {
      return null;
    }
    return invitation;
  }

  private async consumeInvitation(invitation: UserInvitationRecord) {
    const consumedAt = new Date();
    const memoryInvitation = this.store.userInvitations.find((entry) => entry.id === invitation.id);
    if (memoryInvitation) {
      memoryInvitation.consumedAt = consumedAt.toISOString();
    }
    if (this.prisma?.shouldUsePrisma()) {
      await this.prisma.userInvitation.updateMany({
        where: { id: invitation.id, consumedAt: null, revokedAt: null },
        data: { consumedAt }
      });
    }
  }

  async login(dto: LoginDto): Promise<SessionResult> {
    await this.store.ready();
    const user = this.store.users.find((entry) => entry.email === dto.email.toLowerCase());
    const validPassword = user ? await argon2.verify(user.passwordHash, dto.password) : false;

    if (!user || !validPassword) {
      throw new UnauthorizedException('Niepoprawny e-mail albo hasło.');
    }

    return this.issueSession(user);
  }

  async refresh(refreshToken: string | undefined): Promise<SessionResult> {
    await this.store.ready();

    if (!refreshToken) {
      throw new UnauthorizedException('Brak refresh tokenu.');
    }

    let payload: SessionUser;
    try {
      payload = await this.jwtService.verifyAsync<SessionUser>(refreshToken, {
        secret: jwtRefreshSecret()
      });
    } catch {
      throw new UnauthorizedException('Refresh token jest niepoprawny albo wygasł.');
    }

    const user = this.store.users.find((entry) => entry.id === payload.sub);
    const session = payload.sid ? await this.findSession(payload.sid) : null;
    const matchesStoredToken =
      user &&
      session &&
      session.userId === user.id &&
      !session.revokedAt &&
      session.expiresAt.getTime() > Date.now() &&
      (await argon2.verify(session.refreshTokenHash, refreshToken));

    if (!user || !matchesStoredToken) {
      throw new UnauthorizedException('Sesja została unieważniona.');
    }

    return this.issueSession(user, session.id);
  }

  async logout(userId: string, sessionId?: string) {
    await this.store.ready();
    if (sessionId) {
      await this.revokeSession(userId, sessionId);
      return;
    }

    // Compatibility path for tokens issued before per-session refresh tokens.
    const user = this.store.users.find((entry) => entry.id === userId);
    if (user?.refreshTokenHash) {
      user.refreshTokenHash = undefined;
      await this.persistUser(user);
    }
  }

  async getMe(userId: string) {
    await this.store.ready();
    const user = this.store.users.find((entry) => entry.id === userId);
    if (!user) {
      throw new UnauthorizedException('Użytkownik nie istnieje.');
    }

    return this.publicUser(user);
  }

  private async issueSession(
    user: UserRecord,
    sessionId: string = randomUUID()
  ): Promise<SessionResult> {
    const payload: SessionUser = {
      sub: user.id,
      email: user.email,
      systemRole: user.systemRole,
      sid: sessionId
    };
    const [accessToken, refreshToken] = await Promise.all([
      this.jwtService.signAsync(payload, {
        secret: jwtAccessSecret(),
        expiresIn: '15m'
      }),
      this.jwtService.signAsync(payload, {
        secret: jwtRefreshSecret(),
        expiresIn: '7d'
      })
    ]);

    await this.persistSession({
      id: sessionId,
      userId: user.id,
      refreshTokenHash: await argon2.hash(refreshToken),
      expiresAt: new Date(Date.now() + REFRESH_SESSION_MS),
      revokedAt: null
    });

    return {
      accessToken,
      refreshToken,
      user: this.publicUser(user)
    };
  }

  private async findSession(sessionId: string): Promise<StoredAuthSession | null> {
    if (!this.prisma?.shouldUsePrisma()) {
      return this.memorySessions.get(sessionId) ?? null;
    }

    return this.prisma.authSession.findUnique({ where: { id: sessionId } });
  }

  private async persistSession(session: StoredAuthSession) {
    if (!this.prisma?.shouldUsePrisma()) {
      this.memorySessions.set(session.id, { ...session });
      return;
    }

    await this.prisma.authSession.upsert({
      where: { id: session.id },
      create: {
        id: session.id,
        userId: session.userId,
        refreshTokenHash: session.refreshTokenHash,
        expiresAt: session.expiresAt,
        lastUsedAt: new Date(),
        revokedAt: null
      },
      update: {
        refreshTokenHash: session.refreshTokenHash,
        expiresAt: session.expiresAt,
        lastUsedAt: new Date(),
        revokedAt: null
      }
    });
  }

  private async revokeSession(userId: string, sessionId: string) {
    if (!this.prisma?.shouldUsePrisma()) {
      const session = this.memorySessions.get(sessionId);
      if (session?.userId === userId) {
        session.revokedAt = new Date();
      }
      return;
    }

    await this.prisma.authSession.updateMany({
      where: { id: sessionId, userId, revokedAt: null },
      data: { revokedAt: new Date() }
    });
  }

  private publicUser(user: UserRecord) {
    return {
      id: user.id,
      email: user.email,
      name: user.name,
      systemRole: user.systemRole,
      createdAt: user.createdAt
    };
  }

  private async persistUser(user: UserRecord) {
    if (!this.prisma?.shouldUsePrisma()) {
      return;
    }

    await this.prisma.user.upsert({
      where: { id: user.id },
      create: {
        id: user.id,
        email: user.email,
        name: user.name,
        passwordHash: user.passwordHash,
        refreshTokenHash: user.refreshTokenHash ?? null,
        systemRole: user.systemRole,
        createdAt: new Date(user.createdAt)
      },
      update: {
        email: user.email,
        name: user.name,
        passwordHash: user.passwordHash,
        refreshTokenHash: user.refreshTokenHash ?? null,
        systemRole: user.systemRole
      }
    });
  }
}
