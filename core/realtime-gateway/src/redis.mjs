import Redis from 'ioredis';

const retryStrategy = (times) => Math.min(times * 500, 15000);

/**
 * Adapt an ioredis client to the { send([cmd, ...args]), close() } contract used by auth & proxy helpers.
 */
export function createCommandAdapter(redisClient) {
  return {
    send(args) {
      if (!Array.isArray(args) || args.length === 0) {
        return Promise.reject(new Error('Redis command must be a non-empty array.'));
      }
      const [cmd, ...rest] = args;
      return redisClient.call(String(cmd), ...rest);
    },
    close() {
      redisClient.disconnect();
    },
  };
}

/**
 * Create separate command and subscriber ioredis clients with keepalive and bounded timeouts.
 */
export function createRedisClients({ host, port, password = '', commandTimeoutMs = 2000 }) {
  const baseOptions = {
    host,
    port,
    password: password || undefined,
    keepAlive: 15000,
    retryStrategy,
  };

  const cmdClient = new Redis({
    ...baseOptions,
    maxRetriesPerRequest: 1,
    commandTimeout: commandTimeoutMs,
    enableOfflineQueue: true,
  });

  const subClient = new Redis({
    ...baseOptions,
    maxRetriesPerRequest: null,
  });

  cmdClient.on('error', (err) => {
    console.warn('[realtime-gateway] Redis command error:', err.message);
  });

  subClient.on('error', (err) => {
    console.warn('[realtime-gateway] Redis subscriber error:', err.message);
  });

  return {
    redisCmd: createCommandAdapter(cmdClient),
    cmdClient,
    subClient,
  };
}
