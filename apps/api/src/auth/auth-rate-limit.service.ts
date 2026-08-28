import { HttpException, HttpStatus, Injectable } from '@nestjs/common';
import { createHash } from 'node:crypto';

interface RateLimitBucket {
  count: number;
  resetAt: number;
}

interface RateLimitPolicy {
  limit: number;
  windowMs: number;
}

const POLICIES: Record<'loginAccount' | 'loginIp' | 'register' | 'refresh', RateLimitPolicy> = {
  loginAccount: { limit: 10, windowMs: 15 * 60_000 },
  loginIp: { limit: 50, windowMs: 15 * 60_000 },
  register: { limit: 5, windowMs: 60 * 60_000 },
  refresh: { limit: 120, windowMs: 15 * 60_000 }
};

@Injectable()
export class AuthRateLimitService {
  private readonly buckets = new Map<string, RateLimitBucket>();
  private operations = 0;

  consume(scope: keyof typeof POLICIES, identity: string, now = Date.now()) {
    const policy = POLICIES[scope];
    const key = `${scope}:${this.digest(identity)}`;
    const current = this.buckets.get(key);
    const bucket =
      !current || current.resetAt <= now ? { count: 0, resetAt: now + policy.windowMs } : current;

    bucket.count++;
    this.buckets.set(key, bucket);
    this.operations++;
    if (this.operations % 256 === 0) {
      this.prune(now);
    }

    if (bucket.count > policy.limit) {
      const retryAfterSeconds = Math.max(1, Math.ceil((bucket.resetAt - now) / 1_000));
      throw new HttpException(
        {
          statusCode: HttpStatus.TOO_MANY_REQUESTS,
          error: 'Too Many Requests',
          message: 'Zbyt wiele prób. Spróbuj ponownie później.',
          retryAfterSeconds
        },
        HttpStatus.TOO_MANY_REQUESTS
      );
    }
  }

  private digest(identity: string) {
    return createHash('sha256').update(identity).digest('hex');
  }

  private prune(now: number) {
    for (const [key, bucket] of this.buckets) {
      if (bucket.resetAt <= now) {
        this.buckets.delete(key);
      }
    }
  }
}
