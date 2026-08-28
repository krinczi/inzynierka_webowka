import { afterEach, describe, expect, it, vi } from 'vitest';
import { PrismaService } from '../common/prisma/prisma.service';
import { MockDataStore } from '../common/store/mock-data.store';
import { ConnectionStatus, CredentialRetirementStatus, CredentialState } from '../common/types';
import { DevicesService } from '../devices/devices.service';
import { OperationsService } from './operations.service';
import { RealtimeGateway } from '../messaging/realtime.gateway';

describe('OperationsService', () => {
  afterEach(() => vi.unstubAllEnvs());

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

  it('expires stale commands from background maintenance without opening device details', async () => {
    const store = new MockDataStore();
    const prisma = {
      shouldUsePrisma: vi.fn().mockReturnValue(false)
    } as unknown as PrismaService;
    const devicesService = {
      expireStaleCommands: vi.fn().mockResolvedValue(2)
    } as unknown as DevicesService;
    const service = new OperationsService(prisma, store, devicesService);

    await expect(service.runCommandMaintenance()).resolves.toEqual({
      expiredCommands: 2,
      skipped: false
    });
    expect(devicesService.expireStaleCommands).toHaveBeenCalledWith();
  });

  it('persists stale devices as offline and publishes the transition once', async () => {
    const store = new MockDataStore();
    const prisma = { shouldUsePrisma: vi.fn().mockReturnValue(false) } as unknown as PrismaService;
    const devicesService = {
      expireStalePresence: vi.fn().mockResolvedValue([
        {
          id: 'd1',
          deviceId: 'stm32-1',
          status: ConnectionStatus.Offline,
          lastSeenAt: '2026-08-26T10:00:00.000Z'
        }
      ])
    } as unknown as DevicesService;
    const realtime = { publish: vi.fn() } as unknown as RealtimeGateway;
    const service = new OperationsService(prisma, store, devicesService, realtime);

    await expect(service.runPresenceSweep(Date.parse('2026-08-26T10:10:00.000Z'))).resolves.toEqual(
      {
        devicesMarkedOffline: 1,
        skipped: false
      }
    );
    expect(realtime.publish).toHaveBeenCalledWith(
      'iot.status',
      expect.objectContaining({
        deviceId: 'stm32-1',
        status: 'OFFLINE',
        source: 'presence-timeout'
      })
    );
  });

  it('requests age-based credential rotation only for an eligible online device', async () => {
    vi.stubEnv('CREDENTIAL_ROTATION_ENABLED', 'true');
    vi.stubEnv('CREDENTIAL_ROTATION_AGE_DAYS', '30');
    const store = new MockDataStore();
    await store.ready();
    const device = store.devices[0];
    device.connectionStatus = ConnectionStatus.Online;
    device.awsIotConnected = true;
    device.credentialState = CredentialState.Provisioned;
    device.credentialStateUpdatedAt = '2025-01-01T00:00:00.000Z';
    device.hardwareUid = '00112233445566778899AABB';
    device.activeCertificateId = 'a'.repeat(64);
    device.previousCertificateId = null;
    device.candidateCertificateId = null;
    const prisma = {
      shouldUsePrisma: vi.fn().mockReturnValue(false)
    } as unknown as PrismaService;
    const devicesService = {
      sendCommand: vi.fn().mockResolvedValue({ commandId: 'automatic-rotation' }),
      retirePreviousCertificate: vi.fn()
    } as unknown as DevicesService;
    const service = new OperationsService(prisma, store, devicesService);

    const result = await service.runCredentialMaintenance(new Date('2026-08-13T00:00:00.000Z'));

    expect(result).toMatchObject({ rotationsRequested: 1, certificatesRetired: 0 });
    expect(devicesService.sendCommand).toHaveBeenCalledWith(
      device.id,
      {
        type: 'credentials.rotate',
        value: { confirm: true, hardwareUid: device.hardwareUid }
      },
      expect.objectContaining({ systemRole: 'SYSTEM_ADMIN' })
    );
  });

  it('retires a validated previous certificate after the configured grace period', async () => {
    vi.stubEnv('CREDENTIAL_RETIREMENT_ENABLED', 'true');
    vi.stubEnv('CREDENTIAL_RETIREMENT_GRACE_MS', '60000');
    const store = new MockDataStore();
    await store.ready();
    const device = store.devices[0];
    device.credentialState = CredentialState.Provisioned;
    device.credentialRetirementStatus = CredentialRetirementStatus.Pending;
    device.credentialRetirementUpdatedAt = '2026-08-12T00:00:00.000Z';
    device.activeCertificateId = 'b'.repeat(64);
    device.previousCertificateId = 'a'.repeat(64);
    const prisma = {
      shouldUsePrisma: vi.fn().mockReturnValue(false)
    } as unknown as PrismaService;
    const devicesService = {
      sendCommand: vi.fn(),
      retirePreviousCertificate: vi.fn().mockResolvedValue({ retired: true })
    } as unknown as DevicesService;
    const service = new OperationsService(prisma, store, devicesService);

    const result = await service.runCredentialMaintenance(new Date('2026-08-13T00:00:00.000Z'));

    expect(result).toMatchObject({ rotationsRequested: 0, certificatesRetired: 1 });
    expect(devicesService.retirePreviousCertificate).toHaveBeenCalledWith(
      device.id,
      {
        confirm: true,
        activeCertificateId: device.activeCertificateId,
        previousCertificateId: device.previousCertificateId
      },
      expect.objectContaining({ systemRole: 'SYSTEM_ADMIN' })
    );
  });
});
