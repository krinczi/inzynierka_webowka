import process from 'node:process';

const apiUrl = process.env.SYSTEM_TEST_API_URL ?? 'http://api:3000/api';
const password = process.env.SYSTEM_TEST_PASSWORD ?? 'System-test-Password-123!';

await waitFor(`${apiUrl}/operations/health`, 60_000);
const login = await request('/auth/login', {
  method: 'POST',
  body: JSON.stringify({ email: 'system-test@example.invalid', password })
});
const token = login.accessToken;

const device = await poll(async () => {
  const devices = await request('/devices', {}, token);
  return devices.find((entry) => entry.deviceId === 'stm32-system-01');
}, 60_000);

const telemetry = await poll(async () => {
  const records = await request(
    `/telemetry?deviceId=${encodeURIComponent(device.id)}&type=temperature`,
    {},
    token
  );
  return records.find((entry) => entry.value === 26.75 && entry.unit === 'degC');
}, 60_000);

if (device.connectionStatus !== 'ONLINE' || !telemetry) {
  throw new Error('System test did not observe an online device and its telemetry.');
}

console.log(
  'SYSTEM TEST PASSED: emulator -> MQTT broker -> worker -> API -> PostgreSQL -> authenticated API read.'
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

async function waitFor(url, timeoutMs) {
  await poll(async () => {
    try {
      return (await fetch(url)).ok || undefined;
    } catch {
      return undefined;
    }
  }, timeoutMs);
}

async function poll(operation, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const result = await operation();
    if (result) return result;
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error(`System-test condition was not met within ${timeoutMs} ms.`);
}
