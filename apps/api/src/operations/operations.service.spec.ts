import { describe, expect, it, vi } from 'vitest';
import { PrismaService } from '../common/prisma/prisma.service';
import { MockDataStore } from '../common/store/mock-data.store';
import { OperationsService } from './operations.service';

describe('OperationsService', () => {
  it('reports database readiness without exposing connection details', async () => {
    const prisma = {
      shouldUsePrisma: vi.fn().mockReturnValue(true),
      $queryRawUnsafe: vi.fn().mockResolvedValue([{ '?column?': 1 }])
    } as unknown as PrismaService;
    const store = new MockDataStore();
    const service = new OperationsService(prisma, store);

    await expect(service.readiness()).resolves.toEqual({
      status: 'ready',
      dataMode: 'prisma',
      database: 'available'
    });
  });

  it('removes only telemetry and diagnostics older than configured retention', async () => {
    const store = new MockDataStore();
    await store.ready();
    store.diagnosticLogs = [
      {
        id: 'old-log',
        deviceId: 'd1',
        level: 'INFO' as never,
        message: 'old',
        createdAt: '2020-01-01T00:00:00.000Z'
      },
      {
        id: 'new-log',
        deviceId: 'd1',
        level: 'INFO' as never,
        message: 'new',
        createdAt: new Date().toISOString()
      }
    ];
    store.telemetry = [
      {
        id: 'old-t',
        deviceId: 'd1',
        metric: 'temperature',
        value: 1,
        unit: 'C',
        recordedAt: '2020-01-01T00:00:00.000Z'
      },
      {
        id: 'new-t',
        deviceId: 'd1',
        metric: 'temperature',
        value: 2,
        unit: 'C',
        recordedAt: new Date().toISOString()
      }
    ];
    const prisma = {
      shouldUsePrisma: vi.fn().mockReturnValue(false)
    } as unknown as PrismaService;
    const service = new OperationsService(prisma, store);

    const result = await service.runRetention();

    expect(result).toMatchObject({ deletedDiagnostics: 1, deletedTelemetry: 1 });
    expect(store.diagnosticLogs.map((entry) => entry.id)).toEqual(['new-log']);
    expect(store.telemetry.map((entry) => entry.id)).toEqual(['new-t']);
  });
});
