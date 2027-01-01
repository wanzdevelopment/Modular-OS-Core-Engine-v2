import type { FastifyInstance } from 'fastify';
import type { Knex } from 'knex';
import { z } from 'zod';
import type { KernelConfig } from '../config.js';
import { insertReturningId, parseJson, serializeExtension, toBool, toIso } from '../db/knex.js';
import { recordAuditLog } from '../services/audit.js';
import { validateSafeEntryUrl } from '../services/crypto.js';
import type { EventBusService } from '../services/eventBus.js';
import type { ExtensionRow } from '../types.js';

const PROTECTED_EXTENSIONS = new Set(['cams']);

const createExtensionSchema = z.object({
  identifier: z.string().min(1).max(100).regex(/^[a-z0-9][a-z0-9\-_]*$/),
  name: z.string().min(1).max(150),
  slot: z.enum(['header-right', 'global-overlay', 'workspace-banner']).nullable().optional(),
  entry_url: z.string().max(500).nullable().optional(),
  is_active: z.boolean().optional(),
});

export function registerAdminExtensionRoutes(
  app: FastifyInstance,
  deps: {
    db: Knex;
    eventBus: EventBusService;
    config: KernelConfig;
    invalidateExtensionCache: (identifier: string) => void;
    adminOnly: Array<(req: import('fastify').FastifyRequest, reply: import('fastify').FastifyReply) => Promise<void>>;
    operatorOrAdmin: Array<(req: import('fastify').FastifyRequest, reply: import('fastify').FastifyReply) => Promise<void>>;
  }
) {
  const { db, eventBus, config, invalidateExtensionCache, adminOnly, operatorOrAdmin } = deps;

  app.get('/api/admin/extensions', { preHandler: adminOnly }, async () => {
    const rows = await db<ExtensionRow>('extensions_registry').orderBy('id', 'asc').select('*');
    return { success: true, extensions: rows.map(serializeExtension) };
  });

  app.post('/api/admin/extensions', { preHandler: adminOnly }, async (req, reply) => {
    const parsed = createExtensionSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(422).send({
        success: false,
        message: 'Validation failed.',
        errors: parsed.error.flatten().fieldErrors,
      });
    }

    const data = parsed.data;
    if (typeof data.entry_url === 'string' && data.entry_url.trim() !== '') {
      const err = validateSafeEntryUrl(data.entry_url, config);
      if (err) {
        return reply.code(422).send({
          success: false,
          message: `URL entry_url ${err}.`,
          errors: { entry_url: [`URL entry_url ${err}.`] },
        });
      }
    }

    const existing = await db('extensions_registry').where('identifier', data.identifier).first();
    if (existing) {
      return reply.code(422).send({
        success: false,
        message: 'The identifier has already been taken.',
        errors: { identifier: ['The identifier has already been taken.'] },
      });
    }

    const now = new Date();
    const id = await insertReturningId(db, 'extensions_registry', {
      identifier: data.identifier,
      name: data.name,
      slot: data.slot ?? null,
      entry_url: typeof data.entry_url === 'string' && data.entry_url.trim() !== '' ? data.entry_url.trim() : null,
      is_active: data.is_active ?? true,
      created_at: now,
      updated_at: now,
    });
    const row = (await db<ExtensionRow>('extensions_registry').where('id', id).first())!;
    invalidateExtensionCache(row.identifier);
    await recordAuditLog(db, req, 'extension.created', 'extension', row.identifier);
    await eventBus.publish('EXTENSION_REGISTERED', { identifier: row.identifier }, 'core-admin');

    return reply.code(201).send({
      success: true,
      message: `Extension [${row.name}] registered successfully.`,
      extension: serializeExtension(row),
    });
  });

  app.put('/api/admin/extensions/:id/toggle', { preHandler: adminOnly }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const existing = await db<ExtensionRow>('extensions_registry').where('id', Number(id)).first();
    if (!existing) return reply.code(404).send({ success: false, message: 'Extension not found.' });

    const currentlyActive = toBool(existing.is_active);
    if (currentlyActive && PROTECTED_EXTENSIONS.has(existing.identifier)) {
      return reply.code(422).send({
        success: false,
        error_code: 'PROTECTED_EXTENSION',
        message: `Core extension [${existing.identifier}] cannot be disabled because it powers authentication.`,
      });
    }

    const nextActive = !currentlyActive;
    await db('extensions_registry').where('id', existing.id).update({ is_active: nextActive, updated_at: new Date() });
    invalidateExtensionCache(existing.identifier);
    const fresh = (await db<ExtensionRow>('extensions_registry').where('id', existing.id).first())!;
    await recordAuditLog(db, req, 'extension.toggled', 'extension', fresh.identifier, { is_active: nextActive });
    await eventBus.publish(
      'EXTENSION_STATUS_CHANGED',
      { identifier: fresh.identifier, is_active: nextActive },
      'core-admin'
    );

    return {
      success: true,
      message: `Extension [${fresh.name}] is now ${nextActive ? 'ENABLED' : 'DISABLED'}.`,
      extension: serializeExtension(fresh),
    };
  });

  app.delete('/api/admin/extensions/:id', { preHandler: adminOnly }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const existing = await db<ExtensionRow>('extensions_registry').where('id', Number(id)).first();
    if (!existing) return reply.code(404).send({ success: false, message: 'Extension not found.' });

    if (PROTECTED_EXTENSIONS.has(existing.identifier)) {
      return reply.code(422).send({
        success: false,
        error_code: 'PROTECTED_EXTENSION',
        message: `Core extension [${existing.identifier}] cannot be deleted.`,
      });
    }

    await db('extensions_registry').where('id', existing.id).delete();
    invalidateExtensionCache(existing.identifier);
    await recordAuditLog(db, req, 'extension.deleted', 'extension', existing.identifier);
    await eventBus.publish('EXTENSION_DELETED', { identifier: existing.identifier }, 'core-admin');

    return {
      success: true,
      message: `Extension [${existing.name}] removed from the registry.`,
    };
  });

  // Read-only observability (admin + super_admin)
  app.get('/api/admin/event-bus/logs', { preHandler: operatorOrAdmin }, async () => {
    const logs = await eventBus.getRecentEvents(50);
    return { success: true, count: logs.length, logs };
  });

  app.get('/api/admin/audit-logs', { preHandler: operatorOrAdmin }, async () => {
    const rows = await db('audit_logs').orderBy('id', 'desc').limit(50).select('*');
    const logs = rows.map((r) => ({
      id: Number(r.id),
      actor_user_id: r.actor_user_id !== null ? Number(r.actor_user_id) : null,
      actor_email: r.actor_email ?? null,
      action: r.action,
      target_type: r.target_type,
      target_id: r.target_id,
      metadata: parseJson(r.metadata, null),
      ip_address: r.ip_address ?? null,
      created_at: toIso(r.created_at),
    }));
    return { success: true, count: logs.length, logs };
  });
}
