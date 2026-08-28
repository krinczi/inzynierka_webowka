import { describe, expect, it, vi } from 'vitest';
import { PrismaService } from '../prisma/prisma.service';
import {
  ConnectionStatus,
  DeviceAccessRole,
  DeviceLifecycleStatus,
  LogLevel,
  ProvisioningStatus
} from '../types';
import { MockDataStore } from './mock-data.store';

describe('MockDataStore', () => {
  it('hydrates persisted MQTT data once when startup requests run concurrently', async () => {
    const persistedAt = new Date('2026-07-12T12:00:00.000Z');
    const deviceFindMany = vi.fn().mockResolvedValue([
      {
        id: 'persisted-device',
        deviceId: 'stm32-persisted',
        serialNumber: 'STM753-PERSISTED',
        name: 'Persisted STM32',
        status: DeviceLifecycleStatus.Active,
        connectionStatus: ConnectionStatus.Online,
        lastSeenAt: persistedAt,
        firmwareVersion: '1.0.0',
        configurationVersion: 2,
        awsThingName: null,
        awsIotConnected: true,
        debugEnabled: false,
        debugExpiresAt: null,
        debugLogLevel: LogLevel.Info,
        provisioningStatus: ProvisioningStatus.Provisioned,
        currentJobId: null,
        createdAt: persistedAt,
        updatedAt: persistedAt
      }
    ]);
    const telemetryFindMany = vi.fn().mockResolvedValue([
      {
        id: 'persisted-telemetry',
        deviceId: 'persisted-device',
        metric: 'temperature',
        value: 24.5,
        unit: 'degC',
        recordedAt: persistedAt
      }
    ]);
    const prisma = {
      shouldUsePrisma: vi.fn().mockReturnValue(true),
      user: {
        findMany: vi.fn().mockResolvedValue([
          {
            id: 'persisted-admin',
            email: 'persisted@example.com',
            name: 'Persisted Admin',
            passwordHash: 'persisted-hash',
            refreshTokenHash: null,
            systemRole: 'SYSTEM_ADMIN',
            createdAt: persistedAt
          }
        ])
      },
      device: { findMany: deviceFindMany },
      deviceAssignment: {
        findMany: vi.fn().mockResolvedValue([
          {
            userId: 'persisted-admin',
            deviceId: 'persisted-device',
            role: DeviceAccessRole.Owner,
            createdAt: persistedAt
          }
        ])
      },
      telemetry: { findMany: telemetryFindMany },
      event: { findMany: vi.fn().mockResolvedValue([]) },
      eventTransition: { findMany: vi.fn().mockResolvedValue([]) },
      diagnosticLog: { findMany: vi.fn().mockResolvedValue([]) },
      command: { findMany: vi.fn().mockResolvedValue([]) },
      configurationHistory: { findMany: vi.fn().mockResolvedValue([]) },
      job: { findMany: vi.fn().mockResolvedValue([]) },
      jobHistory: { findMany: vi.fn().mockResolvedValue([]) },
      firmware: { findMany: vi.fn().mockResolvedValue([]) },
      provisioningToken: { findMany: vi.fn().mockResolvedValue([]) }
    } as unknown as PrismaService;
    const store = new MockDataStore(prisma);

    await Promise.all([store.ready(), store.ready(), store.ready(), store.ready()]);

    expect(deviceFindMany).toHaveBeenCalledTimes(1);
    expect(telemetryFindMany).toHaveBeenCalledWith({
      orderBy: { recordedAt: 'desc' },
      take: 5_000
    });
    expect(store.devices).toContainEqual(
      expect.objectContaining({
        id: 'persisted-device',
        deviceId: 'stm32-persisted',
        lastSeenAt: persistedAt.toISOString()
      })
    );
    expect(store.devices).toHaveLength(1);
    expect(store.devices.some((device) => device.deviceId === 'stm32h753-prod-001')).toBe(false);
    expect(store.users).toEqual([
      expect.objectContaining({
        id: 'persisted-admin',
        email: 'persisted@example.com'
      })
    ]);
    expect(store.users.some((user) => user.email === 'operator@example.com')).toBe(false);
    expect(store.telemetry).toContainEqual(
      expect.objectContaining({
        id: 'persisted-telemetry',
        deviceId: 'persisted-device',
        value: 24.5
      })
    );
    expect(store.assignments).toContainEqual(
      expect.objectContaining({
        deviceId: 'persisted-device',
        role: DeviceAccessRole.Owner
      })
    );
  });
});
