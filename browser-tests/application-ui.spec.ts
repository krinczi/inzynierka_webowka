import { expect, test, type Page } from '@playwright/test';

// Browser UI tests use controlled API responses; the real backend and database are covered by the system test.

const user = {
  id: 'user-ui-test',
  email: 'tester@example.invalid',
  name: 'Tester UI',
  systemRole: 'SYSTEM_ADMIN',
  createdAt: '2026-08-26T10:00:00.000Z'
};

const device = {
  id: 'device-ui-test',
  deviceId: 'stm32h753-ui-001',
  serialNumber: 'UI-001',
  name: 'Urządzenie UI',
  status: 'ACTIVE',
  connectionStatus: 'ONLINE',
  provisioningStatus: 'PROVISIONED',
  lastSeenAt: '2026-08-26T10:00:00.000Z',
  firmwareVersion: '12',
  configurationVersion: 3,
  awsThingName: 'stm32h753-ui-001',
  capabilities: null
};

async function authenticateAndMockApi(page: Page) {
  await page.route('**/api/**', async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === '/api/auth/refresh') {
      await route.fulfill({ json: { accessToken: 'ui-test-access-token', user } });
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
    if (url.pathname === '/api/users' && route.request().method() === 'GET') {
      await route.fulfill({ json: [user] });
      return;
    }
    if (url.pathname === '/api/users/invitations') {
      await route.fulfill({
        json: {
          id: 'invitation-ui-test',
          name: 'Nowa osoba',
          email: 'new.user@example.invalid',
          expiresAt: '2026-08-27T10:00:00.000Z',
          token: 'INV-ui-test-token'
        }
      });
      return;
    }
    if (url.pathname === '/api/telemetry') {
      await route.fulfill({
        json: [
          {
            id: 'telemetry-ui-test',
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
                    id: 'dead-letter-ui-test',
                    topic: 'iot/v1/dev/devices/stm32h753-ui-001/diagnostics',
                    payload: { deviceId: 'stm32h753-ui-001', message: 'test' },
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

test('invitation link opens registration with its one-time token', async ({ page }) => {
  await page.goto('/register?invite=INV-browser-test-token-123456');

  await expect(page.getByRole('heading', { name: 'Rejestracja' })).toBeVisible();
  await expect(page.getByText('jednorazowego zaproszenia administratora')).toBeVisible();
  await expect(page.getByLabel('Token zaproszenia')).toHaveValue('INV-browser-test-token-123456');
});

test('authenticated navigation supports keyboard focus and both themes', async ({ page }) => {
  await authenticateAndMockApi(page);
  await page.goto('/devices');

  await expect(page.getByRole('heading', { name: 'Urządzenia floty' })).toBeVisible();
  await expect(page.getByText('Urządzenie UI')).toBeVisible();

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

  await expect(page.getByText('Urządzenie UI')).toBeVisible();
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

test('administrator can create a one-time user invitation', async ({ page }) => {
  await authenticateAndMockApi(page);
  await page.goto('/users');

  await expect(page.getByRole('heading', { name: 'Konta użytkowników' })).toBeVisible();
  await page.getByLabel('Imię i nazwisko').fill('Nowa osoba');
  await page.getByLabel('E-mail').fill('new.user@example.invalid');
  await page.getByRole('button', { name: 'Utwórz zaproszenie' }).click();

  await expect(page.getByText('Link dla new.user@example.invalid')).toBeVisible();
  await expect(page.getByLabel('Link zaproszenia')).toHaveValue(
    /\/register\?invite=INV-ui-test-token$/
  );
});

test('device details show a safe recovery view when access is denied', async ({ page }) => {
  await authenticateAndMockApi(page);
  await page.route('**/api/devices/device-forbidden', async (route) => {
    await route.fulfill({
      status: 403,
      json: { message: 'Brak uprawnień do urządzenia.' }
    });
  });

  await page.goto('/devices/device-forbidden');

  await expect(page.getByRole('heading', { name: 'Nie można otworzyć szczegółów' })).toBeVisible();
  await expect(page.getByText('Brak uprawnień do urządzenia.')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Wróć do urządzeń' })).toHaveAttribute(
    'href',
    '/devices'
  );
});
