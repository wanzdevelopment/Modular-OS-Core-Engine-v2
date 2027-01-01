import type { Knex } from 'knex';
import type { Redis } from 'ioredis';
import type { KernelConfig } from '../config.js';
import { toJsonParam } from './knex.js';
import { encryptSecret, generateModuleSecret, hashPassword, makeSecretPreview } from '../services/crypto.js';
import { syncAllRoutes } from '../services/registrySync.js';

async function upsertByKey(
  db: Knex,
  table: string,
  keyCol: string,
  keyVal: string,
  payload: Record<string, unknown>
): Promise<void> {
  const existing = await db(table).where(keyCol, keyVal).first();
  const now = new Date();
  if (existing) {
    await db(table).where(keyCol, keyVal).update({ ...payload, updated_at: now });
  } else {
    await db(table).insert({ [keyCol]: keyVal, ...payload, created_at: now, updated_at: now });
  }
}

export async function runSeed(db: Knex, redis: Redis | null, config: KernelConfig): Promise<void> {
  if (config.cams.superadminPassword !== '') {
    const passwordHash = await hashPassword(config.cams.superadminPassword);
    await upsertByKey(db, 'users', 'email', config.cams.superadminEmail, {
      password: passwordHash,
      display_name: 'System Administrator',
      avatar: null,
      global_role: 'super_admin',
      status: 'active',
    });
  }

  const emitterSecret = config.starterEmitterSecret || generateModuleSecret();
  await upsertByKey(db, 'modules_registry', 'module_id', 'starter-emitter', {
    name: 'Starter Emitter (BFF + HMAC)',
    frontend_type: 'iframe',
    remote_entry_url: '/modules/starter-emitter/index.html',
    backend_url: 'http://starter-emitter-api:4101',
    health_url: 'http://starter-emitter-api:4101/health',
    secret_key_encrypted: encryptSecret(emitterSecret, config.appKey),
    secret_key_preview: makeSecretPreview(emitterSecret),
    is_active: true,
    is_default_home: false,
    requires_auth: false,
    allowed_events: toJsonParam(['STARTER_MESSAGE_SENT']),
    allowed_scopes: toJsonParam(['public']),
  });

  await upsertByKey(db, 'modules_registry', 'module_id', 'starter-listener', {
    name: 'Starter Listener (Sandboxed Iframe)',
    frontend_type: 'iframe',
    remote_entry_url: '/modules/starter-listener/index.html',
    is_active: true,
    is_default_home: false,
    requires_auth: false,
    allowed_events: toJsonParam([]),
    allowed_scopes: toJsonParam([]),
  });

  await upsertByKey(db, 'extensions_registry', 'identifier', 'cams', {
    name: 'Core Account Management System',
    slot: 'global-overlay',
    is_active: true,
  });

  await upsertByKey(db, 'extensions_registry', 'identifier', 'notification-center', {
    name: 'Notification Center',
    slot: 'header-right',
    is_active: true,
  });

  if (redis) {
    await syncAllRoutes(db, redis);
  }
}
