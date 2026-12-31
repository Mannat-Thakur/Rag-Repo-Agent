import { Redis, type RedisOptions } from 'ioredis';
import { config } from './env.ts';

// Create a Redis connection that keeps reconnecting by itself. It logs once when
// the connection is lost and once when it is back, not on every attempt.
export function createRedis(label: string, options: RedisOptions = {}): Redis {
  const redis = new Redis(config.redisUrl, {
    maxRetriesPerRequest: null, // BullMQ needs this
    retryStrategy: (attempt) => Math.min(attempt * 200, 2000),
    ...options,
  });
  let down = false;
  redis.on('error', (err: NodeJS.ErrnoException) => {
    if (!down) console.error(`Redis connection problem (${label}):`, err.message || err.code);
    down = true;
  });
  redis.on('ready', () => {
    if (down) console.log(`Redis connected again (${label})`);
    down = false;
  });
  return redis;
}
