import { ConflictException, ServiceUnavailableException } from '@nestjs/common';
import { EventEmitter } from 'node:events';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { connectMock } = vi.hoisted(() => ({
  connectMock: vi.fn()
}));

vi.mock('mqtt', () => ({
  connect: connectMock
}));

import { AwsIotService } from './aws-iot.service';

class FakeMqttClient extends EventEmitter {
  connected = false;
  end = vi.fn();
  publish = vi.fn();
}

describe('AwsIotService MQTT timeouts', () => {
  beforeEach(() => {
    connectMock.mockReset();
  });

  it('rejects a connection that closes before CONNACK instead of waiting forever', async () => {
    const client = new FakeMqttClient();
    const service = configuredService(50);
    connectMock.mockReturnValue(client);

    const publishing = service.publishDeviceMessage('device-01', 'cmd', { commandId: 'cmd-1' });
    client.emit('close');

    await expect(publishing).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(client.end).toHaveBeenCalledWith(true);
  });

  it('rejects a QoS 1 publish when PUBACK does not arrive', async () => {
    const client = new FakeMqttClient();
    client.connected = true;
    const service = configuredService(25);
    setPrivateClient(service, client);

    const startedAt = Date.now();
    await expect(
      service.updateDeviceShadow('device-01', { schemaVersion: 1, configVersion: 2 })
    ).rejects.toBeInstanceOf(ServiceUnavailableException);

    expect(Date.now() - startedAt).toBeLessThan(500);
    expect(client.publish).toHaveBeenCalledWith(
      '$aws/things/device-01/shadow/name/config/update',
      expect.any(String),
      { qos: 1, retain: false },
      expect.any(Function)
    );
    const shadowPayload = JSON.parse(String(client.publish.mock.calls[0]?.[1])) as Record<
      string,
      unknown
    >;
    expect(shadowPayload).toMatchObject({
      state: { desired: { schemaVersion: 1, configVersion: 2 } },
      clientToken: expect.stringMatching(/^cfg-/)
    });
    expect(client.end).toHaveBeenCalledWith(true);
  });

  it('rejects immediately when AWS closes the connection before PUBACK', async () => {
    const client = new FakeMqttClient();
    client.connected = true;
    const service = configuredService(1_000);
    setPrivateClient(service, client);

    const publishing = service.updateDeviceShadow('device-01', {
      schemaVersion: 1,
      configVersion: 2
    });
    client.emit('close');

    await expect(publishing).rejects.toBeInstanceOf(ServiceUnavailableException);
  });

  it('completes after the broker acknowledges a Device Shadow update', async () => {
    const client = new FakeMqttClient();
    client.connected = true;
    client.publish.mockImplementation((_topic, _payload, _options, callback) => callback());
    const service = configuredService(50);
    setPrivateClient(service, client);

    await expect(
      service.updateDeviceShadow('device-01', { schemaVersion: 1, configVersion: 2 })
    ).resolves.toMatchObject({
      sentToAws: true,
      topic: '$aws/things/device-01/shadow/name/config/update'
    });
    expect(client.end).not.toHaveBeenCalled();
  });

  it('exposes only non-sensitive MQTT connection health metadata', async () => {
    const client = new FakeMqttClient();
    client.connected = true;
    const service = configuredService(50);
    setPrivateClient(service, client);

    expect(service.isConfigured()).toMatchObject({
      connectionState: 'CONNECTED',
      lastConnectedAt: null,
      lastErrorAt: null
    });
    expect(service.isConfigured()).not.toHaveProperty('mqttCredentialPath');
  });
});

