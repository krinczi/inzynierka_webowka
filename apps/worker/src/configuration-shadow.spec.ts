import { describe, expect, it } from 'vitest';
import {
  configurationShadowDocumentsTopic,
  normalizeConfigurationShadowDocument
} from './configuration-shadow';

describe('configuration Shadow document normalization', () => {
  it('subscribes to the named configuration Shadow documents stream', () => {
    expect(configurationShadowDocumentsTopic('config')).toBe(
      '$aws/things/+/shadow/name/config/update/documents'
    );
  });

  it('maps reported state to the existing internal ingest contract', () => {
    const reported = {
      deviceId: 'stm32h753zi-dev-01',
      schemaVersion: 1,
      requestVersion: 4,
      configVersion: 4,
      status: 'APPLIED',
      message: 'Configuration applied',
      configuration: {}
    };

    expect(
      normalizeConfigurationShadowDocument(
        '$aws/things/stm32h753zi-dev-01/shadow/name/config/update/documents',
        { current: { state: { desired: {}, reported } } },
        'iot/v1/dev/devices',
        'config'
      )
    ).toEqual({
      topic: 'iot/v1/dev/devices/stm32h753zi-dev-01/config/reported',
      payload: reported
    });
  });

  it('ignores desired-only Shadow updates until the device reports its state', () => {
    expect(
      normalizeConfigurationShadowDocument(
        '$aws/things/stm32h753zi-dev-01/shadow/name/config/update/documents',
        { current: { state: { desired: { configVersion: 5 } } } },
        'iot/v1/dev/devices',
        'config'
      )
    ).toBeNull();
  });
});
