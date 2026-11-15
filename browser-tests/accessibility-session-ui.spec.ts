import AxeBuilder from '@axe-core/playwright';
import { expect, test, type BrowserContext, type Page, type Route } from '@playwright/test';

// Browser UI tests use controlled API responses; the real backend and database are covered by the system test.

const baseUser = {
  id: 'user-accessibility',
  email: 'audyt@example.invalid',
  name: 'Operator audytu',
  systemRole: 'SYSTEM_ADMIN',
  createdAt: '2026-08-28T10:00:00.000Z'
};

const device = {
  id: 'device-a11y',
  deviceId: 'stm32h753-a11y-001',
  serialNumber: 'A11Y-001',
  name: 'Urządzenie audytowe',
  status: 'ACTIVE',
  connectionStatus: 'ONLINE',
  provisioningStatus: 'PROVISIONED',
  credentialState: 'PROVISIONED',
  credentialStateUpdatedAt: '2026-08-28T10:00:00.000Z',
  credentialRetirementStatus: 'NONE',
  credentialRetirementError: null,
  credentialRetirementUpdatedAt: null,
  credentialRetiredAt: null,
  activeCertificateId: null,
  candidateCertificateId: null,
  previousCertificateId: null,
  hardwareUid: '00112233445566778899AABB',
  lastSeenAt: '2026-08-28T10:00:00.000Z',
  firmwareVersion: '12',
  configurationVersion: 3,
  awsThingName: 'stm32h753-a11y-001',
  capabilities: null,
  configuration: { desired: { firmware: { allowRollback: false } } }
};

const configuration = {
  telemetry: { frequencySeconds: 60, enabledMetrics: ['temperature'] },
  diagnostics: { logLevel: 'INFO', maxMessageBytes: 1024 },
  network: {
    mqttKeepAliveSeconds: 60,
    addressingMode: 'DHCP',
    dhcpFallbackEnabled: true,
    ipv4Address: '0.0.0.0',
    subnetMask: '0.0.0.0',
    gateway: '0.0.0.0',
    dnsPrimary: '0.0.0.0',
    dnsSecondary: '0.0.0.0'
  },
  firmware: { allowRollback: false }
};

async function mockApplication(
  target: Page | BrowserContext,
  options: { userName?: string; expired?: () => boolean; onRefresh?: () => void } = {}
) {
  const user = { ...baseUser, name: options.userName ?? baseUser.name };
  await target.route('**/api/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/api/auth/refresh') {
      options.onRefresh?.();
      if (options.expired?.()) {
        await route.fulfill({ status: 401, json: { message: 'Sesja wygasła.' } });
      } else {
        await route.fulfill({ json: { accessToken: `token-${user.name}`, user } });
      }
      return;
    }
    if (options.expired?.() && path !== '/api/auth/login') {
      await route.fulfill({ status: 401, json: { message: 'Token wygasł.' } });
      return;
    }
    await fulfillApplicationRoute(route, path, user);
  });
}

async function fulfillApplicationRoute(route: Route, path: string, user: typeof baseUser) {
  if (path === '/api/auth/me') return route.fulfill({ json: user });
  if (path === '/api/aws/status' || path === '/api/aws/reconnect') {
    return route.fulfill({
      json: { connectionState: 'CONNECTED', lastConnectedAt: '2026-08-28T10:00:00.000Z' }
    });
  }
  if (path === '/api/dashboard') {
    return route.fulfill({
      json: {
        devicesTotal: 1,
        devicesActive: 1,
        devicesOffline: 0,
        criticalEvents: 0,
        activeJobs: 0,
        latestTelemetry: [],
        recentEvents: [],
        jobs: []
      }
    });
  }
  if (path === '/api/devices') return route.fulfill({ json: [device] });
  if (/^\/api\/devices\/[^/]+$/.test(path)) return route.fulfill({ json: device });
  if (path === '/api/telemetry') {
    return route.fulfill({
      json: [
        {
          id: 'sample-a11y',
          deviceId: device.id,
          metric: 'temperature',
          value: 23.5,
          unit: '°C',
          recordedAt: '2026-08-28T10:00:00.000Z'
        }
      ]
    });
  }
  if (/^\/api\/configuration\/devices\/[^/]+\/history$/.test(path)) {
    return route.fulfill({ json: [] });
  }
  if (/^\/api\/configuration\/devices\/[^/]+$/.test(path)) {
    return route.fulfill({
      json: {
        version: 3,
        desired: configuration,
        reported: configuration,
        sync: {
          status: 'APPLIED',
          requestVersion: 3,
          reportedVersion: 3,
          message: null,
          reportedAt: '2026-08-28T10:00:00.000Z'
        }
      }
    });
  }
  if (/^\/api\/diagnostics\/devices\/[^/]+\/debug$/.test(path)) {
    return route.fulfill({ json: { enabled: false, expiresAt: null, logLevel: 'INFO' } });
  }
  if (path === '/api/operations/ingest/dead-letters') {
    return route.fulfill({ json: { items: [], total: 0, offset: 0, limit: 25 } });
  }
  if (path === '/api/firmware/trust-anchor') {
    return route.fulfill({
      json: { algorithm: 'ECDSA-P256-SHA256', packageFormat: 'OTA3', fingerprint: 'a'.repeat(64) }
    });
  }
  return route.fulfill({ json: [] });
}

