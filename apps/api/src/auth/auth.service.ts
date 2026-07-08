import { ConflictException, Injectable, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import * as argon2 from 'argon2';
import { randomUUID } from 'node:crypto';
import { MockDataStore } from '../common/store/mock-data.store';
import { SessionUser, SystemRole, UserRecord } from '../common/types';
import { LoginDto } from './dto/login.dto';
import { RegisterDto } from './dto/register.dto';
import { jwtAccessSecret, jwtRefreshSecret } from './jwt-secrets';

interface SessionResult {
  accessToken: string;
  refreshToken: string;
  user: Omit<UserRecord, 'passwordHash' | 'refreshTokenHash'>;
}

@Injectable()
export class AuthService {
  constructor(
    private readonly store: MockDataStore,
    private readonly jwtService: JwtService
  ) {}

  async register(dto: RegisterDto): Promise<SessionResult> {
    await this.store.ready();
    const email = dto.email.toLowerCase();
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
    return this.issueSession(user);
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
    const matchesStoredToken =
      user?.refreshTokenHash && (await argon2.verify(user.refreshTokenHash, refreshToken));

    if (!user || !matchesStoredToken) {
      throw new UnauthorizedException('Sesja została unieważniona.');
    }

    return this.issueSession(user);
  }

  async logout(userId: string) {
    await this.store.ready();
    const user = this.store.users.find((entry) => entry.id === userId);
    if (user) {
      user.refreshTokenHash = undefined;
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

  private async issueSession(user: UserRecord): Promise<SessionResult> {
    const payload: SessionUser = {
      sub: user.id,
      email: user.email,
      systemRole: user.systemRole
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

    user.refreshTokenHash = await argon2.hash(refreshToken);

    return {
      accessToken,
      refreshToken,
      user: this.publicUser(user)
    };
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
}
