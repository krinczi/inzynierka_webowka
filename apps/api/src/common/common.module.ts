import { Global, Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { JwtAuthGuard } from './guards/jwt-auth.guard';
import { RolesGuard } from './guards/roles.guard';
import { PrismaService } from './prisma/prisma.service';
import { MockDataStore } from './store/mock-data.store';

@Global()
@Module({
  imports: [JwtModule.register({})],
  providers: [MockDataStore, PrismaService, JwtAuthGuard, RolesGuard],
  exports: [MockDataStore, PrismaService, JwtAuthGuard, RolesGuard, JwtModule]
})
export class CommonModule {}
