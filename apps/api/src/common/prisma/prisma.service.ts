import { Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';

@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit, OnModuleDestroy {
  async onModuleInit() {
    if (this.shouldUsePrisma()) {
      await this.$connect();
    }
  }

  async onModuleDestroy() {
    if (this.shouldUsePrisma()) {
      await this.$disconnect();
    }
  }

  shouldUsePrisma() {
    return ['prisma', 'postgres', 'postgresql', 'database'].includes(
      (process.env.APP_DATA_MODE ?? '').toLowerCase()
    );
  }
}
