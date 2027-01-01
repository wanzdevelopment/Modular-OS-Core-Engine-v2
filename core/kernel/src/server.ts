import { loadConfig } from './config.js';
import { createDb } from './db/knex.js';
import { createRedisClient } from './services/redis.js';
import { syncAllRoutes } from './services/registrySync.js';
import { buildApp } from './app.js';

const config = loadConfig();

if (config.jwt.secret.length < 32) {
  console.error('[core-kernel] FATAL: JWT_SECRET must be at least 32 characters.');
  process.exit(1);
}

const db = createDb(config);
const redis = createRedisClient(config);

redis.on('ready', () => {
  syncAllRoutes(db, redis)
    .then((count) => console.log(`[core-kernel] Synced ${count} module route(s) to Redis.`))
    .catch((err) => console.warn('[core-kernel] Initial/reconnect Redis route sync skipped:', (err as Error).message));
});

const app = await buildApp({ db, redis, config });

await app.listen({ host: '0.0.0.0', port: config.port });
console.log(`[core-kernel] Modular-OS Node/TS Microkernel listening on :${config.port} (db=${config.db.connection})`);

async function shutdown() {
  try {
    await app.close();
  } catch {
    // ignore
  }
  redis.disconnect();
  await db.destroy().catch(() => {});
  process.exit(0);
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
