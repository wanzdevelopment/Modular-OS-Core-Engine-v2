import type { FastifyRequest } from 'fastify';
import type { Knex } from 'knex';
import { toJsonParam } from '../db/knex.js';
import type { UserRow } from '../types.js';

/**
 * Best-effort audit write so logging issues never block core admin mutations.
 */
export async function recordAuditLog(
  db: Knex,
  req: FastifyRequest | null,
  action: string,
  targetType: string,
  targetId: string,
  metadata: Record<string, unknown> | null = null
): Promise<void> {
  try {
    const user = (req as (FastifyRequest & { authUser?: UserRow }) | null)?.authUser ?? null;
    await db('audit_logs').insert({
      actor_user_id: user?.id ?? null,
      actor_email: user?.email ?? null,
      action,
      target_type: targetType,
      target_id: targetId,
      metadata: metadata && Object.keys(metadata).length > 0 ? toJsonParam(metadata) : null,
      ip_address: req?.ip ?? null,
      created_at: new Date(),
    });
  } catch (err) {
    console.warn('[core-kernel] AuditLog write failed:', (err as Error).message);
  }
}
