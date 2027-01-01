import type { FastifyInstance } from 'fastify';
import type { Knex } from 'knex';
import type { Redis } from 'ioredis';
import { z } from 'zod';
import type { KernelConfig } from '../config.js';
import { insertReturningId, serializeModule, toBool, toJsonParam } from '../db/knex.js';
import { recordAuditLog } from '../services/audit.js';
import {
  encryptSecret,
  generateModuleSecret,
  isBackendUrlSafe,
  makeSecretPreview,
  validateSafeEntryUrl,
} from '../services/crypto.js';
import type { EventBusService } from '../services/eventBus.js';
import { deleteBackendRoute, syncBackendRoute } from '../services/registrySync.js';
import type { ModuleRow } from '../types.js';

const MODULE_ID_RE = /^[a-z0-9][a-z0-9\-_]*$/;
const SCOPE_ENUM = z.enum(['public', 'user', 'admin']);
const FRONTEND_ENUM = z.enum(['federation', 'web-component', 'iframe']);

function normalizeOptionalUrl(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed === '' ? null : trimmed;
}

const createModuleSchema = z.object({
  module_id: z.string().min(1).max(100).regex(MODULE_ID_RE),
  name: z.string().min(1).max(150),
  frontend_type: FRONTEND_ENUM.optional(),
  url: z.string().max(500).nullable().optional(),
  remote_entry_url: z.string().max(500).nullable().optional(),
  backend_url: z.string().max(500).nullable().optional(),
  health_url: z.string().max(500).nullable().optional(),
  webhook_url: z.string().max(500).nullable().optional(),
  secret_key: z.string().min(16).max(255).nullable().optional(),
  requires_auth: z.boolean().optional(),
  is_active: z.boolean().optional(),
  is_default_home: z.boolean().optional(),
  allowed_events: z.array(z.string().max(100)).nullable().optional(),
  allowed_scopes: z.array(SCOPE_ENUM).nullable().optional(),
  subscribed_events: z.array(z.string().max(100)).nullable().optional(),
});

const updateModuleSchema = createModuleSchema.partial().omit({ module_id: true, is_default_home: true });

const importManifestSchema = z.object({
  module_id: z.string().min(1).max(100).regex(MODULE_ID_RE),
  name: z.string().min(1).max(150),
  frontend_type: FRONTEND_ENUM.optional(),
  remote_entry_url: z.string().min(1).max(500),
  backend_url: z.string().max(500).nullable().optional(),
  health_url: z.string().max(500).nullable().optional(),
  webhook_url: z.string().max(500).nullable().optional(),
  requires_auth: z.boolean().nullable().optional(),
  is_active: z.boolean().nullable().optional(),
  events: z
    .object({
      emits: z.array(z.string().max(100)).nullable().optional(),
      subscribes: z.array(z.string().max(100)).nullable().optional(),
    })
    .nullable()
    .optional(),
  allowed_events: z.array(z.string().max(100)).nullable().optional(),
  allowed_scopes: z.array(SCOPE_ENUM).nullable().optional(),
  subscribed_events: z.array(z.string().max(100)).nullable().optional(),
});