test('public login and every main application view pass the WCAG AA audit', async ({ page }) => {
  test.setTimeout(90_000);
  await page.goto('/login');
  let results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22a', 'wcag22aa'])
    .analyze();
  expect(results.violations).toEqual([]);

  await mockApplication(page);
  const routes = [
    '/',
    '/devices',
    '/telemetry',
    '/events',
    '/diagnostics',
    '/configuration',
    '/provisioning',
    '/jobs',
    '/firmware',
    '/users'
  ];
  for (const path of routes) {
    await page.goto(path);
    await expect(page.locator('#main-content')).toBeVisible();
    results = await new AxeBuilder({ page })
      .include('#app')
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22a', 'wcag22aa'])
      .analyze();
    expect(results.violations, `${path}: ${JSON.stringify(results.violations)}`).toEqual([]);
  }
});

test('all main views remain operable and named on a narrow mobile viewport', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await mockApplication(page);
  for (const path of [
    '/',
    '/devices',
    '/telemetry',
    '/events',
    '/diagnostics',
    '/configuration',
    '/provisioning',
    '/jobs',
    '/firmware',
    '/users'
  ]) {
    await page.goto(path);
    await expect(page.locator('#main-content')).toBeVisible();
    const audit = await page.evaluate(() => ({
      overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      unnamedInteractive: [...document.querySelectorAll('button, a[href]')].filter(
        (element) =>
          !(
            element.getAttribute('aria-label') ||
            element.getAttribute('title') ||
            element.textContent?.trim()
          )
      ).length
    }));
    expect(audit.overflow, `${path} has horizontal overflow`).toBeLessThanOrEqual(1);
    expect(audit.unnamedInteractive, `${path} has unnamed controls`).toBe(0);
  }
});

