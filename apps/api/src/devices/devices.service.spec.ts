import { BadRequestException, ConflictException, ForbiddenException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { AwsIotService } from '../aws/aws-iot.service';
import { PrismaService } from '../common/prisma/prisma.service';
import { MockDataStore } from '../common/store/mock-data.store';
import {
  CommandStatus,
  ConnectionStatus,
  CredentialRetirementStatus,
  DeviceAccessRole,
  DeviceLifecycleStatus,
  SystemRole
} from '../common/types';
import { DevicesService } from './devices.service';

describe('DevicesService', () => {
  function createAwsIotServiceMock() {
    return {
      publishCommand: vi.fn(),
      retireDeviceCertificate: vi.fn(),
      disableProvisioningIdentity: vi.fn(),
      deactivateDeviceCertificate: vi.fn(),
      enableProvisioningIdentity: vi.fn()
    } as unknown as AwsIotService;
  }

  function createPrismaMock() {
    return {
      shouldUsePrisma: vi.fn().mockReturnValue(true),
      device: { upsert: vi.fn() },
      command: { upsert: vi.fn() },
      event: { upsert: vi.fn() }
    } as unknown as PrismaService;
  }

  it('returns devices available for a regular user', async () => {
    const store = new MockDataStore();
    await store.ready();
    const operator = store.users.find((user) => user.email === 'operator@example.com');
    const service = new DevicesService(store, createAwsIotServiceMock());

    const devices = await service.list({
      sub: operator!.id,
      email: operator!.email,
      systemRole: SystemRole.User
    });

    expect(devices).toHaveLength(1);
    expect(devices[0].deviceId).toBe('stm32h753-prod-001');
  });

  it('reports a device offline and rejects commands when its last contact is stale', async () => {
    const store = new MockDataStore();
    await store.ready();
    const admin = store.users.find((user) => user.email === 'admin@example.com')!;
    const device = store.devices.find((entry) => entry.deviceId === 'stm32h753-prod-001')!;
    device.connectionStatus = ConnectionStatus.Online;
    device.awsIotConnected = true;
    device.lastSeenAt = new Date(Date.now() - 10 * 60_000).toISOString();
    const awsIotService = createAwsIotServiceMock();
    const service = new DevicesService(store, awsIotService);

    const devices = await service.list({
      sub: admin.id,
      email: admin.email,
      systemRole: SystemRole.SystemAdmin
    });

    expect(devices.find((entry) => entry.id === device.id)).toMatchObject({
      connectionStatus: ConnectionStatus.Offline,
      awsIotConnected: false
    });
    await expect(
      service.sendCommand(
        device.id,
        { type: 'set_led', value: true },
        { sub: admin.id, email: admin.email, systemRole: SystemRole.SystemAdmin }
      )
    ).rejects.toThrow('Urządzenie nie ma świeżego połączenia');
    expect(awsIotService.publishCommand).not.toHaveBeenCalled();
  });

  it('persists an offline transition once when the presence timeout expires', async () => {
    const store = new MockDataStore();
    await store.ready();
    const device = store.devices.find((entry) => entry.deviceId === 'stm32h753-prod-001')!;
    const now = Date.parse('2026-08-26T12:10:00.000Z');
    device.connectionStatus = ConnectionStatus.Online;
    device.awsIotConnected = true;
    device.lastSeenAt = '2026-08-26T12:00:00.000Z';
    const prisma = createPrismaMock();
    const service = new DevicesService(store, createAwsIotServiceMock(), prisma);

    await expect(service.expireStalePresence(now)).resolves.toHaveLength(1);
    expect(device).toMatchObject({
      connectionStatus: ConnectionStatus.Offline,
      awsIotConnected: false,
      updatedAt: '2026-08-26T12:10:00.000Z'
    });
    expect(prisma.device.upsert).toHaveBeenCalledTimes(1);
    await expect(service.expireStalePresence(now + 15_000)).resolves.toHaveLength(0);
    expect(prisma.device.upsert).toHaveBeenCalledTimes(1);
  });

  it('adapts the online timeout to the reported telemetry and MQTT cadence', async () => {
    const store = new MockDataStore();
    await store.ready();
    const admin = store.users.find((user) => user.email === 'admin@example.com')!;
    const device = store.devices.find((entry) => entry.deviceId === 'stm32h753-prod-001')!;
    device.connectionStatus = ConnectionStatus.Online;
    device.awsIotConnected = true;
    device.configuration.reported.telemetry.frequencySeconds = 300;
    device.configuration.reported.network.mqttKeepAliveSeconds = 60;
    device.lastSeenAt = new Date(Date.now() - 5 * 60_000).toISOString();
    const service = new DevicesService(store, createAwsIotServiceMock());

    const devices = await service.list({
      sub: admin.id,
      email: admin.email,
      systemRole: SystemRole.SystemAdmin
    });

    expect(devices.find((entry) => entry.id === device.id)).toMatchObject({
      connectionStatus: ConnectionStatus.Online,
      awsIotConnected: true
    });
  });

  it('marks commands without an STM32 acknowledgement as failed after the timeout', async () => {
    const store = new MockDataStore();
    await store.ready();
    const admin = store.users.find((user) => user.email === 'admin@example.com')!;
    const device = store.devices.find((entry) => entry.deviceId === 'stm32h753-prod-001')!;
    const prisma = createPrismaMock();
    const service = new DevicesService(store, createAwsIotServiceMock(), prisma);
    const commandId = 'cmd-stale-test';

    store.commands.push({
      id: 'command-stale-test',
      commandId,
      deviceId: device.id,
      type: 'interaction.status',
      value: true,
      topic: `iot/v1/dev/devices/${device.deviceId}/cmd`,
      sentToAws: true,
      status: CommandStatus.Sent,
      requestedByUserId: admin.id,
      requestedAt: new Date(Date.now() - 61_000).toISOString()
    });

    const details = await service.details(device.id, {
      sub: admin.id,
      email: admin.email,
      systemRole: SystemRole.SystemAdmin
    });

    expect(details.recentCommands.find((command) => command.commandId === commandId)).toMatchObject(
      {
        status: CommandStatus.Failed,
        resultMessage: 'Brak potwierdzenia STM32 w czasie 60 s.'
      }
    );
    expect(store.events).toContainEqual(
      expect.objectContaining({
        id: 'command-stale-test:timeout',
        code: 'COMMAND_TIMEOUT',
        deviceId: device.id
      })
    );
    expect(prisma.command.upsert).toHaveBeenCalled();
    expect(prisma.event.upsert).toHaveBeenCalled();
  });

  it('releases a pending ownership claim when the STM32 provisioning command times out', async () => {
    const store = new MockDataStore();
    await store.ready();
    const admin = store.users.find((user) => user.email === 'admin@example.com')!;
    const device = store.devices.find((entry) => entry.deviceId === 'stm32h753-prod-001')!;
    store.assignments = store.assignments.filter((assignment) => assignment.deviceId !== device.id);
    store.commands.push({
      id: 'command-provisioning-timeout',
      commandId: 'cmd-provisioning-timeout',
      deviceId: device.id,
      type: 'provisioning.apply',
      value: { hardwareUid: '00112233445566778899AABB' },
      topic: `iot/v1/dev/devices/${device.deviceId}/cmd`,
      sentToAws: true,
      status: CommandStatus.Sent,
      requestedByUserId: admin.id,
      requestedAt: new Date(Date.now() - 61_000).toISOString()
    });
    store.provisioningTokens.push({
      id: 'token-provisioning-timeout',
      deviceId: device.id,
      tokenHash: 'c'.repeat(64),
      tokenHint: 'ACT-…WAIT',
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
      maxAttempts: 5,
      attempts: 1,
      lastAttemptAt: new Date(Date.now() - 61_000).toISOString(),
      nextAttemptAt: null,
      activationCommandId: 'cmd-provisioning-timeout',
      activationStartedAt: new Date(Date.now() - 61_000).toISOString(),
      activationHardwareUid: '00112233445566778899AABB',
      claimedByUserId: admin.id,
      consumedAt: null,
      revokedAt: null,
      revokedByUserId: null,
      revocationCommandId: null,
      revocationStartedAt: null,
      revocationCompletedAt: null,
      createdByUserId: admin.id,
      createdAt: new Date(Date.now() - 120_000).toISOString()
    });
    const service = new DevicesService(store, createAwsIotServiceMock());

    await expect(service.expireStaleCommands(device.id)).resolves.toBe(1);
    expect(store.provisioningTokens[0]).toMatchObject({
      activationCommandId: null,
      activationStartedAt: null,
      claimedByUserId: null,
      nextAttemptAt: expect.any(String)
    });
    expect(device.provisioningStatus).toBe('FAILED');
  });

  it('rejects setting DECOMMISSIONED through the generic device update', async () => {
    const store = new MockDataStore();
    await store.ready();
    const admin = store.users.find((user) => user.email === 'admin@example.com')!;
    const device = store.devices.find((entry) => entry.deviceId === 'stm32h753-prod-001')!;
    const service = new DevicesService(store, createAwsIotServiceMock());

    await expect(
      service.update(
        device.id,
        { status: DeviceLifecycleStatus.Decommissioned },
        {
          sub: admin.id,
          email: admin.email,
          systemRole: SystemRole.SystemAdmin
        }
      )
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('preserves existing fields during a partial device update', async () => {
    const store = new MockDataStore();
    await store.ready();
    const admin = store.users.find((user) => user.email === 'admin@example.com')!;
    const device = store.devices.find((entry) => entry.deviceId === 'stm32h753-prod-001')!;
    const original = {
      name: device.name,
      status: device.status,
      connectionStatus: device.connectionStatus,
      provisioningStatus: device.provisioningStatus,
      firmwareVersion: device.firmwareVersion
    };
    const prisma = createPrismaMock();
    const service = new DevicesService(store, createAwsIotServiceMock(), prisma);

    await service.update(
      device.id,
      {
        name: 'Nowa nazwa urządzenia'
      },
      { sub: admin.id, email: admin.email, systemRole: SystemRole.SystemAdmin }
    );

    const updated = { ...original, name: 'Nowa nazwa urządzenia' };
    expect(device).toMatchObject(updated);
    expect(prisma.device.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining(updated),
        update: expect.objectContaining(updated)
      })
    );
  });

  it('publishes a device command and stores command history', async () => {
    const store = new MockDataStore();
    await store.ready();
    const admin = store.users.find((user) => user.email === 'admin@example.com')!;
    const device = store.devices.find((entry) => entry.deviceId === 'stm32h753-prod-001')!;
    const awsIotService = {
      publishCommand: vi.fn().mockResolvedValue({
        sentToAws: true,
        topic: `iot/v1/dev/devices/${device.deviceId}/cmd`,
        payload: { type: 'set_led', value: true }
      })
    } as unknown as AwsIotService;
    const prisma = createPrismaMock();
    const service = new DevicesService(store, awsIotService, prisma);

    const result = await service.sendCommand(
      device.id,
      { type: 'set_led', value: true, commandId: 'cmd-test-1' },
      {
        sub: admin.id,
        email: admin.email,
        systemRole: SystemRole.SystemAdmin
      }
    );

    expect(awsIotService.publishCommand).toHaveBeenCalledWith(
      device.deviceId,
      expect.objectContaining({
        commandId: 'cmd-test-1',
        type: 'set_led',
        value: true
      })
    );
    expect(result).toMatchObject({
      commandId: 'cmd-test-1',
      deviceId: device.deviceId,
      sentToAws: true,
      topic: `iot/v1/dev/devices/${device.deviceId}/cmd`
    });
    expect(store.commands).toEqual([
      expect.objectContaining({
        commandId: 'cmd-test-1',
        deviceId: device.id,
        type: 'set_led',
        value: true,
        sentToAws: true,
        status: 'SENT'
      })
    ]);
    expect(store.events).toContainEqual(
      expect.objectContaining({
        deviceId: device.id,
        code: 'COMMAND_SENT'
      })
    );
    expect(prisma.command.upsert).toHaveBeenCalledWith(
      expect.objectContaining({ where: { commandId: 'cmd-test-1' } })
    );
    expect(prisma.event.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({ deviceId: device.id, code: 'COMMAND_SENT' })
      })
    );
  });

  it('publishes a validated interaction start command', async () => {
    const store = new MockDataStore();
    await store.ready();
    const admin = store.users.find((user) => user.email === 'admin@example.com')!;
    const device = store.devices.find((entry) => entry.deviceId === 'stm32h753-prod-001')!;
    const awsIotService = {
      publishCommand: vi.fn().mockResolvedValue({
        sentToAws: true,
        topic: `iot/v1/dev/devices/${device.deviceId}/cmd`
      })
    } as unknown as AwsIotService;
    const service = new DevicesService(store, awsIotService);
    await service.sendCommand(
      device.id,
      {
        type: 'interaction.start',
        value: { durationSeconds: 300 },
        commandId: 'interaction-test-1'
      },
      {
        sub: admin.id,
        email: admin.email,
        systemRole: SystemRole.SystemAdmin
      }
    );

    expect(awsIotService.publishCommand).toHaveBeenCalledWith(
      device.deviceId,
      expect.objectContaining({
        commandId: 'interaction-test-1',
        type: 'interaction.start',
        value: { durationSeconds: 300 }
      })
    );
    expect(store.commands).toContainEqual(
      expect.objectContaining({
        commandId: 'interaction-test-1',
        type: 'interaction.start',
        value: { durationSeconds: 300 }
      })
    );
  });

  it('rejects an invalid interaction duration before publishing', async () => {
    const store = new MockDataStore();
    await store.ready();
    const admin = store.users.find((user) => user.email === 'admin@example.com')!;
    const device = store.devices.find((entry) => entry.deviceId === 'stm32h753-prod-001')!;
    const awsIotService = createAwsIotServiceMock();
    const service = new DevicesService(store, awsIotService);

    await expect(
      service.sendCommand(
        device.id,
        { type: 'interaction.start', value: { durationSeconds: 10 } },
        {
          sub: admin.id,
          email: admin.email,
          systemRole: SystemRole.SystemAdmin
        }
      )
    ).rejects.toBeInstanceOf(BadRequestException);

    expect(awsIotService.publishCommand).not.toHaveBeenCalled();
  });

  it('publishes a validated provisioning command with a normalized hardware UID', async () => {
    const store = new MockDataStore();
    await store.ready();
    const admin = store.users.find((user) => user.email === 'admin@example.com')!;
    const device = store.devices.find((entry) => entry.deviceId === 'stm32h753-prod-001')!;
    const awsIotService = {
      publishCommand: vi.fn().mockResolvedValue({
        sentToAws: true,
        topic: `iot/v1/dev/devices/${device.deviceId}/cmd`
      })
    } as unknown as AwsIotService;
    const service = new DevicesService(store, awsIotService);

    await service.sendCommand(
      device.id,
      {
        type: 'provisioning.apply',
        value: {
          activationId: 'activation-test-1',
          hardwareUid: '00112233445566778899aabb'
        },
        commandId: 'provisioning-test-1'
      },
      {
        sub: admin.id,
        email: admin.email,
        systemRole: SystemRole.SystemAdmin
      }
    );

    expect(awsIotService.publishCommand).toHaveBeenCalledWith(
      device.deviceId,
      expect.objectContaining({
        commandId: 'provisioning-test-1',
        type: 'provisioning.apply',
        value: {
          activationId: 'activation-test-1',
          hardwareUid: '00112233445566778899AABB'
        }
      })
    );
  });

  it('publishes a confirmed credential rotation only for the assigned hardware UID', async () => {
    const store = new MockDataStore();
    await store.ready();
    const admin = store.users.find((user) => user.email === 'admin@example.com')!;
    const device = store.devices.find((entry) => entry.deviceId === 'stm32h753-prod-001')!;
    device.hardwareUid = '00112233445566778899AABB';
    const awsIotService = {
      publishCommand: vi.fn().mockResolvedValue({
        sentToAws: true,
        topic: `iot/v1/dev/devices/${device.deviceId}/cmd`
      })
    } as unknown as AwsIotService;
    const service = new DevicesService(store, awsIotService);

    await service.sendCommand(
      device.id,
      {
        type: 'credentials.rotate',
        value: { confirm: true, hardwareUid: '00112233445566778899aabb' },
        commandId: 'rotation-test-1'
      },
      {
        sub: admin.id,
        email: admin.email,
        systemRole: SystemRole.SystemAdmin
      }
    );

    expect(awsIotService.publishCommand).toHaveBeenCalledWith(
      device.deviceId,
      expect.objectContaining({
        commandId: 'rotation-test-1',
        type: 'credentials.rotate',
        value: { confirm: true, hardwareUid: '00112233445566778899AABB' }
      })
    );
  });

  it('rejects credential rotation without explicit confirmation or with another UID', async () => {
    const store = new MockDataStore();
    await store.ready();
    const admin = store.users.find((user) => user.email === 'admin@example.com')!;
    const device = store.devices.find((entry) => entry.deviceId === 'stm32h753-prod-001')!;
    device.hardwareUid = '00112233445566778899AABB';
    const awsIotService = createAwsIotServiceMock();
    const service = new DevicesService(store, awsIotService);
    const user = {
      sub: admin.id,
      email: admin.email,
      systemRole: SystemRole.SystemAdmin
    };

    await expect(
      service.sendCommand(
        device.id,
        {
          type: 'credentials.rotate',
          value: { confirm: false, hardwareUid: device.hardwareUid }
        },
        user
      )
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      service.sendCommand(
        device.id,
        {
          type: 'credentials.rotate',
          value: { confirm: true, hardwareUid: 'FFEEDDCCBBAA998877665544' }
        },
        user
      )
    ).rejects.toBeInstanceOf(BadRequestException);

    expect(awsIotService.publishCommand).not.toHaveBeenCalled();
  });

  it('rejects credential rotation from an operator', async () => {
    const store = new MockDataStore();
    await store.ready();
    const operator = store.users.find((user) => user.email === 'operator@example.com')!;
    const device = store.devices.find((entry) => entry.deviceId === 'stm32h753-prod-001')!;
    device.hardwareUid = '00112233445566778899AABB';
    const awsIotService = createAwsIotServiceMock();
    const service = new DevicesService(store, awsIotService);

    await expect(
      service.sendCommand(
        device.id,
        {
          type: 'credentials.rotate',
          value: { confirm: true, hardwareUid: device.hardwareUid }
        },
        {
          sub: operator.id,
          email: operator.email,
          systemRole: SystemRole.User
        }
      )
    ).rejects.toBeInstanceOf(ForbiddenException);

    expect(awsIotService.publishCommand).not.toHaveBeenCalled();
  });

  it('retires a previous certificate only after the replacement is provisioned', async () => {
    const store = new MockDataStore();
    await store.ready();
    const admin = store.users.find((user) => user.email === 'admin@example.com')!;
    const device = store.devices.find((entry) => entry.deviceId === 'stm32h753-prod-001')!;
    device.activeCertificateId = 'c'.repeat(64);
    device.previousCertificateId = 'a'.repeat(64);
    device.credentialRetirementStatus = CredentialRetirementStatus.Pending;
    const awsIotService = {
      publishCommand: vi.fn(),
      retireDeviceCertificate: vi.fn().mockResolvedValue({
        retired: true,
        status: 'INACTIVE',
        detachedPolicies: 1,
        detachedFromThing: true
      })
    } as unknown as AwsIotService;
    const prisma = createPrismaMock();
    const service = new DevicesService(store, awsIotService, prisma);

    const result = await service.retirePreviousCertificate(
      device.id,
      {
        confirm: true,
        activeCertificateId: 'c'.repeat(64),
        previousCertificateId: 'a'.repeat(64)
      },
      {
        sub: admin.id,
        email: admin.email,
        systemRole: SystemRole.SystemAdmin
      }
    );

    expect(awsIotService.retireDeviceCertificate).toHaveBeenCalledWith({
      thingName: device.awsThingName,
      activeCertificateId: 'c'.repeat(64),
      retiringCertificateId: 'a'.repeat(64)
    });
    expect(result).toMatchObject({
      credentialRetirementStatus: CredentialRetirementStatus.Retired,
      retired: true
    });
    expect(device.credentialRetirementStatus).toBe(CredentialRetirementStatus.Retired);
    expect(store.events).toContainEqual(
      expect.objectContaining({ code: 'CREDENTIAL_CERTIFICATE_RETIRED', status: 'RESOLVED' })
    );
    expect(prisma.device.upsert).toHaveBeenCalledTimes(2);
  });

  it('preserves a retryable failed state when AWS certificate retirement fails', async () => {
    const store = new MockDataStore();
    await store.ready();
    const admin = store.users.find((user) => user.email === 'admin@example.com')!;
    const device = store.devices.find((entry) => entry.deviceId === 'stm32h753-prod-001')!;
    device.activeCertificateId = 'c'.repeat(64);
    device.previousCertificateId = 'a'.repeat(64);
    device.credentialRetirementStatus = CredentialRetirementStatus.Pending;
    const failure = new Error('AWS unavailable');
    const awsIotService = {
      publishCommand: vi.fn(),
      retireDeviceCertificate: vi.fn().mockRejectedValue(failure)
    } as unknown as AwsIotService;
    const service = new DevicesService(store, awsIotService);

    await expect(
      service.retirePreviousCertificate(
        device.id,
        {
          confirm: true,
          activeCertificateId: 'c'.repeat(64),
          previousCertificateId: 'a'.repeat(64)
        },
        {
          sub: admin.id,
          email: admin.email,
          systemRole: SystemRole.SystemAdmin
        }
      )
    ).rejects.toBe(failure);

    expect(device).toMatchObject({
      credentialRetirementStatus: CredentialRetirementStatus.Failed,
      credentialRetirementError: 'AWS unavailable'
    });
    expect(store.events).toContainEqual(
      expect.objectContaining({ code: 'CREDENTIAL_CERTIFICATE_RETIREMENT_FAILED' })
    );
  });

  it('rejects retirement when the confirmation references stale certificate ids', async () => {
    const store = new MockDataStore();
    await store.ready();
    const admin = store.users.find((user) => user.email === 'admin@example.com')!;
    const device = store.devices.find((entry) => entry.deviceId === 'stm32h753-prod-001')!;
    device.activeCertificateId = 'c'.repeat(64);
    device.previousCertificateId = 'a'.repeat(64);
    device.credentialRetirementStatus = CredentialRetirementStatus.Pending;
    const awsIotService = createAwsIotServiceMock();
    const service = new DevicesService(store, awsIotService);

    await expect(
      service.retirePreviousCertificate(
        device.id,
        {
          confirm: true,
          activeCertificateId: 'd'.repeat(64),
          previousCertificateId: 'a'.repeat(64)
        },
        {
          sub: admin.id,
          email: admin.email,
          systemRole: SystemRole.SystemAdmin
        }
      )
    ).rejects.toBeInstanceOf(ConflictException);

    expect(awsIotService.retireDeviceCertificate).not.toHaveBeenCalled();
  });

  it('decommissions a provisioned device and preserves an audit record', async () => {
    const store = new MockDataStore();
    await store.ready();
    const admin = store.users.find((user) => user.email === 'admin@example.com')!;
    const device = store.devices.find((entry) => entry.deviceId === 'stm32h753-prod-001')!;
    device.hardwareUid = '00112233445566778899AABB';
    const awsIotService = {
      publishCommand: vi.fn(),
      retireDeviceCertificate: vi.fn(),
      disableProvisioningIdentity: vi.fn().mockResolvedValue({
        disabled: true,
        decommissionedAt: '2026-08-11T10:00:00.000Z'
      }),
      deactivateDeviceCertificate: vi.fn().mockResolvedValue({
        deactivated: true,
        certificateStatus: 'INACTIVE',
        detachedPolicies: 1,
        detachedFromThing: true
      })
    } as unknown as AwsIotService;
    const prisma = createPrismaMock();
    const service = new DevicesService(store, awsIotService, prisma);

    const result = await service.decommission(
      device.id,
      {
        confirm: true,
        deviceId: device.deviceId,
        hardwareUid: device.hardwareUid,
        activeCertificateId: device.activeCertificateId!,
        reason: 'Planowe wycofanie urządzenia z linii testowej.',
        forceCloudOnly: true
      },
      {
        sub: admin.id,
        email: admin.email,
        systemRole: SystemRole.SystemAdmin
      }
    );

    expect(awsIotService.disableProvisioningIdentity).toHaveBeenCalledWith({
      hardwareUid: device.hardwareUid,
      thingName: device.awsThingName
    });
    expect(awsIotService.deactivateDeviceCertificate).toHaveBeenCalledWith({
      thingName: device.awsThingName,
      certificateId: 'a'.repeat(64)
    });
    expect(
      vi.mocked(awsIotService.disableProvisioningIdentity).mock.invocationCallOrder[0]
    ).toBeLessThan(
      vi.mocked(awsIotService.deactivateDeviceCertificate).mock.invocationCallOrder[0]
    );
    expect(result).toMatchObject({
      status: 'DECOMMISSIONED',
      allowlistDisabled: true,
      deactivated: true,
      localWipeConfirmed: false,
      cloudOnly: true,
      decommissionedAt: expect.any(String)
    });
    expect(device).toMatchObject({
      status: 'DECOMMISSIONED',
      connectionStatus: 'OFFLINE',
      awsIotConnected: false,
      currentJobId: null
    });
    expect(store.events).toContainEqual(
      expect.objectContaining({
        code: 'DEVICE_DECOMMISSIONED',
        message: expect.stringContaining('Planowe wycofanie')
      })
    );
    expect(prisma.device.upsert).toHaveBeenCalledTimes(1);
  });

  it('revokes cloud access only after the online device confirms its local wipe request', async () => {
    const store = new MockDataStore();
    await store.ready();
    const admin = store.users.find((user) => user.email === 'admin@example.com')!;
    const device = store.devices.find((entry) => entry.deviceId === 'stm32h753-prod-001')!;
    device.hardwareUid = '00112233445566778899AABB';
    device.connectionStatus = ConnectionStatus.Online;
    device.awsIotConnected = true;
    const awsIotService = {
      publishCommand: vi.fn().mockResolvedValue({
        sentToAws: true,
        topic: `iot/v1/dev/devices/${device.deviceId}/cmd`,
        payload: {}
      }),
      disableProvisioningIdentity: vi.fn().mockResolvedValue({ disabled: true }),
      deactivateDeviceCertificate: vi.fn().mockResolvedValue({ deactivated: true })
    } as unknown as AwsIotService;
    const service = new DevicesService(store, awsIotService);
    const ackTimer = setInterval(() => {
      const command = store.commands.find((entry) => entry.type === 'lifecycle.decommission');
      if (command) {
        command.status = CommandStatus.Acked;
        clearInterval(ackTimer);
      }
    }, 5);

    try {
      const result = await service.decommission(
        device.id,
        {
          confirm: true,
          deviceId: device.deviceId,
          hardwareUid: device.hardwareUid,
          activeCertificateId: device.activeCertificateId!,
          reason: 'Potwierdzone bezpieczne wycofanie urzÄ…dzenia.'
        },
        { sub: admin.id, email: admin.email, systemRole: admin.systemRole }
      );

      expect(awsIotService.publishCommand).toHaveBeenCalledWith(
        device.deviceId,
        expect.objectContaining({
          type: 'lifecycle.decommission',
          value: { confirm: true, hardwareUid: device.hardwareUid }
        })
      );
      expect(result).toMatchObject({
        localWipeConfirmed: true,
        cloudOnly: false,
        allowlistDisabled: true,
        deactivated: true
      });
    } finally {
      clearInterval(ackTimer);
    }
  });

  it('does not contact AWS when decommission confirmation is stale', async () => {
    const store = new MockDataStore();
    await store.ready();
    const admin = store.users.find((user) => user.email === 'admin@example.com')!;
    const device = store.devices.find((entry) => entry.deviceId === 'stm32h753-prod-001')!;
    device.hardwareUid = '00112233445566778899AABB';
    const awsIotService = createAwsIotServiceMock();
    const service = new DevicesService(store, awsIotService);

    await expect(
      service.decommission(
        device.id,
        {
          confirm: true,
          deviceId: 'inne-urzadzenie',
          hardwareUid: device.hardwareUid,
          activeCertificateId: device.activeCertificateId!,
          reason: 'Planowe wycofanie urządzenia.'
        },
        {
          sub: admin.id,
          email: admin.email,
          systemRole: SystemRole.SystemAdmin
        }
      )
    ).rejects.toBeInstanceOf(ConflictException);

    expect(awsIotService.deactivateDeviceCertificate).not.toHaveBeenCalled();
    expect(awsIotService.disableProvisioningIdentity).not.toHaveBeenCalled();
  });

  it('rejects interaction commands from an operator', async () => {
    const store = new MockDataStore();
    await store.ready();
    const operator = store.users.find((user) => user.email === 'operator@example.com')!;
    const device = store.devices.find((entry) => entry.deviceId === 'stm32h753-prod-001')!;
    const awsIotService = createAwsIotServiceMock();
    const service = new DevicesService(store, awsIotService);

    await expect(
      service.sendCommand(
        device.id,
        { type: 'interaction.start', value: { durationSeconds: 300 } },
        {
          sub: operator.id,
          email: operator.email,
          systemRole: SystemRole.User
        }
      )
    ).rejects.toBeInstanceOf(ForbiddenException);

    expect(awsIotService.publishCommand).not.toHaveBeenCalled();
  });

  it('publishes a guarded factory reset only for the matching hardware UID', async () => {
    const store = new MockDataStore();
    await store.ready();
    const admin = store.users.find((user) => user.email === 'admin@example.com')!;
    const device = store.devices.find((entry) => entry.deviceId === 'stm32h753-prod-001')!;
    device.hardwareUid = '00112233445566778899AABB';
    const awsIotService = createAwsIotServiceMock();
    vi.mocked(awsIotService.publishCommand).mockResolvedValue({
      sentToAws: true,
      topic: `iot/v1/dev/devices/${device.deviceId}/cmd`,
      payload: {}
    });
    const service = new DevicesService(store, awsIotService);

    const result = await service.sendCommand(
      device.id,
      {
        type: 'lifecycle.factory_reset',
        value: {
          confirm: true,
          hardwareUid: device.hardwareUid.toLowerCase()
        }
      },
      { sub: admin.id, email: admin.email, systemRole: admin.systemRole }
    );

    expect(awsIotService.publishCommand).toHaveBeenCalledWith(
      device.deviceId,
      expect.objectContaining({
        type: 'lifecycle.factory_reset',
        value: { confirm: true, hardwareUid: device.hardwareUid }
      })
    );
    expect(result).toMatchObject({ deviceId: device.deviceId, status: CommandStatus.Sent });
  });

  it('rejects a command before publishing when the user has no device assignment', async () => {
    const store = new MockDataStore();
    await store.ready();
    const device = store.devices.find((entry) => entry.deviceId === 'stm32h753-prod-001')!;
    const awsIotService = createAwsIotServiceMock();
    const service = new DevicesService(store, awsIotService);

    await expect(
      service.sendCommand(
        device.id,
        { type: 'set_led', value: true },
        {
          sub: 'unassigned-user',
          email: 'unassigned@example.com',
          systemRole: SystemRole.User
        }
      )
    ).rejects.toBeInstanceOf(ForbiddenException);

    expect(awsIotService.publishCommand).not.toHaveBeenCalled();
  });

  it('assigns access by account email and records grant and revocation events', async () => {
    const store = new MockDataStore();
    await store.ready();
    const admin = store.users.find((user) => user.email === 'admin@example.com')!;
    const target = store.users.find((user) => user.email === 'operator@example.com')!;
    const device = store.devices.find((entry) => entry.deviceId === 'stm32h753-prod-001')!;
    store.assignments = store.assignments.filter(
      (assignment) => !(assignment.deviceId === device.id && assignment.userId === target.id)
    );
    const service = new DevicesService(store, createAwsIotServiceMock());
    const session = { sub: admin.id, email: admin.email, systemRole: admin.systemRole };

    await expect(
      service.assign(
        device.id,
        { userEmail: target.email, role: DeviceAccessRole.Technician },
        session
      )
    ).resolves.toMatchObject({ userId: target.id, role: DeviceAccessRole.Technician });
    expect(store.events).toContainEqual(
      expect.objectContaining({ code: 'DEVICE_ACCESS_GRANTED', deviceId: device.id })
    );

    await expect(service.revokeAssignment(device.id, target.id, session)).resolves.toEqual({
      success: true
    });
    expect(store.assignments).not.toContainEqual(
      expect.objectContaining({ deviceId: device.id, userId: target.id })
    );
    expect(store.events).toContainEqual(
      expect.objectContaining({ code: 'DEVICE_ACCESS_REVOKED', deviceId: device.id })
    );
  });

  it('does not allow demoting or removing the last device owner', async () => {
    const store = new MockDataStore();
    await store.ready();
    const admin = store.users.find((user) => user.email === 'admin@example.com')!;
    const device = store.devices.find((entry) => entry.deviceId === 'stm32h753-prod-001')!;
    const ownerAssignment = store.assignments.find(
      (assignment) =>
        assignment.deviceId === device.id && assignment.role === DeviceAccessRole.Owner
    )!;
    const owner = store.users.find((entry) => entry.id === ownerAssignment.userId)!;
    store.assignments = store.assignments.filter(
      (assignment) =>
        assignment.deviceId !== device.id || assignment.userId === ownerAssignment.userId
    );
    const service = new DevicesService(store, createAwsIotServiceMock());
    const session = { sub: admin.id, email: admin.email, systemRole: admin.systemRole };

    await expect(
      service.assign(device.id, { userEmail: owner.email, role: DeviceAccessRole.Viewer }, session)
    ).rejects.toBeInstanceOf(ConflictException);
    await expect(service.revokeAssignment(device.id, owner.id, session)).rejects.toBeInstanceOf(
      ConflictException
    );
  });

  it('publishes a guarded manual rollback only when policy and device state allow it', async () => {
    const store = new MockDataStore();
    await store.ready();
    const admin = store.users.find((user) => user.email === 'admin@example.com')!;
    const device = store.devices.find((entry) => entry.deviceId === 'stm32h753-prod-001')!;
    device.hardwareUid = '00112233445566778899AABB';
    device.currentJobId = null;
    device.configuration.desired.firmware.allowRollback = true;
    const awsIotService = createAwsIotServiceMock();
    vi.mocked(awsIotService.publishCommand).mockResolvedValue({
      sentToAws: true,
      topic: `iot/v1/dev/devices/${device.deviceId}/cmd`,
      payload: {}
    });
    const service = new DevicesService(store, awsIotService);

    await service.sendCommand(
      device.id,
      {
        type: 'firmware.rollback',
        value: { confirm: true, hardwareUid: device.hardwareUid.toLowerCase() }
      },
      { sub: admin.id, email: admin.email, systemRole: admin.systemRole }
    );

    expect(awsIotService.publishCommand).toHaveBeenCalledWith(
      device.deviceId,
      expect.objectContaining({
        type: 'firmware.rollback',
        value: { confirm: true, hardwareUid: device.hardwareUid }
      })
    );
  });

  it('recommissions only a locally reset decommissioned device and re-enables its UID', async () => {
    const store = new MockDataStore();
    await store.ready();
    const admin = store.users.find((user) => user.email === 'admin@example.com')!;
    const device = store.devices.find((entry) => entry.deviceId === 'stm32h753-prod-001')!;
    device.hardwareUid = '00112233445566778899AABB';
    device.status = DeviceLifecycleStatus.Decommissioned;
    device.decommissionedAt = new Date().toISOString();
    const awsIotService = createAwsIotServiceMock();
    vi.mocked(awsIotService.enableProvisioningIdentity).mockResolvedValue({ enabled: true });
    const service = new DevicesService(store, awsIotService);
    const challenge = await service.createRecommissionChallenge(
      device.id,
      { deviceId: device.deviceId, hardwareUid: device.hardwareUid },
      { sub: admin.id, email: admin.email, systemRole: admin.systemRole }
    );

    const result = await service.recommission(
      device.id,
      {
        confirm: true,
        deviceId: device.deviceId,
        hardwareUid: device.hardwareUid,
        localResetConfirmed: true,
        challenge: challenge.challenge,
        reason: 'Ponowne wdrożenie po kontroli serwisowej.'
      },
      { sub: admin.id, email: admin.email, systemRole: admin.systemRole }
    );

    expect(awsIotService.enableProvisioningIdentity).toHaveBeenCalledWith({
      hardwareUid: device.hardwareUid,
      thingName: device.awsThingName
    });
    expect(result).toMatchObject({
      status: DeviceLifecycleStatus.Inactive,
      provisioningStatus: 'NOT_STARTED',
      allowlistEnabled: true
    });
  });
});
