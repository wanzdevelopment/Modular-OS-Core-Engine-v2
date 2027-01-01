import type { Knex } from 'knex';
import type { Redis } from 'ioredis';
import { toBool } from '../db/knex.js';
import type { ModuleRow } from '../types.js';

export const BACKEND_REDIS_PREFIX = 'module:backend:';
export const ACCESS_REDIS_PREFIX = 'module:access:';

export async function syncBackendRoute(redis: Redis | null, moduleRow: ModuleRow): Promise<void> {
  if (!redis) return;
  try {
    const backendKey = `${BACKEND_REDIS_PREFIX}${moduleRow.module_id}`;
    const isActive = toBool(moduleRow.is_active);
    const requiresAuth = toBool(moduleRow.requires_auth);

    if (isActive && moduleRow.backend_url) {
      await redis.set(
        backendKey,
        JSON.stringify({
          url: moduleRow.backend_url.replace(/\/+$/, ''),
          requires_auth: requiresAuth,
        })
      );
    } else {
      await redis.del(backendKey);
    }

    await redis.set(
      `${ACCESS_REDIS_PREFIX}${moduleRow.module_id}`,
      JSON.stringify({
        active: isActive,
        requires_auth: requiresAuth,
      })
    );
  } catch (err) {
    console.warn('[core-kernel] Redis backend route sync failed:', (err as Error).message);
  }
}

export async function deleteBackendRoute(redis: Redis | null, moduleId: string): Promise<void> {
  if (!redis) return;
  try {
    await redis.del(`${BACKEND_REDIS_PREFIX}${moduleId}`, `${ACCESS_REDIS_PREFIX}${moduleId}`);
  } catch (err) {
    console.warn('[core-kernel] Redis backend route delete failed:', (err as Error).message);
  }
}

export async function syncAllRoutes(db: Knex, redis: Redis | null): Promise<number> {
  const modules = await db<ModuleRow>('modules_registry').select('*');
  for (const mod of modules) {
    await syncBackendRoute(redis, mod);
  }
  return modules.length;
}
