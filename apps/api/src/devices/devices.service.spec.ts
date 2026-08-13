import { BadRequestException, ConflictException, ForbiddenException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { AwsIotService } from '../aws/aws-iot.service';
import { PrismaService } from '../common/prisma/prisma.service';
import { MockDataStore } from '../common/store/mock-data.store';
import {
  CommandStatus,
  ConnectionStatus,
  CredentialRetirementStatus,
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
      deactivateDeviceCertificate: vi.fn()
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
});
