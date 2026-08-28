import mqtt from 'mqtt';
import process from 'node:process';

const endpoint = process.env.SYSTEM_TEST_MQTT_URL ?? 'mqtt://broker:1883';
const deviceId = 'stm32-system-01';
const prefix = process.env.AWS_IOT_TOPIC_PREFIX ?? 'iot/v1/system/devices';
const client = mqtt.connect(endpoint, { clientId: `${deviceId}-emulator`, reconnectPeriod: 500 });

const connected = new Promise((resolve, reject) => {
  const timeout = setTimeout(
    () => reject(new Error('Device emulator could not connect to the broker.')),
    30_000
  );
  client.once('connect', () => {
    clearTimeout(timeout);
    resolve();
  });
  client.once('error', reject);
});

await connected;
await new Promise((resolve) => setTimeout(resolve, 2_000));
await publish(`${prefix}/${deviceId}/status`, {
  deviceId,
  state: 'online',
  firmwareVersion: 'system-test-1'
});
await publish(`${prefix}/${deviceId}/telemetry`, {
  deviceId,
  sampleId: 'system-test-sample-1',
  temperature: 26.75,
  voltage: 3.29,
  signal: 99
});
await new Promise((resolve) => client.end(false, {}, resolve));
console.log('Device emulator published status and telemetry.');

function publish(topic, payload) {
  return new Promise((resolve, reject) => {
    client.publish(topic, JSON.stringify(payload), { qos: 1, retain: true }, (error) => {
      if (error) reject(error);
      else resolve();
    });
  });
}
