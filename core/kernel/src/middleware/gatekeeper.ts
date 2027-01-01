import type { FastifyReply, FastifyRequest } from 'fastify';
import type { Knex } from 'knex';
import type { Redis } from 'ioredis';
import type { KernelConfig } from '../config.js';
import { toBool } from '../db/knex.js';
import { decryptSecret, hmacSha256Hex, safeEqualHex } from '../services/crypto.js';
import type { JwtService } from '../services/jwt.js';
import type { ModuleRow, UserRow } from '../types.js';

export const NONCE_PREFIX = 'gatekeeper:nonce:';
const NONCE_RE = /^[A-Za-z0-9_\-]{8,128}$/;

export interface GatekeeperRequest extends FastifyRequest {
  currentModule?: ModuleRow;
  authUser?: UserRow;
  rawBody?: string;
}

export function createGatekeeperMiddleware(
  db: Knex,
  redis: Redis | null,
  jwt: JwtService,
  config: KernelConfig
) {
  const memoryNonces = new Map<string, number>();

  async function recordNonce(key: string, ttlSeconds: number): Promise<boolean> {
    if (redis) {
      try {
        const res = await redis.set(key, '1', 'EX', ttlSeconds, 'NX');
        return res === 'OK';
      } catch {
        // Fallback to in-memory nonce table if Redis is temporarily down.
      }
    }
    const now = Date.now();
    const existing = memoryNonces.get(key);
    if (existing && existing > now) return false;
    memoryNonces.set(key, now + ttlSeconds * 1000);
    if (memoryNonces.size > 5000) {
      for (const [k, exp] of memoryNonces) {
        if (exp <= now) memoryNonces.delete(k);
      }
    }
    return true;
  }

  return async function gatekeeper(req: GatekeeperRequest, reply: FastifyReply): Promise<void> {
    const moduleId = req.headers['x-module-id'];
    if (typeof moduleId !== 'string' || moduleId.trim() === '') {
      return reply.code(403).send({
        success: false,
        error_code: 'MISSING_MODULE_ID',
        message: 'Zero-Trust error: Missing [X-Module-ID] header.',
      });
    }

    const moduleRow = await db<ModuleRow>('modules_registry').where('module_id', moduleId).first();
    if (!moduleRow || !toBool(moduleRow.is_active)) {
      return reply.code(403).send({
        success: false,
        error_code: 'UNAUTHORIZED_OR_INACTIVE_MODULE',
        message: `Module [${moduleId}] does not exist or is inactive.`,
      });
    }

    req.currentModule = moduleRow;

    const timestamp = req.headers['x-timestamp'];
    if (typeof timestamp !== 'string' || !/^\d+$/.test(timestamp)) {
      return reply.code(403).send({
        success: false,
        error_code: 'MISSING_TIMESTAMP',
        message: 'Anti-Replay error: Missing or invalid [X-Timestamp] header.',
      });
    }

    let requestTime = Number.parseInt(timestamp, 10);
    if (requestTime > 1_000_000_000_000) requestTime = Math.floor(requestTime / 1000);
    const maxSkew = config.gatekeeper.timestampSkewSeconds;
    const nowSec = Math.floor(Date.now() / 1000);
    if (Math.abs(nowSec - requestTime) > maxSkew) {
      return reply.code(403).send({
        success: false,
        error_code: 'REPLAY_ATTACK_DETECTED',
        message: `Request rejected: Timestamp skew exceeds ${maxSkew} seconds (possible replay attack).`,
      });
    }

    const nonce = typeof req.headers['x-nonce'] === 'string' ? req.headers['x-nonce'] : '';
    if (!NONCE_RE.test(nonce)) {
      return reply.code(403).send({
        success: false,
        error_code: 'MISSING_OR_INVALID_NONCE',
        message: 'Anti-Replay error: Missing or invalid [X-Nonce] header.',
      });
    }

    const hmacSignature = req.headers['x-hmac-signature'];
    if (typeof hmacSignature !== 'string' || hmacSignature === '') {
      return reply.code(403).send({
        success: false,
        error_code: 'MISSING_HMAC_SIGNATURE',
        message: 'Anti-Mesh error: Missing [X-HMAC-Signature] header.',
      });
    }

    const secretKey = decryptSecret(moduleRow.secret_key_encrypted, config.appKey);
    if (!secretKey) {
      return reply.code(403).send({
        success: false,
        error_code: 'MODULE_SECRET_NOT_CONFIGURED',
        message: `Zero-Trust error: Module [${moduleId}] has no secret key configured.`,
      });
    }

    const rawBody = req.rawBody ?? '';
    const pathname = (req.url || '/').split('?', 1)[0];
    const canonicalPath = '/' + pathname.replace(/^\/+/, '');
    const canonicalString = `${req.method.toUpperCase()}\n${canonicalPath}\n${timestamp}\n${nonce}\n${rawBody}`;
    const expected = hmacSha256Hex(canonicalString, secretKey);

    if (!safeEqualHex(expected, hmacSignature)) {
      return reply.code(403).send({
        success: false,
        error_code: 'INVALID_HMAC_SIGNATURE',
        message: 'HMAC signature mismatch. Payload may have been tampered with or secret key is incorrect.',
      });
    }

    const okNonce = await recordNonce(`${NONCE_PREFIX}${moduleId}:${nonce}`, config.gatekeeper.nonceTtlSeconds);
    if (!okNonce) {
      return reply.code(403).send({
        success: false,
        error_code: 'REPLAY_NONCE_DETECTED',
        message: 'Request rejected: Nonce has already been used (replay attack).',
      });
    }

    if (toBool(moduleRow.requires_auth)) {
      const authHeader = req.headers.authorization;
      if (typeof authHeader !== 'string' || !authHeader.startsWith('Bearer ')) {
        return reply.code(401).send({
          success: false,
          error_code: 'AUTH_TOKEN_REQUIRED',
          message: `Module [${moduleId}] requires user authentication. Missing Authorization Bearer token.`,
        });
      }
      const user = await jwt.resolveActiveUser(authHeader.slice(7).trim());
      if (!user) {
        return reply.code(401).send({
          success: false,
          error_code: 'INVALID_EXPIRED_TOKEN',
          message: 'JWT token is invalid, expired, revoked, or user account is inactive.',
        });
      }
      req.authUser = user;
    }
  };
}