export function registerAdminModuleRoutes(
  app: FastifyInstance,
  deps: {
    db: Knex;
    redis: Redis | null;
    eventBus: EventBusService;
    config: KernelConfig;
    adminOnly: Array<(req: import('fastify').FastifyRequest, reply: import('fastify').FastifyReply) => Promise<void>>;
    operatorOrAdmin: Array<(req: import('fastify').FastifyRequest, reply: import('fastify').FastifyReply) => Promise<void>>;
  }
) {
  const { db, redis, eventBus, config, adminOnly, operatorOrAdmin } = deps;

  async function validateUrls(
    entryUrl: string | undefined | null,
    backendUrl: string | undefined | null,
    healthUrl: string | undefined | null,
    webhookUrl: string | undefined | null
  ): Promise<Record<string, string[]> | null> {
    const errors: Record<string, string[]> = {};
    if (entryUrl !== undefined && entryUrl !== null && entryUrl.trim() !== '') {
      const err = validateSafeEntryUrl(entryUrl, config);
      if (err) errors.remote_entry_url = [`URL remote_entry_url ${err}.`];
    }
    for (const [field, val] of [
      ['backend_url', backendUrl],
      ['health_url', healthUrl],
      ['webhook_url', webhookUrl],
    ] as const) {
      if (typeof val === 'string' && val.trim() !== '') {
        const err = await isBackendUrlSafe(val.trim(), config);
        if (err) errors[field] = [`Invalid ${field}: ${err}.`];
      }
    }
    return Object.keys(errors).length > 0 ? errors : null;
  }

  // Read-only health probe (admin + super_admin)
  app.get('/api/admin/modules/health', { preHandler: operatorOrAdmin }, async () => {
    const modules = await db<ModuleRow>('modules_registry').orderBy('id', 'asc').select('*');
    const results = modules.map((m) => ({
      module_id: m.module_id,
      name: m.name,
      is_active: toBool(m.is_active),
      health_url: m.health_url ?? null,
      status: toBool(m.is_active) ? 'static' : 'disabled',
      http_status: null as number | null,
      latency_ms: null as number | null,
      error: null as string | null,
    }));

    const probeTargets: Array<{ idx: number; url: string }> = [];
    for (let i = 0; i < modules.length; i++) {
      const m = modules[i];
      if (!toBool(m.is_active) || !m.health_url) continue;
      const ssrfErr = await isBackendUrlSafe(m.health_url, config);
      if (ssrfErr) {
        results[i].status = 'unhealthy';
        results[i].error = `Blocked URL: ${ssrfErr}`;
      } else {
        probeTargets.push({ idx: i, url: m.health_url });
      }
    }

    if (probeTargets.length > 0) {
      await Promise.allSettled(
        probeTargets.map(async ({ idx, url }) => {
          const t0 = performance.now();
          try {
            const resp = await fetch(url, {
              method: 'GET',
              redirect: 'manual',
              signal: AbortSignal.timeout(2000),
              headers: { Accept: 'application/json' },
            });
            // Cap response drain safely to 64 KB
            const reader = resp.body?.getReader();
            if (reader) {
              let bytes = 0;
              while (bytes < 65536) {
                const { done, value } = await reader.read();
                if (done) break;
                bytes += value?.byteLength ?? 0;
              }
              reader.cancel().catch(() => {});
            }
            results[idx].latency_ms = Math.round(performance.now() - t0);
            results[idx].http_status = resp.status;
            results[idx].status = resp.status >= 200 && resp.status < 300 ? 'healthy' : 'unhealthy';
          } catch (err) {
            results[idx].latency_ms = Math.round(performance.now() - t0);
            results[idx].status = 'unhealthy';
            results[idx].error = (err as Error).message.slice(0, 120);
          }
        })
      );
    }

    return {
      success: true,
      probed_at: new Date().toISOString(),
      modules: results,
    };
  });

  app.get('/api/admin/modules', { preHandler: adminOnly }, async () => {
    const rows = await db<ModuleRow>('modules_registry').orderBy('id', 'desc').select('*');
    return { success: true, modules: rows.map(serializeModule) };
  });

  app.post('/api/admin/modules', { preHandler: adminOnly }, async (req, reply) => {
    const parsed = createModuleSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(422).send({
        success: false,
        message: 'Validation failed.',
        errors: parsed.error.flatten().fieldErrors,
      });
    }

    const data = parsed.data;
    const entryUrl = (data.remote_entry_url ?? data.url ?? '').trim();
    if (!entryUrl) {
      return reply.code(422).send({
        success: false,
        message: 'remote_entry_url is required.',
        errors: { remote_entry_url: ['Field remote_entry_url is required.'] },
      });
    }

    const urlErrors = await validateUrls(entryUrl, data.backend_url, data.health_url, data.webhook_url);
    if (urlErrors) {
      return reply.code(422).send({ success: false, message: 'Invalid URL.', errors: urlErrors });
    }

    const isActive = data.is_active ?? true;
    const isDefaultHome = data.is_default_home ?? false;
    if (!isActive && isDefaultHome) {
      return reply.code(422).send({
        success: false,
        message: 'Cannot set a disabled module as the Default Home page.',
      });
    }

    const existing = await db('modules_registry').where('module_id', data.module_id).first();
    if (existing) {
      return reply.code(422).send({
        success: false,
        message: 'The module id has already been taken.',
        errors: { module_id: ['The module id has already been taken.'] },
      });
    }

    const plainSecret = data.secret_key ? data.secret_key : generateModuleSecret();
    const now = new Date();
    const requiresAuth = data.requires_auth ?? false;

    const id = await db.transaction(async (trx) => {
      if (isDefaultHome) {
        await trx('modules_registry').update({ is_default_home: false });
      }
      return insertReturningId(trx, 'modules_registry', {
        module_id: data.module_id,
        name: data.name,
        frontend_type: data.frontend_type ?? 'iframe',
        remote_entry_url: entryUrl,
        backend_url: normalizeOptionalUrl(data.backend_url),
        health_url: normalizeOptionalUrl(data.health_url),
        webhook_url: normalizeOptionalUrl(data.webhook_url),
        secret_key_encrypted: encryptSecret(plainSecret, config.appKey),
        secret_key_preview: makeSecretPreview(plainSecret),
        requires_auth: requiresAuth,
        is_active: isActive,
        is_default_home: isDefaultHome,
        allowed_events: data.allowed_events !== undefined ? toJsonParam(data.allowed_events) : null,
        allowed_scopes: data.allowed_scopes !== undefined ? toJsonParam(data.allowed_scopes) : null,
        subscribed_events: data.subscribed_events !== undefined ? toJsonParam(data.subscribed_events) : null,
        created_at: now,
        updated_at: now,
      });
    });

    const row = (await db<ModuleRow>('modules_registry').where('id', id).first())!;
    await syncBackendRoute(redis, row);
    await recordAuditLog(db, req, 'module.created', 'module', row.module_id, {
      frontend_type: row.frontend_type,
      has_backend: Boolean(row.backend_url),
    });

    await eventBus.publish(
      'MODULE_REGISTERED',
      requiresAuth
        ? { module_id: row.module_id, name: row.name }
        : { module_id: row.module_id, name: row.name, url: row.remote_entry_url },
      'core-admin',
      requiresAuth ? 'admin' : 'public'
    );

    return reply.code(201).send({
      success: true,
      message: `Module [${row.name}] registered successfully. Save the secret key now (shown once).`,
      module: serializeModule(row),
      issued_secret: plainSecret,
    });
  });

  app.post('/api/admin/modules/import-manifest', { preHandler: adminOnly }, async (req, reply) => {
    const parsed = importManifestSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(422).send({
        success: false,
        message: 'Validation failed.',
        errors: parsed.error.flatten().fieldErrors,
      });
    }

    const data = parsed.data;
    const urlErrors = await validateUrls(
      data.remote_entry_url,
      data.backend_url,
      data.health_url,
      data.webhook_url
    );
    if (urlErrors) {
      return reply.code(422).send({ success: false, message: 'Invalid URL.', errors: urlErrors });
    }

    const allowedEvents =
      data.events && 'emits' in data.events
        ? data.events.emits ?? null
        : data.allowed_events !== undefined
          ? data.allowed_events
          : null;
    const subscribedEvents =
      data.events && 'subscribes' in data.events
        ? data.events.subscribes ?? null
        : data.subscribed_events !== undefined
          ? data.subscribed_events
          : null;

    const attributes: Record<string, unknown> = {
      name: data.name,
      frontend_type: data.frontend_type ?? 'iframe',
      remote_entry_url: data.remote_entry_url.trim(),
      backend_url: normalizeOptionalUrl(data.backend_url),
      health_url: normalizeOptionalUrl(data.health_url),
      webhook_url: normalizeOptionalUrl(data.webhook_url),
      requires_auth: data.requires_auth ?? false,
      is_active: data.is_active ?? true,
      allowed_events: toJsonParam(allowedEvents),
      subscribed_events: toJsonParam(subscribedEvents),
      updated_at: new Date(),
    };
    if (data.allowed_scopes !== undefined) {
      attributes.allowed_scopes = toJsonParam(data.allowed_scopes);
    }

    const existing = await db<ModuleRow>('modules_registry').where('module_id', data.module_id).first();
    if (existing) {
      await db('modules_registry').where('id', existing.id).update(attributes);
      const updated = (await db<ModuleRow>('modules_registry').where('id', existing.id).first())!;
      await syncBackendRoute(redis, updated);
      await recordAuditLog(db, req, 'module.imported', 'module', updated.module_id, { mode: 'updated' });
      await eventBus.publish('MODULE_UPDATED', { module_id: updated.module_id }, 'core-admin');
      return {
        success: true,
        action: 'updated',
        message: `Manifest updated existing module [${updated.module_id}]. Secret unchanged.`,
        module: serializeModule(updated),
      };
    }

    const plainSecret = generateModuleSecret();
    const id = await insertReturningId(db, 'modules_registry', {
      ...attributes,
      module_id: data.module_id,
      secret_key_encrypted: encryptSecret(plainSecret, config.appKey),
      secret_key_preview: makeSecretPreview(plainSecret),
      is_default_home: false,
      created_at: new Date(),
    });
    const created = (await db<ModuleRow>('modules_registry').where('id', id).first())!;
    await syncBackendRoute(redis, created);
    await recordAuditLog(db, req, 'module.imported', 'module', created.module_id, { mode: 'created' });
    const reqAuth = toBool(created.requires_auth);
    await eventBus.publish(
      'MODULE_REGISTERED',
      reqAuth
        ? { module_id: created.module_id, name: created.name }
        : { module_id: created.module_id, name: created.name, url: created.remote_entry_url },
      'core-admin',
      reqAuth ? 'admin' : 'public'
    );

    return reply.code(201).send({
      success: true,
      action: 'created',
      message: `Manifest registered module [${created.module_id}]. Save the issued secret now.`,
      module: serializeModule(created),
      issued_secret: plainSecret,
    });
  });

  app.put('/api/admin/modules/:id', { preHandler: adminOnly }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const existing = await db<ModuleRow>('modules_registry').where('id', Number(id)).first();
    if (!existing) return reply.code(404).send({ success: false, message: 'Module not found.' });

    const parsed = updateModuleSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(422).send({
        success: false,
        message: 'Validation failed.',
        errors: parsed.error.flatten().fieldErrors,
      });
    }

    const data = parsed.data;
    const entryUrl = data.remote_entry_url ?? data.url;
    const urlErrors = await validateUrls(entryUrl, data.backend_url, data.health_url, data.webhook_url);
    if (urlErrors) {
      return reply.code(422).send({ success: false, message: 'Invalid URL.', errors: urlErrors });
    }

    const updates: Record<string, unknown> = { updated_at: new Date() };
    const touchedFields: string[] = [];

    for (const field of ['name', 'frontend_type', 'requires_auth', 'is_active'] as const) {
      if (data[field] !== undefined) {
        updates[field] = data[field];
        touchedFields.push(field);
      }
    }
    for (const field of ['allowed_events', 'allowed_scopes', 'subscribed_events'] as const) {
      if (data[field] !== undefined) {
        updates[field] = toJsonParam(data[field]);
        touchedFields.push(field);
      }
    }
    for (const field of ['backend_url', 'health_url', 'webhook_url'] as const) {
      if (data[field] !== undefined) {
        updates[field] = normalizeOptionalUrl(data[field]);
        touchedFields.push(field);
      }
    }
    if (typeof entryUrl === 'string' && entryUrl.trim() !== '') {
      updates.remote_entry_url = entryUrl.trim();
      touchedFields.push('remote_entry_url');
    }

    let issuedSecret: string | null = null;
    if (data.secret_key) {
      issuedSecret = data.secret_key;
      updates.secret_key_encrypted = encryptSecret(issuedSecret, config.appKey);
      updates.secret_key_preview = makeSecretPreview(issuedSecret);
      touchedFields.push('secret_key_encrypted', 'secret_key_preview');
    }

    if (data.is_active === false) {
      updates.is_default_home = false;
    }

    await db('modules_registry').where('id', existing.id).update(updates);
    const fresh = (await db<ModuleRow>('modules_registry').where('id', existing.id).first())!;
    await syncBackendRoute(redis, fresh);
    await recordAuditLog(db, req, 'module.updated', 'module', fresh.module_id, { fields: touchedFields });
    await eventBus.publish('MODULE_UPDATED', { module_id: fresh.module_id }, 'core-admin');

    const response: Record<string, unknown> = {
      success: true,
      message: `Module [${fresh.name}] updated.`,
      module: serializeModule(fresh),
    };
    if (issuedSecret) response.issued_secret = issuedSecret;
    return response;
  });

  app.post('/api/admin/modules/:id/rotate-secret', { preHandler: adminOnly }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const existing = await db<ModuleRow>('modules_registry').where('id', Number(id)).first();
    if (!existing) return reply.code(404).send({ success: false, message: 'Module not found.' });

    const newSecret = generateModuleSecret();
    await db('modules_registry').where('id', existing.id).update({
      secret_key_encrypted: encryptSecret(newSecret, config.appKey),
      secret_key_preview: makeSecretPreview(newSecret),
      updated_at: new Date(),
    });
    const fresh = (await db<ModuleRow>('modules_registry').where('id', existing.id).first())!;
    await recordAuditLog(db, req, 'module.secret_rotated', 'module', fresh.module_id);
    await eventBus.publish('MODULE_SECRET_ROTATED', { module_id: fresh.module_id }, 'core-admin');

    return {
      success: true,
      message: `Rotated secret key for module [${fresh.name}]. Save the new secret now.`,
      module: serializeModule(fresh),
      issued_secret: newSecret,
    };
  });

  app.delete('/api/admin/modules/:id', { preHandler: adminOnly }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const existing = await db<ModuleRow>('modules_registry').where('id', Number(id)).first();
    if (!existing) return reply.code(404).send({ success: false, message: 'Module not found.' });

    await db('modules_registry').where('id', existing.id).delete();
    await deleteBackendRoute(redis, existing.module_id);
    await recordAuditLog(db, req, 'module.deleted', 'module', existing.module_id);
    await eventBus.publish('MODULE_DELETED', { module_id: existing.module_id }, 'core-admin');

    return {
      success: true,
      message: `Module [${existing.name}] removed from the registry.`,
    };
  });

  app.put('/api/admin/modules/:id/toggle', { preHandler: adminOnly }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const existing = await db<ModuleRow>('modules_registry').where('id', Number(id)).first();
    if (!existing) return reply.code(404).send({ success: false, message: 'Module not found.' });

    const nextActive = !toBool(existing.is_active);
    const updates: Record<string, unknown> = { is_active: nextActive, updated_at: new Date() };
    if (!nextActive && toBool(existing.is_default_home)) {
      updates.is_default_home = false;
    }

    await db('modules_registry').where('id', existing.id).update(updates);
    const fresh = (await db<ModuleRow>('modules_registry').where('id', existing.id).first())!;
    await syncBackendRoute(redis, fresh);
    await recordAuditLog(db, req, 'module.toggled', 'module', fresh.module_id, { is_active: nextActive });
    await eventBus.publish(
      'MODULE_STATUS_CHANGED',
      { module_id: fresh.module_id, is_active: nextActive },
      'core-admin'
    );

    return {
      success: true,
      message: `Module [${fresh.name}] is now ${nextActive ? 'ENABLED' : 'DISABLED'}.`,
      module: serializeModule(fresh),
    };
  });

  app.put('/api/admin/modules/:id/set-home', { preHandler: adminOnly }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const target = await db<ModuleRow>('modules_registry').where('id', Number(id)).first();
    if (!target) return reply.code(404).send({ success: false, message: 'Module not found.' });
    if (!toBool(target.is_active)) {
      return reply.code(400).send({
        success: false,
        message: 'Cannot set a disabled module as the Default Home page.',
      });
    }

    await db.transaction(async (trx) => {
      await trx('modules_registry').whereNot('id', target.id).update({ is_default_home: false });
      await trx('modules_registry').where('id', target.id).update({ is_default_home: true, updated_at: new Date() });
    });

    const fresh = (await db<ModuleRow>('modules_registry').where('id', target.id).first())!;
    await recordAuditLog(db, req, 'module.home_changed', 'module', fresh.module_id, { is_default_home: true });
    await eventBus.publish('MODULE_HOME_CHANGED', { module_id: fresh.module_id }, 'core-admin');

    return {
      success: true,
      message: `Set module [${fresh.name}] as the Default Home page.`,
      module: serializeModule(fresh),
    };
  });

  app.put('/api/admin/modules/:id/unset-home', { preHandler: adminOnly }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const target = await db<ModuleRow>('modules_registry').where('id', Number(id)).first();
    if (!target) return reply.code(404).send({ success: false, message: 'Module not found.' });

    await db('modules_registry').where('id', target.id).update({ is_default_home: false, updated_at: new Date() });
    const fresh = (await db<ModuleRow>('modules_registry').where('id', target.id).first())!;
    await recordAuditLog(db, req, 'module.home_changed', 'module', fresh.module_id, { is_default_home: false });
    await eventBus.publish('MODULE_HOME_CHANGED', { module_id: null }, 'core-admin');

    return {
      success: true,
      message: 'Default home module unset. Root route now displays the maintenance screen.',
      module: serializeModule(fresh),
    };
  });
}