describe('AwsIotService certificate retirement', () => {
  const activeId = 'c'.repeat(64);
  const retiringId = 'a'.repeat(64);
  const activeArn = `arn:aws:iot:eu-north-1:123456789012:cert/${activeId}`;
  const retiringArn = `arn:aws:iot:eu-north-1:123456789012:cert/${retiringId}`;

  it('deactivates and detaches only the previous certificate', async () => {
    const send = vi.fn(async (command: unknown) => {
      const name = command?.constructor.name;
      const input = (command as { input?: Record<string, unknown> }).input ?? {};
      if (name === 'DescribeCertificateCommand') {
        return input.certificateId === activeId
          ? { certificateDescription: { certificateArn: activeArn, status: 'ACTIVE' } }
          : { certificateDescription: { certificateArn: retiringArn, status: 'ACTIVE' } };
      }
      if (name === 'ListThingPrincipalsCommand') {
        return { principals: [activeArn, retiringArn] };
      }
      if (name === 'ListPrincipalPoliciesCommand') {
        return { policies: [{ policyName: 'device-policy' }] };
      }
      return {};
    });
    const service = new AwsIotService();
    Object.assign(service, { iot: { send } });

    const result = await service.retireDeviceCertificate({
      thingName: 'stm32-device-01',
      activeCertificateId: activeId,
      retiringCertificateId: retiringId
    });

    expect(result).toEqual({
      retired: true,
      status: 'INACTIVE',
      detachedPolicies: 1,
      detachedFromThing: true
    });
    const calls = send.mock.calls.map(([command]) => ({
      name: command?.constructor.name,
      input: (command as { input?: Record<string, unknown> }).input
    }));
    expect(calls).toEqual(
      expect.arrayContaining([
        {
          name: 'UpdateCertificateCommand',
          input: { certificateId: retiringId, newStatus: 'INACTIVE' }
        },
        {
          name: 'DetachPolicyCommand',
          input: { policyName: 'device-policy', target: retiringArn }
        },
        {
          name: 'DetachThingPrincipalCommand',
          input: { thingName: 'stm32-device-01', principal: retiringArn }
        }
      ])
    );
    expect(calls).not.toContainEqual(
      expect.objectContaining({
        name: 'UpdateCertificateCommand',
        input: expect.objectContaining({ certificateId: activeId })
      })
    );
  });

  it('stops before mutation when AWS does not confirm the active certificate', async () => {
    const send = vi.fn(async (command: unknown) => {
      const name = command?.constructor.name;
      const input = (command as { input?: Record<string, unknown> }).input ?? {};
      if (name === 'DescribeCertificateCommand') {
        return input.certificateId === activeId
          ? { certificateDescription: { certificateArn: activeArn, status: 'ACTIVE' } }
          : { certificateDescription: { certificateArn: retiringArn, status: 'ACTIVE' } };
      }
      if (name === 'ListThingPrincipalsCommand') {
        return { principals: [retiringArn] };
      }
      return {};
    });
    const service = new AwsIotService();
    Object.assign(service, { iot: { send } });

    await expect(
      service.retireDeviceCertificate({
        thingName: 'stm32-device-01',
        activeCertificateId: activeId,
        retiringCertificateId: retiringId
      })
    ).rejects.toBeInstanceOf(ConflictException);

    expect(
      send.mock.calls.some(([command]) => command?.constructor.name === 'UpdateCertificateCommand')
    ).toBe(false);
  });

  it('deactivates the current certificate during explicit device decommissioning', async () => {
    const send = vi.fn(async (command: unknown) => {
      const name = command?.constructor.name;
      if (name === 'DescribeCertificateCommand') {
        return { certificateDescription: { certificateArn: activeArn, status: 'ACTIVE' } };
      }
      if (name === 'ListThingPrincipalsCommand') {
        return { principals: [activeArn] };
      }
      if (name === 'ListPrincipalPoliciesCommand') {
        return { policies: [{ policyName: 'device-policy' }] };
      }
      return {};
    });
    const service = new AwsIotService();
    Object.assign(service, { iot: { send } });

    const result = await service.deactivateDeviceCertificate({
      thingName: 'stm32-device-01',
      certificateId: activeId
    });

    expect(result).toEqual({
      deactivated: true,
      certificateStatus: 'INACTIVE',
      detachedPolicies: 1,
      detachedFromThing: true
    });
    const calls = send.mock.calls.map(([command]) => ({
      name: command?.constructor.name,
      input: (command as { input?: Record<string, unknown> }).input
    }));
    expect(calls).toEqual(
      expect.arrayContaining([
        {
          name: 'UpdateCertificateCommand',
          input: { certificateId: activeId, newStatus: 'INACTIVE' }
        },
        {
          name: 'DetachThingPrincipalCommand',
          input: { thingName: 'stm32-device-01', principal: activeArn }
        }
      ])
    );
  });
});

describe('AwsIotService provisioning allowlist', () => {
  it('disables the exact hardware UID before certificate deactivation', async () => {
    const send = vi.fn().mockResolvedValue({});
    const service = new AwsIotService();
    Object.assign(service, {
      allowedDevicesTable: 'AllowedDevices',
      dynamodb: { send }
    });

    const result = await service.disableProvisioningIdentity({
      hardwareUid: '00112233445566778899AABB',
      thingName: 'stm32-device-01'
    });

    expect(result).toEqual({
      disabled: true,
      decommissionedAt: expect.any(String)
    });
    const command = send.mock.calls[0]?.[0] as { constructor: { name: string }; input: unknown };
    expect(command.constructor.name).toBe('UpdateItemCommand');
    expect(command.input).toMatchObject({
      TableName: 'AllowedDevices',
      Key: { hardwareUid: { S: '00112233445566778899AABB' } },
      ConditionExpression: 'attribute_exists(hardwareUid) AND thingName = :thingName',
      UpdateExpression: 'SET #enabled = :disabled, decommissionedAt = :decommissionedAt',
      ExpressionAttributeNames: { '#enabled': 'enabled' },
      ExpressionAttributeValues: {
        ':disabled': { BOOL: false },
        ':thingName': { S: 'stm32-device-01' },
        ':decommissionedAt': { S: expect.any(String) }
      }
    });
  });

  it('refuses decommissioning when the provisioning allowlist is not configured', async () => {
    const send = vi.fn();
    const service = new AwsIotService();
    Object.assign(service, {
      allowedDevicesTable: '',
      dynamodb: { send }
    });

    await expect(
      service.disableProvisioningIdentity({
        hardwareUid: '00112233445566778899AABB',
        thingName: 'stm32-device-01'
      })
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(send).not.toHaveBeenCalled();
  });

  it('rejects an allowlist record assigned to another Thing', async () => {
    const error = new Error('condition failed');
    error.name = 'ConditionalCheckFailedException';
    const send = vi.fn().mockRejectedValue(error);
    const service = new AwsIotService();
    Object.assign(service, {
      allowedDevicesTable: 'AllowedDevices',
      dynamodb: { send }
    });

    await expect(
      service.disableProvisioningIdentity({
        hardwareUid: '00112233445566778899AABB',
        thingName: 'stm32-device-01'
      })
    ).rejects.toBeInstanceOf(ConflictException);
  });
});

function configuredService(timeoutMs: number) {
  const service = new AwsIotService();
  Object.assign(service, {
    iotEndpoint: 'example-ats.iot.eu-north-1.amazonaws.com',
    mqttConnectTimeoutMs: timeoutMs,
    mqttPublishTimeoutMs: timeoutMs
  });
  vi.spyOn(service as unknown as { mqttOptions: () => object }, 'mqttOptions').mockReturnValue({});
  return service;
}

function setPrivateClient(service: AwsIotService, client: FakeMqttClient) {
  Object.assign(service, { mqttClient: client });
}
