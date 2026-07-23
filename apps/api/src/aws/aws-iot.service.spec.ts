import { ServiceUnavailableException } from '@nestjs/common';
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
