import { describe, expect, it } from 'vitest';
import { isPublicRegistrationEnabled } from './auth-policy';

describe('public registration policy', () => {
  it('is disabled by default in production', () => {
    expect(isPublicRegistrationEnabled({ NODE_ENV: 'production' })).toBe(false);
  });

  it('can be explicitly enabled or disabled', () => {
    expect(
      isPublicRegistrationEnabled({
        NODE_ENV: 'production',
        PUBLIC_REGISTRATION_ENABLED: 'true'
      })
    ).toBe(true);
    expect(
      isPublicRegistrationEnabled({
        NODE_ENV: 'development',
        PUBLIC_REGISTRATION_ENABLED: 'false'
      })
    ).toBe(false);
  });
});
