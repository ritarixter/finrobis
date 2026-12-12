import { HttpException, ServiceUnavailableException } from '@nestjs/common';
import type { Redis } from 'ioredis';
import type { NextFunction, Request, Response } from 'express';

export class RateLimitError extends HttpException {
  constructor(readonly retryAfter: number) {
    super('Too many requests', 429);
  }
}

// Bounded local protection runs before parsing the body or hitting a dependency.
// Health probes have a separate budget so traffic cannot mask a healthy process.
export function ipLimit(maximum: number, now = Date.now) {
  const entries = new Map<string, number>();
  let window = 0;
  return (req: Request, _res: Response, next: NextFunction) => {
    const time = now();
    if (time >= window) {
      entries.clear();
      window = time + 60_000;
    }
    const health = req.path === '/api/v1/health/live' || req.path === '/api/v1/health/ready';
    const key = (health ? 'probe:' : 'http:') + (req.ip ?? 'unknown');
    const count = entries.get(key) ?? 0;
    if (count >= maximum || (count === 0 && entries.size >= 8192)) {
      return next(new RateLimitError(Math.max(1, Math.ceil((window - time) / 1000))));
    }
    entries.set(key, count + 1);
    next();
  };
}

const countAttempt = `
  local attempts = redis.call('INCR', KEYS[1])
  local ttl = redis.call('TTL', KEYS[1])
  if ttl < 0 then
    redis.call('EXPIRE', KEYS[1], ARGV[1])
    ttl = tonumber(ARGV[1])
  end
  if attempts > tonumber(ARGV[2]) then return math.max(1, ttl) end
  return 0
`;

export async function enforceLimit(redis: Redis, key: string, maximum: number, windowSeconds: number) {
  let retry: unknown;
  try {
    retry = await redis.eval(countAttempt, 1, key, windowSeconds, maximum);
  } catch {
    throw new ServiceUnavailableException();
  }
  if (typeof retry !== 'number' || !Number.isInteger(retry) || retry < 0) throw new ServiceUnavailableException();
  if (retry > 0) throw new RateLimitError(retry);
}