test('dark mobile dashboard, telemetry, diagnostics and provisioning stay inside the viewport', async ({
  page
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await mockApplication(page);
  await page.goto('/');
  await page.getByRole('button', { name: 'Włącz ciemny motyw' }).click();

  const routes = [
    {
      path: '/',
      surfaces: ['.dashboard-command', '.fleet-pulse-card'],
      ordered: ['.dashboard-command-copy', '.fleet-pulse-card']
    },
    {
      path: '/telemetry',
      surfaces: ['.telemetry-metric-card', '.telemetry-filter-panel']
    },
    {
      path: '/diagnostics',
      surfaces: [
        '.diagnostics-overview',
        '.diagnostics-level-card',
        '.interaction-panel',
        '.diagnostics-filter-panel',
        '.diagnostics-filter-form > .field',
        '.diagnostics-input-wrap',
        '.diagnostics-input-wrap .app-select',
        '.diagnostics-input-wrap .app-select-trigger',
        '.diagnostics-feed-panel'
      ]
    },
    {
      path: '/provisioning',
      surfaces: [
        '.provisioning-overview',
        '.provisioning-flow-panel',
        '.provisioning-service-panel',
        '.provisioning-activation-panel',
        '.provisioning-rotation-panel',
        '.provisioning-rotation-grid',
        '.provisioning-rotation-progress',
        '.provisioning-rotation-progress li',
        '.provisioning-history-panel'
      ]
    },
    {
      path: '/jobs',
      surfaces: [
        '.jobs-overview',
        '.jobs-overview-copy',
        '.jobs-overview-stats',
        '.jobs-overview-stats > div',
        '.jobs-create-panel',
        '.jobs-pipeline-panel',
        '.jobs-list-panel'
      ]
    }
  ];

  for (const route of routes) {
    await page.goto(route.path);
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    const audit = await page.evaluate(({ surfaces, ordered }) => {
      const visible = (element: Element) => {
        const rect = element.getBoundingClientRect();
        return rect.width > 0 && rect.height > 0;
      };
      const inspected = surfaces.flatMap((selector) =>
        [...document.querySelectorAll(selector)].filter(visible)
      );
      const brightSurfaces = inspected.filter((element) => {
        const style = getComputedStyle(element);
        return /rgb\(25[0-5],\s*25[0-5],\s*25[0-5]\)/.test(
          `${style.backgroundColor} ${style.backgroundImage}`
        );
      }).length;
      const outsideViewport = inspected.filter((element) => {
        const rect = element.getBoundingClientRect();
        return rect.left < -1 || rect.right > window.innerWidth + 1;
      }).length;
      let overlaps = false;
      if (ordered) {
        const first = document.querySelector(ordered[0]);
        const second = document.querySelector(ordered[1]);
        if (first && second) {
          overlaps = first.getBoundingClientRect().bottom > second.getBoundingClientRect().top + 1;
        }
      }
      return {
        overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        brightSurfaces,
        outsideViewport,
        overlaps
      };
    }, route);

    expect(audit.overflow, `${route.path} has horizontal overflow`).toBeLessThanOrEqual(1);
    expect(audit.brightSurfaces, `${route.path} leaks light surfaces in dark mode`).toBe(0);
    expect(audit.outsideViewport, `${route.path} renders panels outside the viewport`).toBe(0);
    expect(audit.overlaps, `${route.path} has overlapping dashboard hero content`).toBe(false);
  }
});

test('a prolonged AWS outage is explained and can be retried without losing the operation', async ({
  page
}) => {
  let reconnectRequested = false;
  await mockApplication(page);
  await page.route('**/api/aws/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/api/aws/reconnect') {
      reconnectRequested = true;
      await route.fulfill({
        json: { connectionState: 'CONNECTED', lastConnectedAt: '2026-08-28T10:05:00.000Z' }
      });
      return;
    }
    await route.fulfill({
      json: { connectionState: 'DEGRADED', lastErrorAt: '2026-08-28T10:00:00.000Z' }
    });
  });

  await page.goto('/devices');
  await expect(page.getByText('AWS IoT jest chwilowo niedostępny')).toBeVisible();
  await page.getByRole('button', { name: 'Ponów' }).click();
  await expect.poll(() => reconnectRequested).toBe(true);
  await expect(page.getByText('AWS IoT jest chwilowo niedostępny')).toHaveCount(0);
});

test('two browser contexts show independent UI state when one mocked session expires', async ({
  browser
}) => {
  const firstContext = await browser.newContext();
  const secondContext = await browser.newContext();
  const firstPage = await firstContext.newPage();
  const secondPage = await secondContext.newPage();
  let firstExpired = false;
  let firstRefreshCount = 0;

  await mockApplication(firstContext, {
    userName: 'Operator pierwszy',
    expired: () => firstExpired,
    onRefresh: () => firstRefreshCount++
  });
  await mockApplication(secondContext, { userName: 'Operator drugi' });

  await Promise.all([firstPage.goto('/devices'), secondPage.goto('/devices')]);
  await expect(firstPage.getByText('Operator pierwszy')).toBeVisible();
  await expect(secondPage.getByText('Operator drugi')).toBeVisible();

  firstExpired = true;
  await firstPage.getByRole('link', { name: 'Telemetria' }).click();
  await expect(firstPage).toHaveURL(/\/login/);
  await expect(firstPage.getByText('Sesja wygasła. Zaloguj się ponownie')).toBeVisible();
  await expect(secondPage.getByText('Operator drugi')).toBeVisible();
  expect(firstRefreshCount).toBe(2);

  await Promise.all([firstContext.close(), secondContext.close()]);
});
