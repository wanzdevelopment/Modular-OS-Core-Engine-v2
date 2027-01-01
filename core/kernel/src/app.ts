import Fastify, { type FastifyInstance } from 'fastify';
import cookie from '@fastify/cookie';
import cors from '@fastify/cors';
import rateLimit from '@fastify/rate-limit';
import type { Knex } from 'knex';
import type { Redis } from 'ioredis';
import type { KernelConfig } from './config.js';
import { createAuthMiddleware } from './middleware/auth.js';
import { createGatekeeperMiddleware, type GatekeeperRequest } from './middleware/gatekeeper.js';
import { EventBusService } from './services/eventBus.js';
import { JwtService } from './services/jwt.js';
import { registerPublicRoutes } from './routes/public.js';
import { registerEventBusRoutes } from './routes/eventBus.js';
import { registerAdminModuleRoutes } from './routes/adminModules.js';
import { registerAdminExtensionRoutes } from './routes/adminExtensions.js';
import { registerAdminUserRoutes } from './routes/adminUsers.js';
import { registerAdminSiteRoutes } from './routes/adminSite.js';
import { registerSeoRoutes } from './routes/seo.js';
import { registerCamsExtension } from './extensions/cams.js';
import { registerNotificationsExtension } from './extensions/notifications.js';

export interface AppDeps {
  db: Knex;
  redis: Redis | null;
  config: KernelConfig;
  enableRateLimit?: boolean;
}

export async function buildApp(deps: AppDeps): Promise<FastifyInstance> {
  const { db, redis, config, enableRateLimit = true } = deps;

  const app = Fastify({
    trustProxy: true,
    bodyLimit: 262_144, // 256 KB
    logger: false,
  });

  // Preserve exact raw JSON body for canonical HMAC-SHA256 verification.
  app.addContentTypeParser('application/json', { parseAs: 'string' }, (req, body, done) => {
    const raw = typeof body === 'string' ? body : body.toString('utf8');
    (req as GatekeeperRequest).rawBody = raw;
    if (raw.trim() === '') {
      done(null, {});
      return;
    }
    try {
      done(null, JSON.parse(raw));
    } catch {
      const err = new Error('Invalid JSON payload.') as Error & { statusCode: number };
      err.statusCode = 400;
      done(err, undefined);
    }
  });

  await app.register(cookie);
  await app.register(cors, {
    credentials: true,
    origin(origin, cb) {
      if (!origin) return cb(null, true);
      const normalized = origin.replace(/\/+$/, '');
      if (config.corsAllowedOrigins.includes(normalized) || normalized === config.appUrl) {
        return cb(null, true);
      }
      return cb(null, false);
    },
  });

  if (enableRateLimit) {
    await app.register(rateLimit, {
      global: false,
      keyGenerator: (req) => req.ip,
      errorResponseBuilder: (_req, ctx) => ({
        statusCode: 429,
        success: false,
        error_code: 'RATE_LIMIT_EXCEEDED',
        message: `Too many requests. Retry in ${ctx.after}.`,
      }),
    });
  }

  const jwt = new JwtService(db, redis, config);
  const eventBus = new EventBusService(db, redis, config);
  const auth = createAuthMiddleware(db, jwt, config);
  const gatekeeper = createGatekeeperMiddleware(db, redis, jwt, config);

  const adminOnly = [auth.camsAuth, auth.requireRole('super_admin')];
  const operatorOrAdmin = [auth.camsAuth, auth.requireRole('super_admin', 'admin')];

  registerSeoRoutes(app, { db, config });
  registerPublicRoutes(app, { db, redis, jwt, config, auth });
  registerEventBusRoutes(app, { eventBus, config, gatekeeper });
  registerAdminModuleRoutes(app, { db, redis, eventBus, config, adminOnly, operatorOrAdmin });
  registerAdminExtensionRoutes(app, {
    db,
    eventBus,
    config,
    invalidateExtensionCache: auth.invalidateExtensionCache,
    adminOnly,
    operatorOrAdmin,
  });
  registerAdminUserRoutes(app, { db, jwt, adminOnly });
  registerAdminSiteRoutes(app, { db, eventBus, adminOnly });
  registerCamsExtension(app, { db, jwt, eventBus, config, camsAuth: auth.camsAuth });
  registerNotificationsExtension(app, {
    db,
    eventBus,
    camsAuth: auth.camsAuth,
    requireRole: auth.requireRole,
    checkExtensionActive: auth.checkExtensionActive,
  });

  // Liveness alias
  app.get('/up', async () => ({ status: 'ok' }));

  app.setErrorHandler((err: Error & { statusCode?: number }, _req, reply) => {
    const status = typeof err.statusCode === 'number' && err.statusCode >= 400 && err.statusCode < 600
      ? err.statusCode
      : 500;
    if (status >= 500) {
      console.error('[core-kernel] Unhandled error:', err.message);
    }
    return reply.code(status).send({
      success: false,
      message: status >= 500 && !config.appDebug ? 'Internal server error.' : err.message,
    });
  });

  return app;
}
