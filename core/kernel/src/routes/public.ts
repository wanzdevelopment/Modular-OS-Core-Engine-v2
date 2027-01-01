import { randomBytes } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import type { Knex } from 'knex';
import type { Redis } from 'ioredis';
import type { KernelConfig } from '../config.js';
import { toBool } from '../db/knex.js';
import { pingRedis } from '../services/redis.js';
import { deriveInternalRoutesToken, safeEqualHex } from '../services/crypto.js';
import { syncAllRoutes } from '../services/registrySync.js';
import { getSiteConfig } from '../services/siteSettings.js';
import type { JwtService } from '../services/jwt.js';
import type { AuthedRequest } from '../middleware/auth.js';
import type { ExtensionRow, ModuleRow } from '../types.js';

export const SSE_TICKET_PREFIX = 'sse:ticket:';

export function registerPublicRoutes(
  app: FastifyInstance,
  deps: {
    db: Knex;
    redis: Redis | null;
    jwt: JwtService;
    config: KernelConfig;
    auth: {
      resolveOptionalUser: (req: AuthedRequest) => Promise<import('../types.js').UserRow | null>;
      camsAuth: (req: AuthedRequest, reply: import('fastify').FastifyReply) => Promise<void>;
    };
  }
) {
  const { db, redis, jwt, config, auth } = deps;

  app.get('/api/health', async (req, reply) => {
    const checks: Record<string, unknown> = {
      kernel: 'healthy',
      node_version: process.version,
      timestamp: new Date().toISOString(),
      database: 'disconnected',
      database_driver: config.db.connection,
      redis: 'disconnected',
    };

    try {
      await db.raw('SELECT 1');
      checks.database = 'connected';
    } catch (err) {
      console.error('[core-kernel] Health check database error:', (err as Error).message);
      checks.database = config.appDebug ? `error: ${(err as Error).message}` : 'error';
    }

    if (await pingRedis(redis)) {
      checks.redis = 'connected';
    }

    const isOk = checks.database === 'connected' && checks.redis === 'connected';
    const payload: Record<string, unknown> = { status: isOk ? 'ok' : 'degraded' };

    const user = await auth.resolveOptionalUser(req as AuthedRequest);
    if (user && (user.global_role === 'super_admin' || user.global_role === 'admin')) {
      payload.checks = checks;
    }

    return reply.code(isOk ? 200 : 503).send(payload);
  });

  app.get('/api/bootstrap', async (req) => {
    const user = await auth.resolveOptionalUser(req as AuthedRequest);
    const allActiveRows = await db<ModuleRow>('modules_registry')
      .where('is_active', true)
      .select(
        'id',
        'module_id',
        'name',
        'frontend_type',
        'remote_entry_url',
        'is_active',
        'is_default_home',
        'requires_auth'
      );

    const allActive = allActiveRows.map((r) => ({
      id: Number(r.id),
      module_id: r.module_id,
      name: r.name,
      frontend_type: r.frontend_type,
      remote_entry_url: r.remote_entry_url,
      url: r.remote_entry_url,
      is_active: toBool(r.is_active),
      is_default_home: toBool(r.is_default_home),
      requires_auth: toBool(r.requires_auth),
    }));

    const rawHome = allActive.find((m) => m.is_default_home) ?? null;
    let modules = allActive;
    let defaultHome: Record<string, unknown> | null = rawHome;

    if (!user) {
      modules = allActive.filter((m) => !m.requires_auth);
      defaultHome = rawHome
        ? rawHome.requires_auth
          ? {
              id: rawHome.id,
              module_id: rawHome.module_id,
              name: rawHome.name,
              requires_auth: true,
              is_default_home: true,
            }
          : rawHome
        : null;
    }

    const extQuery = db<ExtensionRow>('extensions_registry')
      .where('is_active', true)
      .select('id', 'identifier', 'name', 'slot', 'entry_url', 'is_active');
    if (!user) {
      extQuery.whereNot('identifier', 'notification-center');
    }
    const extensions = (await extQuery).map((r) => ({
      id: Number(r.id),
      identifier: r.identifier,
      name: r.name,
      slot: r.slot ?? null,
      entry_url: r.entry_url ?? null,
      is_active: toBool(r.is_active),
    }));

    const site = await getSiteConfig(db);
    if (!user && Array.isArray(site.public_nav)) {
      const visibleIds = new Set(modules.map((m) => m.module_id));
      site.public_nav = site.public_nav.filter((item) => item && visibleIds.has(item.module_id));
    }

    return {
      success: true,
      modules,
      default_home: defaultHome,
      extensions,
      site,
    };
  });

  // Internal-only route table endpoint (not proxied by Nginx/Caddy) for module-proxy recovery.
  app.get('/internal/routes', async (req, reply) => {
    const provided = String(req.headers['x-internal-token'] || '');
    const expected = deriveInternalRoutesToken(config.jwt.secret);
    if (!config.jwt.secret || !safeEqualHex(provided, expected)) {
      return reply.code(403).send({ success: false, error_code: 'FORBIDDEN' });
    }

    const rows = await db<ModuleRow>('modules_registry').select(
      'module_id',
      'backend_url',
      'is_active',
      'requires_auth'
    );

    const backend: Record<string, { url: string; requires_auth: boolean }> = {};
    const access: Record<string, { active: boolean; requires_auth: boolean }> = {};

    for (const row of rows) {
      const isActive = toBool(row.is_active);
      const requiresAuth = toBool(row.requires_auth);
      access[row.module_id] = { active: isActive, requires_auth: requiresAuth };
      if (isActive && row.backend_url) {
        backend[row.module_id] = {
          url: row.backend_url.replace(/\/+$/, ''),
          requires_auth: requiresAuth,
        };
      }
    }

    // Best-effort repopulation so subsequent Redis reads hit cache directly.
    await syncAllRoutes(db, redis).catch(() => {});

    return { success: true, backend, access };
  });

  app.post(
    '/api/events/ticket',
    {
      preHandler: [auth.camsAuth],
      config: { rateLimit: { max: 30, timeWindow: '1 minute' } },
    },
    async (req, reply) => {
      const authed = req as AuthedRequest;
      const user = authed.authUser!;
      const token = authed.camsToken || '';

      let decoded;
      try {
        decoded = await jwt.decode(token);
      } catch {
        return reply.code(401).send({
          success: false,
          error_code: 'INVALID_OR_REVOKED_TOKEN',
          message: 'Authentication token is invalid or revoked.',
        });
      }

      const ticket = randomBytes(24).toString('hex');
      const ttl = config.eventBus.sseTicketTtlSeconds;
      const claims = {
        sub: String(user.id),
        user_id: Number(user.id),
        jti: decoded.jti ?? null,
        iat: decoded.iat,
        iat_ms: decoded.iat_ms,
        global_role: user.global_role,
        role: user.global_role,
      };

      if (!redis) {
        return reply.code(503).send({
          success: false,
          error_code: 'TICKET_STORE_UNAVAILABLE',
          message: 'Realtime ticket service is temporarily unavailable.',
        });
      }

      try {
        await redis.setex(`${SSE_TICKET_PREFIX}${ticket}`, ttl, JSON.stringify(claims));
      } catch (err) {
        console.error('[core-kernel] Failed to issue SSE ticket:', (err as Error).message);
        return reply.code(503).send({
          success: false,
          error_code: 'TICKET_STORE_UNAVAILABLE',
          message: 'Realtime ticket service is temporarily unavailable.',
        });
      }

      return reply.code(201).send({ success: true, ticket, expires_in: ttl });
    }
  );

  app.post(
    '/api/modules/:moduleId/token',
    {
      preHandler: [auth.camsAuth],
      config: { rateLimit: { max: 30, timeWindow: '1 minute' } },
    },
    async (req, reply) => {
      const { moduleId } = req.params as { moduleId: string };
      if (!/^[a-z0-9][a-z0-9\-_]*$/.test(moduleId)) {
        return reply.code(422).send({ success: false, message: 'Invalid module ID.' });
      }

      const moduleRow = await db<ModuleRow>('modules_registry')
        .where('module_id', moduleId)
        .where('is_active', true)
        .first();
      if (!moduleRow) {
        return reply.code(404).send({ success: false, message: 'Active module not found.' });
      }

      const issued = await jwt.issueModuleToken((req as AuthedRequest).authUser!, moduleId, 300);
      return {
        success: true,
        module_id: moduleId,
        token: issued.token,
        expires_in: issued.expires_in,
      };
    }
  );
}
