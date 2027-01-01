import { loadConfig } from './config.js';
import { createDb, insertReturningId } from './db/knex.js';
import { migrateFresh, runMigrations } from './db/migrate.js';
import { runSeed } from './db/seed.js';
import { createRedisClient } from './services/redis.js';
import { hashPassword } from './services/crypto.js';
import { JwtService } from './services/jwt.js';
import { syncAllRoutes } from './services/registrySync.js';
import type { UserRow } from './types.js';

function getFlag(args: string[], name: string): string | undefined {
  const prefix = `--${name}=`;
  for (let i = 0; i < args.length; i++) {
    if (args[i].startsWith(prefix)) return args[i].slice(prefix.length);
    if (args[i] === `--${name}` && i + 1 < args.length) return args[i + 1];
  }
  return undefined;
}

const [cmd, ...rest] = process.argv.slice(2);
const config = loadConfig();
const db = createDb(config);
const needsRedis = cmd === 'seed' || cmd === 'modules:sync-redis' || cmd === 'cams:create-admin';
const redis = needsRedis ? createRedisClient(config) : null;

async function main(): Promise<number> {
  if (cmd === 'modular:health') {
    console.log('Modular-OS Microkernel (Node.js/TypeScript) is operational.');
    return 0;
  }

  if (cmd === 'migrate') {
    await runMigrations(db);
    console.log('[cli] Migrations complete.');
    return 0;
  }

  if (cmd === 'migrate:fresh') {
    await migrateFresh(db);
    console.log('[cli] Fresh migrations complete.');
    return 0;
  }

  if (cmd === 'seed') {
    await runSeed(db, redis, config);
    console.log('[cli] Database seeded and Redis routes synced.');
    return 0;
  }

  if (cmd === 'modules:sync-redis') {
    const count = await syncAllRoutes(db, redis);
    console.log(`Synced ${count} module route/access entries to Redis.`);
    return 0;
  }

  if (cmd === 'cams:create-admin') {
    const rawEmail = rest.find((a) => !a.startsWith('--')) || '';
    const email = rawEmail.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      console.error('Invalid email address.');
      return 1;
    }

    const password = getFlag(rest, 'password') || '';
    if (password.length < 10) {
      console.error('Password must be at least 10 characters (pass --password=<secret>).');
      return 1;
    }

    const name = (getFlag(rest, 'name') || 'Super Admin').trim();
    const shouldReset = rest.includes('--reset');
    const existing = await db<UserRow>('users').where('email', email).first();

    if (existing) {
      if (!shouldReset) {
        console.error(`User [${email}] already exists. Pass --reset to update password and promote to super_admin.`);
        return 1;
      }
      await db('users').where('id', existing.id).update({
        password: await hashPassword(password),
        display_name: name || existing.display_name,
        global_role: 'super_admin',
        status: 'active',
        updated_at: new Date(),
      });
      const jwt = new JwtService(db, redis, config);
      await jwt.revokeAllForUser(existing.id);
      console.log(`Updated super_admin [${email}] and revoked existing sessions.`);
      return 0;
    }

    const now = new Date();
    await insertReturningId(db, 'users', {
      email,
      password: await hashPassword(password),
      display_name: name || 'Super Admin',
      avatar: null,
      global_role: 'super_admin',
      status: 'active',
      created_at: now,
      updated_at: now,
    });
    console.log(`Created super_admin [${email}].`);
    return 0;
  }

  console.error(`Unknown command: ${cmd || '(none)'}. Available: migrate, migrate:fresh, seed, modules:sync-redis, cams:create-admin, modular:health`);
  return 1;
}

let exitCode = 0;
try {
  exitCode = await main();
} catch (err) {
  console.error('[cli] Error:', (err as Error).message);
  exitCode = 1;
} finally {
  redis?.disconnect();
  await db.destroy().catch(() => {});
}
process.exit(exitCode);
