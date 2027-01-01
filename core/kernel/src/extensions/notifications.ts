import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { Knex } from 'knex';
import { z } from 'zod';
import { insertReturningId, toIso } from '../db/knex.js';
import type { AuthedRequest } from '../middleware/auth.js';
import type { EventBusService } from '../services/eventBus.js';
import type { UserRole } from '../types.js';

const sendSchema = z.object({
  title: z.string().min(1).max(150),
  message: z.string().min(1).max(2000),
  type: z.enum(['info', 'success', 'warning', 'error']).optional(),
  target_user_id: z.preprocess(
    (v) => (v === '' || v === null || v === undefined ? null : v),
    z.coerce.number().int().positive().nullable().optional()
  ),
});

export function registerNotificationsExtension(
  app: FastifyInstance,
  deps: {
    db: Knex;
    eventBus: EventBusService;
    camsAuth: (req: AuthedRequest, reply: FastifyReply) => Promise<void>;
    requireRole: (...roles: UserRole[]) => (req: AuthedRequest, reply: FastifyReply) => Promise<void>;
    checkExtensionActive: (identifier: string) => (req: FastifyRequest, reply: FastifyReply) => Promise<void>;
  }
) {
  const { db, eventBus, camsAuth, requireRole, checkExtensionActive } = deps;
  const activeGuard = checkExtensionActive('notification-center');

  app.get('/api/extensions/notifications', { preHandler: [activeGuard, camsAuth] }, async (req) => {
    const userId = Number((req as AuthedRequest).authUser!.id);
    const rows = await db('user_notifications')
      .where('user_id', userId)
      .orderBy('id', 'desc')
      .limit(30)
      .select('*');

    const countRow = await db('user_notifications')
      .where('user_id', userId)
      .whereNull('read_at')
      .count<{ count: string | number }>({ count: '*' })
      .first();

    return {
      success: true,
      unread_count: Number(countRow?.count ?? 0),
      notifications: rows.map((n) => ({
        id: Number(n.id),
        title: n.title,
        message: n.message,
        type: n.type,
        read_at: toIso(n.read_at),
        timestamp: toIso(n.created_at),
      })),
    };
  });

  app.post('/api/extensions/notifications/read-all', { preHandler: [activeGuard, camsAuth] }, async (req) => {
    const userId = Number((req as AuthedRequest).authUser!.id);
    const updated = await db('user_notifications')
      .where('user_id', userId)
      .whereNull('read_at')
      .update({ read_at: new Date() });

    return { success: true, updated_count: Number(updated) };
  });

  app.post('/api/extensions/notifications/:id/read', { preHandler: [activeGuard, camsAuth] }, async (req, reply) => {
    const { id } = req.params as { id: string };
    if (!/^\d+$/.test(id)) {
      return reply.code(404).send({ success: false, message: 'Notification not found.' });
    }

    const userId = Number((req as AuthedRequest).authUser!.id);
    const notif = await db('user_notifications')
      .where('id', Number(id))
      .where('user_id', userId)
      .first();

    if (!notif) {
      return reply.code(404).send({ success: false, message: 'Notification not found.' });
    }

    let readAt = notif.read_at ? new Date(notif.read_at) : null;
    if (!readAt) {
      readAt = new Date();
      await db('user_notifications').where('id', notif.id).update({ read_at: readAt });
    }

    return {
      success: true,
      id: Number(notif.id),
      read_at: readAt.toISOString(),
    };
  });

  app.post(
    '/api/extensions/notifications/send',
    { preHandler: [activeGuard, camsAuth, requireRole('super_admin', 'admin')] },
    async (req, reply) => {
      const parsed = sendSchema.safeParse(req.body);
      if (!parsed.success) {
        return reply.code(422).send({
          success: false,
          message: 'Validation failed.',
          errors: parsed.error.flatten().fieldErrors,
        });
      }

      const type = parsed.data.type ?? 'info';
      const targetUserId = parsed.data.target_user_id ?? null;
      const now = new Date();

      if (targetUserId !== null) {
        const target = await db('users').where('id', targetUserId).first('id');
        if (!target) {
          return reply.code(422).send({
            success: false,
            message: 'The selected target user id is invalid.',
            errors: { target_user_id: ['The selected target user id is invalid.'] },
          });
        }

        const createdId = await insertReturningId(db, 'user_notifications', {
          user_id: targetUserId,
          title: parsed.data.title,
          message: parsed.data.message,
          type,
          read_at: null,
          created_at: now,
        });

        const eventItem = {
          id: createdId,
          title: parsed.data.title,
          message: parsed.data.message,
          type,
          timestamp: now.toISOString(),
        };
        await eventBus.publish('NOTIFICATION_SENT', eventItem, 'notification-center', 'user', targetUserId);

        return reply.code(201).send({
          success: true,
          delivered_count: 1,
          notification: eventItem,
        });
      }

      // shortcut: per-user fan-out insert; move to broadcast table + read-receipt join when active users exceed 1,000.
      const users = await db('users').where('status', 'active').select('id');
      const rows = users.map((u) => ({
        user_id: Number(u.id),
        title: parsed.data.title,
        message: parsed.data.message,
        type,
        read_at: null,
        created_at: now,
      }));

      if (rows.length > 0) {
        await db.transaction(async (trx) => {
          await trx('user_notifications').insert(rows);
        });
      }

      const eventItem = {
        id: null,
        title: parsed.data.title,
        message: parsed.data.message,
        type,
        timestamp: now.toISOString(),
      };
      await eventBus.publish('NOTIFICATION_SENT', eventItem, 'notification-center', 'public');

      return reply.code(201).send({
        success: true,
        delivered_count: rows.length,
        notification: eventItem,
      });
    }
  );
}
