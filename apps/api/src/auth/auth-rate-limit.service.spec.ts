import { HttpException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import { AuthRateLimitService } from './auth-rate-limit.service';

describe('AuthRateLimitService', () => {
  it('blocks login attempts above the configured window limit', () => {
    const limiter = new AuthRateLimitService();
    for (let attempt = 0; attempt < 10; attempt++) {
      expect(() => limiter.consume('loginAccount', 'user@example.com', 1_000)).not.toThrow();
    }

    expect(() => limiter.consume('loginAccount', 'user@example.com', 1_000)).toThrow(HttpException);
  });

  it('starts a fresh bucket after the window expires', () => {
    const limiter = new AuthRateLimitService();
    for (let attempt = 0; attempt < 5; attempt++) {
      limiter.consume('register', '127.0.0.1', 1_000);
    }

    expect(() => limiter.consume('register', '127.0.0.1', 3_602_000)).not.toThrow();
  });
});
