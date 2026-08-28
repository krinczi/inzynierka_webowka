import process from 'node:process';

const required = [
  'SYSTEM_TEST_API_URL',
  'SYSTEM_TEST_EMAIL',
  'SYSTEM_TEST_PASSWORD',
  'SYSTEM_TEST_DEVICE_ID'
];
for (const name of required) {
  if (!process.env[name]?.trim()) throw new Error(`${name} is required.`);
}

const apiUrl = process.env.SYSTEM_TEST_API_URL.replace(/\/$/, '');
const login = await request('/auth/login', {
  method: 'POST',
  body: JSON.stringify({
    email: process.env.SYSTEM_TEST_EMAIL,
    password: process.env.SYSTEM_TEST_PASSWORD
  })
});
const token = login.accessToken;
const devices = await request('/devices', {}, token);
const device = devices.find(
  (entry) =>
    entry.id === process.env.SYSTEM_TEST_DEVICE_ID ||
    entry.deviceId === process.env.SYSTEM_TEST_DEVICE_ID
);
if (!device) throw new Error('Requested STM device is not visible to the test account.');

const command = await request(
  `/devices/${encodeURIComponent(device.id)}/commands`,
  { method: 'POST', body: JSON.stringify({ type: 'interaction.status', value: true }) },
  token
);

const acknowledged = await poll(
  async () => {
    const details = await request(`/devices/${encodeURIComponent(device.id)}`, {}, token);
    return details.recentCommands?.find(
      (entry) => entry.commandId === command.commandId && entry.status === 'ACKED'
    );
  },
  Number(process.env.SYSTEM_TEST_TIMEOUT_MS ?? 90_000)
);

console.log(
  `AWS/STM ACCEPTANCE PASSED: ${acknowledged.commandId} was acknowledged by ${device.deviceId}.`
);

async function request(path, init = {}, token) {
  const response = await fetch(`${apiUrl}${path}`, {
    ...init,
    headers: {
      ...(init.body ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {})
    }
  });
  if (!response.ok) throw new Error(`${path} returned ${response.status}.`);
  return response.json();
}

async function poll(operation, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const result = await operation();
    if (result) return result;
    await new Promise((resolve) => setTimeout(resolve, 1_000));
  }
  throw new Error(`STM did not acknowledge the command within ${timeoutMs} ms.`);
}
