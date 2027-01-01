import { Redis } from 'ioredis';
import type { KernelConfig } from '../config.js';

export function createRedisClient(config: KernelConfig): Redis {
  const client = new Redis({
    host: config.redis.host,
    port: config.redis.port,
    password: config.redis.password || undefined,
    keyPrefix: config.redis.prefix || undefined,
    maxRetriesPerRequest: 2,
    enableOfflineQueue: false,
    lazyConnect: false,
    retryStrategy(times: number) {
      return Math.min(times * 250, 3000);
    },
  });

  client.on('error', (err: Error) => {
    console.warn('[core-kernel] Redis error:', err.message);
  });

  return client;
}

export async function pingRedis(redis: Redis | null): Promise<boolean> {
  if (!redis) return false;
  try {
    const res = await redis.ping();
    return res === 'PONG';
  } catch {
    return false;
  }
}
