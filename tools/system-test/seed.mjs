import { PrismaClient, SystemRole } from '@prisma/client';
import argon2 from 'argon2';
import process from 'node:process';

const prisma = new PrismaClient();
const password = process.env.SYSTEM_TEST_PASSWORD ?? 'System-test-Password-123!';

try {
  await prisma.user.upsert({
    where: { email: 'system-test@example.invalid' },
    create: {
      id: 'system-test-admin',
      email: 'system-test@example.invalid',
      name: 'System Test Administrator',
      passwordHash: await argon2.hash(password),
      systemRole: SystemRole.SYSTEM_ADMIN
    },
    update: {
      passwordHash: await argon2.hash(password),
      systemRole: SystemRole.SYSTEM_ADMIN
    }
  });
  console.log('System-test administrator is ready.');
} finally {
  await prisma.$disconnect();
}
