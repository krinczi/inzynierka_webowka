import { expect, test, type Page } from '@playwright/test';

const user = {
  id: 'user-e2e',
  email: 'tester@example.invalid',
  name: 'Tester E2E',
  systemRole: 'SYSTEM_ADMIN',
  createdAt: '2026-08-26T10:00:00.000Z'
};

const device = {
  id: 'device-e2e',
  deviceId: 'stm32h753-e2e-001',
  serialNumber: 'E2E-001',
  name: 'Urządzenie E2E',
  status: 'ACTIVE',
  connectionStatus: 'ONLINE',
  provisioningStatus: 'PROVISIONED',
  lastSeenAt: '2026-08-26T10:00:00.000Z',
  firmwareVersion: '12',
  configurationVersion: 3,
  awsThingName: 'stm32h753-e2e-001',
  capabilities: null
};

async function authenticateAndMockApi(page: Page) {
  await page.route('**/api/**', async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === '/api/auth/refresh') {
      await route.fulfill({ json: { accessToken: 'e2e-access-token', user } });
      return;
    }
    if (url.pathname === '/api/auth/me') {
      await route.fulfill({ json: user });
      return;
    }
    if (url.pathname === '/api/devices') {
      await route.fulfill({ json: [device] });
      return;
    }
    if (url.pathname === '/api/telemetry') {
      await route.fulfill({
        json: [
          {
            id: 'telemetry-e2e',
            deviceId: device.id,
            metric: 'temperature',
            value: 24.5,
            unit: '°C',
            recordedAt: '2026-08-26T10:00:00.000Z'
          }
        ]
      });
      return;
    }
    if (url.pathname === '/api/operations/ingest/dead-letters') {
      await route.fulfill({
        json:
          route.request().method() === 'GET'
            ? {
                items: [
                  {
                    id: 'dead-letter-e2e',
                    topic: 'iot/v1/dev/devices/stm32h753-e2e-001/diagnostics',
                    payload: { deviceId: 'stm32h753-e2e-001', message: 'test' },
                    receivedAt: '2026-08-26T10:00:00.000Z',
                    failedAt: '2026-08-26T10:01:00.000Z',
                    attempts: 3,
                    error: 'Ingest API returned 400'
                  }
                ],
                total: 1,
                offset: 0,
                limit: 25
              }
            : { deleted: 1 }
      });
      return;
    }
    if (url.pathname.includes('/api/operations/ingest/dead-letters/')) {
      await route.fulfill({ json: { replayed: 1 } });
      return;
    }
    if (url.pathname.startsWith('/api/diagnostics/devices/')) {
      await route.fulfill({ json: { enabled: false, expiresAt: null, logLevel: 'INFO' } });
      return;
    }
    if (url.pathname === '/api/diagnostics/logs') {
      await route.fulfill({ json: [] });
      return;
    }
    await route.fulfill({ json: [] });
  });
}

test('login does not expose demo credentials and starts with empty fields', async ({ page }) => {
  await page.goto('/login');

  await expect(page.getByRole('heading', { name: 'Logowanie' })).toBeVisible();
  await expect(page.getByText(/admin@example\.com|admin123/)).toHaveCount(0);
  await expect(page.getByLabel('E-mail')).toHaveValue('');
  await expect(page.getByLabel('Hasło')).toHaveValue('');
});

test('authenticated navigation supports keyboard focus and both themes', async ({ page }) => {
  await authenticateAndMockApi(page);
  await page.goto('/devices');

  await expect(page.getByRole('heading', { name: 'Urządzenia floty' })).toBeVisible();
  await expect(page.getByText('Urządzenie E2E')).toBeVisible();

  await page.keyboard.press('Tab');
  const skipLink = page.getByRole('link', { name: 'Przejdź do treści' });
  await expect(skipLink).toBeFocused();
  await skipLink.press('Enter');
  await expect(page.locator('#main-content')).toBeFocused();

  await page.getByRole('button', { name: 'Włącz ciemny motyw' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page.getByRole('button', { name: 'Włącz jasny motyw' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
});

test('telemetry loads its chart lazily and exposes an accessible data table', async ({ page }) => {
  await authenticateAndMockApi(page);
  await page.goto('/telemetry');

  await expect(page.getByRole('heading', { name: 'Telemetria urządzeń' })).toBeVisible();
  await expect(page.getByRole('img', { name: /Trend/ })).toBeVisible();
  const telemetryTable = page.getByRole('table', {
    name: /Rejestr odczytów telemetrycznych/
  });
  await expect(telemetryTable).toBeVisible();
  await expect(telemetryTable.getByText('24,5')).toBeVisible();
});

test('device catalog remains usable without horizontal page overflow on mobile', async ({
  page
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await authenticateAndMockApi(page);
  await page.goto('/devices');

  await expect(page.getByText('Urządzenie E2E')).toBeVisible();
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth
  );
  expect(overflow).toBeLessThanOrEqual(1);
});

test('administrator can inspect and replay a worker dead letter', async ({ page }) => {
  await authenticateAndMockApi(page);
  await page.goto('/diagnostics');

  await expect(page.getByRole('heading', { name: 'Kolejka błędów workera' })).toBeVisible();
  await expect(page.getByText('Ingest API returned 400')).toBeVisible();
  await page.locator('.ingest-dlq-entry-actions .secondary-button').click();
  await expect(page.getByText('Wiadomość wróciła do kolejki dostarczeń.')).toBeVisible();
});
