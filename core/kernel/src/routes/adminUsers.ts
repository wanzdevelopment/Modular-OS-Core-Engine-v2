import type { FastifyInstance } from 'fastify';
import type { Knex } from 'knex';
import { z } from 'zod';
import { insertReturningId, serializeUser } from '../db/knex.js';
import type { AuthedRequest } from '../middleware/auth.js';
import { recordAuditLog } from '../services/audit.js';
import { hashPassword } from '../services/crypto.js';
import type { JwtService } from '../services/jwt.js';
import type { UserRow } from '../types.js';

const createUserSchema = z.object({
  email: z.string().email().max(150),
  password: z.string().min(10).max(128),
  display_name: z.string().min(1).max(100),
  global_role: z.enum(['user', 'admin', 'super_admin']),
  status: z.enum(['active', 'inactive', 'banned']).optional(),
});

const updateUserSchema = z.object({
  display_name: z.string().min(1).max(100).optional(),
  global_role: z.enum(['user', 'admin', 'super_admin']).optional(),
  status: z.enum(['active', 'inactive', 'banned']).optional(),
  password: z.string().min(10).max(128).nullable().optional(),
});

export function registerAdminUserRoutes(
  app: FastifyInstance,
  deps: {
    db: Knex;
    jwt: JwtService;
    adminOnly: Array<(req: import('fastify').FastifyRequest, reply: import('fastify').FastifyReply) => Promise<void>>;
  }
) {
  const { db, jwt, adminOnly } = deps;

  app.get('/api/admin/users', { preHandler: adminOnly }, async () => {
    const rows = await db<UserRow>('users').orderBy('id', 'desc').select('*');
    return { success: true, users: rows.map(serializeUser) };
  });

  app.post('/api/admin/users', { preHandler: adminOnly }, async (req, reply) => {
    const rawBody = (req.body && typeof req.body === 'object' ? { ...(req.body as Record<string, unknown>) } : {});
    if (typeof rawBody.email === 'string') {
      rawBody.email = rawBody.email.trim().toLowerCase();
    }

    const parsed = createUserSchema.safeParse(rawBody);
    if (!parsed.success) {
      return reply.code(422).send({
        success: false,
        message: 'Validation failed.',
        errors: parsed.error.flatten().fieldErrors,
      });
    }

    const data = parsed.data;
    const existing = await db('users').where('email', data.email).first();
    if (existing) {
      return reply.code(422).send({
        success: false,
        message: 'The email has already been taken.',
        errors: { email: ['The email has already been taken.'] },
      });
    }

    const now = new Date();
    const id = await insertReturningId(db, 'users', {
      email: data.email,
      password: await hashPassword(data.password),
      display_name: data.display_name.trim(),
      global_role: data.global_role,
      status: data.status ?? 'active',
      created_at: now,
      updated_at: now,
    });
    const user = (await db<UserRow>('users').where('id', id).first())!;
    await recordAuditLog(db, req, 'user.created', 'user', String(user.id), {
      email: user.email,
      global_role: user.global_role,
    });

    return reply.code(201).send({
      success: true,
      message: `Created user [${user.email}].`,
      user: serializeUser(user),
    });
  });

  app.put('/api/admin/users/:id', { preHandler: adminOnly }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const parsed = updateUserSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(422).send({
        success: false,
        message: 'Validation failed.',
        errors: parsed.error.flatten().fieldErrors,
      });
    }

    const data = parsed.data;
    const actorId = Number((req as AuthedRequest).authUser?.id);

    const outcome = await db.transaction(async (trx) => {
      const locked = await trx<UserRow>('users').where('id', Number(id)).forUpdate().first();
      if (!locked) return { status: 'not_found' as const };

      const nextRole = data.global_role ?? locked.global_role;
      const nextStatus = data.status ?? locked.status;

      if (Number(locked.id) === actorId && (nextRole !== 'super_admin' || nextStatus !== 'active')) {
        return {
          status: 'error' as const,
          error_code: 'SELF_LOCKOUT_PREVENTED',
          message: 'You cannot demote or suspend your own super_admin account.',
        };
      }

      const losingSuperAdmin =
        locked.global_role === 'super_admin' &&
        locked.status === 'active' &&
        (nextRole !== 'super_admin' || nextStatus !== 'active');

      if (losingSuperAdmin) {
        const other = await trx<UserRow>('users')
          .where('global_role', 'super_admin')
          .where('status', 'active')
          .whereNot('id', locked.id)
          .forUpdate()
          .first();
        if (!other) {
          return {
            status: 'error' as const,
            error_code: 'LAST_SUPER_ADMIN',
            message: 'At least one active super_admin account must remain.',
          };
        }
      }

      const updates: Record<string, unknown> = { updated_at: new Date() };
      const fields: string[] = [];
      if (data.display_name !== undefined) {
        updates.display_name = data.display_name.trim();
        fields.push('display_name');
      }
      if (data.global_role !== undefined) {
        updates.global_role = data.global_role;
        fields.push('global_role');
      }
      if (data.status !== undefined) {
        updates.status = data.status;
        fields.push('status');
      }
      if (data.password) {
        updates.password = await hashPassword(data.password);
        fields.push('password');
      }

      const shouldRevoke = nextRole !== locked.global_role || nextStatus !== 'active' || Boolean(data.password);
      await trx('users').where('id', locked.id).update(updates);
      const fresh = (await trx<UserRow>('users').where('id', locked.id).first())!;
      return { status: 'ok' as const, user: fresh, fields, revoke: shouldRevoke };
    });

    if (outcome.status === 'not_found') {
      return reply.code(404).send({ success: false, message: 'User not found.' });
    }
    if (outcome.status === 'error') {
      return reply.code(422).send({
        success: false,
        error_code: outcome.error_code,
        message: outcome.message,
      });
    }

    if (outcome.revoke) {
      await jwt.revokeAllForUser(outcome.user.id);
    }

    await recordAuditLog(db, req, 'user.updated', 'user', String(outcome.user.id), {
      fields: outcome.fields,
      global_role: outcome.user.global_role,
      status: outcome.user.status,
      sessions_revoked: outcome.revoke,
    });

    return {
      success: true,
      message: `Updated user [${outcome.user.email}].`,
      user: serializeUser(outcome.user),
    };
  });

  app.delete('/api/admin/users/:id', { preHandler: adminOnly }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const actorId = Number((req as AuthedRequest).authUser?.id);

    const outcome = await db.transaction(async (trx) => {
      const locked = await trx<UserRow>('users').where('id', Number(id)).forUpdate().first();
      if (!locked) return { status: 'not_found' as const };

      if (Number(locked.id) === actorId) {
        return {
          status: 'error' as const,
          error_code: 'SELF_LOCKOUT_PREVENTED',
          message: 'You cannot delete your own account.',
        };
      }

      if (locked.global_role === 'super_admin' && locked.status === 'active') {
        const other = await trx<UserRow>('users')
          .where('global_role', 'super_admin')
          .where('status', 'active')
          .whereNot('id', locked.id)
          .forUpdate()
          .first();
        if (!other) {
          return {
            status: 'error' as const,
            error_code: 'LAST_SUPER_ADMIN',
            message: 'At least one active super_admin account must remain.',
          };
        }
      }

      await trx('users').where('id', locked.id).delete();
      return { status: 'ok' as const, userId: String(locked.id), email: locked.email };
    });

    if (outcome.status === 'not_found') {
      return reply.code(404).send({ success: false, message: 'User not found.' });
    }
    if (outcome.status === 'error') {
      return reply.code(422).send({
        success: false,
        error_code: outcome.error_code,
        message: outcome.message,
      });
    }

    await jwt.revokeAllForUser(outcome.userId);
    await recordAuditLog(db, req, 'user.deleted', 'user', outcome.userId, { email: outcome.email });

    return {
      success: true,
      message: `Deleted user [${outcome.email}].`,
    };
  });
}
