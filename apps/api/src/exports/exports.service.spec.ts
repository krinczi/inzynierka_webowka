import { describe, expect, it, vi } from 'vitest';
import { MockDataStore } from '../common/store/mock-data.store';
import { EventSeverity, EventStatus, SystemRole } from '../common/types';
import { DevicesService } from '../devices/devices.service';
import { ExportFormat, ExportResource } from './dto/export-data.dto';
import { ExportsService } from './exports.service';

describe('ExportsService', () => {
  const user = {
    sub: 'operator-1',
    email: 'operator@example.com',
    systemRole: SystemRole.User
  };

  async function createService() {
    const store = new MockDataStore();
    await store.ready();
    const allowedDevice = store.devices[0]!;
    const devices = {
      list: vi.fn().mockResolvedValue([allowedDevice]),
      getAuthorizedDevice: vi.fn().mockResolvedValue(allowedDevice)
    } as unknown as DevicesService;
    return { store, allowedDevice, service: new ExportsService(store, devices) };
  }

  it('exports only records belonging to devices visible to the user', async () => {
    const { service, allowedDevice } = await createService();

    const exported = await service.create(
      { resource: ExportResource.Telemetry, format: ExportFormat.Json },
      user
    );
    const document = JSON.parse(exported.body) as { rows: Array<{ device: string }> };

    expect(document.rows.length).toBeGreaterThan(0);
    expect(document.rows.every((row) => row.device.includes(allowedDevice.deviceId))).toBe(true);
    expect(exported.fileName).toMatch(/^iot-telemetry-.+\.json$/);
  });

  it('protects CSV cells against spreadsheet formula injection', async () => {
    const { service, store, allowedDevice } = await createService();
    store.events.push({
      id: 'formula-event',
      deviceId: allowedDevice.id,
      severity: EventSeverity.Info,
      code: 'CSV_TEST',
      message: '=HYPERLINK("https://example.invalid")',
      status: EventStatus.New,
      createdAt: new Date().toISOString()
    });

    const exported = await service.create(
      {
        resource: ExportResource.Events,
        format: ExportFormat.Csv,
        deviceId: allowedDevice.id
      },
      user
    );

    expect(exported.contentType).toContain('text/csv');
    expect(exported.body).toContain("'=HYPERLINK");
  });
});
