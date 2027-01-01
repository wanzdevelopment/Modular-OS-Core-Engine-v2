import type { FastifyReply, FastifyRequest } from 'fastify';
import type { Knex } from 'knex';
import type { KernelConfig } from '../config.js';
import { toBool } from '../db/knex.js';
import type { JwtService } from '../services/jwt.js';
import type { UserRole, UserRow } from '../types.js';

export interface AuthedRequest extends FastifyRequest {
  authUser?: UserRow;
  camsToken?: string;
}

export function extractBearerToken(req: FastifyRequest): string {
  const auth = req.headers.authorization;
  if (typeof auth === 'string' && auth.startsWith('Bearer ')) {
    return auth.slice(7).trim();
  }
  return '';
}

export function passesCsrfCheck(req: FastifyRequest, config: KernelConfig): boolean {
  const method = req.method.toUpperCase();
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') return true;
  if (req.headers['x-requested-with'] === 'XMLHttpRequest') return true;

  const origin = typeof req.headers.origin === 'string' ? req.headers.origin.replace(/\/+$/, '') : '';
  if (origin !== '') {
    const allowed = new Set([...config.corsAllowedOrigins, config.appUrl]);
    return allowed.has(origin);
  }
  return false;
}

export function createAuthMiddleware(db: Knex, jwt: JwtService, config: KernelConfig) {
  const extCache = new Map<string, { active: boolean; expiresAt: number }>();

  async function resolveOptionalUser(req: FastifyRequest): Promise<UserRow | null> {
    const bearer = extractBearerToken(req);
    const cookieVal = req.cookies?.[config.cookies.accessName] || '';
    const token = bearer || cookieVal;
    if (!token) return null;
    return jwt.resolveActiveUser(token);
  }

  async function camsAuth(req: AuthedRequest, reply: FastifyReply): Promise<void> {
    const bearer = extractBearerToken(req);
    let token = bearer;
    let viaCookie = false;

    if (!token) {
      const cookieVal = req.cookies?.[config.cookies.accessName] || '';
      if (cookieVal) {
        token = cookieVal;
        viaCookie = true;
      }
    }

    if (!token) {
      return reply.code(401).send({
        success: false,
        error_code: 'AUTH_TOKEN_REQUIRED',
        message: 'Authentication required. Missing token.',
      });
    }

    if (viaCookie && !passesCsrfCheck(req, config)) {
      return reply.code(403).send({
        success: false,
        error_code: 'CSRF_CHECK_FAILED',
        message: 'CSRF validation failed for cookie-authenticated mutation.',
      });
    }

    const user = await jwt.resolveActiveUser(token);
    if (!user) {
      return reply.code(401).send({
        success: false,
        error_code: 'INVALID_OR_REVOKED_TOKEN',
        message: 'Authentication token is invalid, expired, revoked, or user is inactive.',
      });
    }

    req.authUser = user;
    req.camsToken = token;
  }

  function requireRole(...roles: UserRole[]) {
    return async (req: AuthedRequest, reply: FastifyReply): Promise<void> => {
      if (!req.authUser) {
        return reply.code(401).send({
          success: false,
          error_code: 'AUTH_TOKEN_REQUIRED',
          message: 'Authentication required.',
        });
      }
      if (!roles.includes(req.authUser.global_role)) {
        return reply.code(403).send({
          success: false,
          error_code: 'INSUFFICIENT_ROLE',
          message: 'You do not have permission to perform this action.',
        });
      }
    };
  }

  function invalidateExtensionCache(identifier: string): void {
    extCache.delete(identifier);
  }

  function checkExtensionActive(identifier: string) {
    return async (_req: FastifyRequest, reply: FastifyReply): Promise<void> => {
      const now = Date.now();
      const cached = extCache.get(identifier);
      let active: boolean;
      if (cached && cached.expiresAt > now) {
        active = cached.active;
      } else {
        const row = await db('extensions_registry').where('identifier', identifier).first('is_active');
        active = Boolean(row && toBool(row.is_active));
        extCache.set(identifier, { active, expiresAt: now + 60_000 });
      }
      if (!active) {
        return reply.code(404).send({
          success: false,
          error_code: 'EXTENSION_DISABLED',
          message: `Extension [${identifier}] is currently disabled.`,
        });
      }
    };
  }

  return {
    resolveOptionalUser,
    camsAuth,
    requireRole,
    checkExtensionActive,
    invalidateExtensionCache,
  };
}
