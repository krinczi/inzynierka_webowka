import { ConflictException, Injectable, Optional } from '@nestjs/common';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { PrismaService } from '../common/prisma/prisma.service';
import { MockDataStore } from '../common/store/mock-data.store';
import { SessionUser, UserInvitationRecord } from '../common/types';
import { CreateUserInvitationDto } from './dto/create-user-invitation.dto';

const INVITATION_TTL_MS = 24 * 60 * 60_000;

@Injectable()
export class UsersService {
  constructor(
    private readonly store: MockDataStore,
    @Optional() private readonly prisma?: PrismaService
  ) {}

  async list() {
    await this.store.ready();
    return this.store.users.map((user) => ({
      id: user.id,
      email: user.email,
      name: user.name,
      systemRole: user.systemRole,
      createdAt: user.createdAt
    }));
  }

  async createInvitation(dto: CreateUserInvitationDto, actor: SessionUser) {
    await this.store.ready();
    const email = dto.email.trim().toLowerCase();
    if (this.store.users.some((user) => user.email === email)) {
      throw new ConflictException('Konto z takim adresem e-mail już istnieje.');
    }

    const now = new Date();
    const rawToken = `INV-${randomBytes(24).toString('base64url')}`;
    const record: UserInvitationRecord = {
      id: randomUUID(),
      email,
      name: dto.name.trim(),
      tokenHash: this.hashToken(rawToken),
      expiresAt: new Date(now.getTime() + INVITATION_TTL_MS).toISOString(),
      consumedAt: null,
      revokedAt: null,
      createdByUserId: actor.sub,
      createdAt: now.toISOString()
    };

    for (const invitation of this.store.userInvitations) {
      if (invitation.email === email && !invitation.consumedAt && !invitation.revokedAt) {
        invitation.revokedAt = now.toISOString();
      }
    }
    this.store.userInvitations.push(record);

    if (this.prisma?.shouldUsePrisma()) {
      await this.prisma.userInvitation.updateMany({
        where: { email, consumedAt: null, revokedAt: null },
        data: { revokedAt: now }
      });
      await this.prisma.userInvitation.create({
        data: {
          id: record.id,
          email: record.email,
          name: record.name,
          tokenHash: record.tokenHash,
          expiresAt: new Date(record.expiresAt),
          createdByUserId: actor.sub,
          createdAt: now
        }
      });
    }

    return {
      id: record.id,
      email: record.email,
      name: record.name,
      expiresAt: record.expiresAt,
      token: rawToken
    };
  }

  private hashToken(token: string) {
    return createHash('sha256').update(token.trim(), 'utf8').digest('hex');
  }
}
