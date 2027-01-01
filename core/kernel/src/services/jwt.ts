import { randomBytes, randomUUID } from 'node:crypto';
import type { Knex } from 'knex';
import type { Redis } from 'ioredis';
import type { KernelConfig } from '../config.js';
import { sha256Hex, signJwt, verifyJwtSignature } from './crypto.js';
import type { JwtPayload, RefreshTokenRow, UserRow } from '../types.js';

export const REVOKED_PREFIX = 'cams:revoked:';
export const USER_REVOKED_PREFIX = 'cams:revoked_before:';
export const REVOCATION_CHANNEL = 'modular_os_auth_revocations';

export class JwtService {
  private readonly memoryRevokedJti = new Map<string, number>();
  private readonly memoryRevokedBefore = new Map<string, number>();

  constructor(
    private readonly db: Knex,
    private readonly redis: Redis | null,
    private readonly config: KernelConfig
  ) {}

  private async getUserRevokedBefore(userId: number | string): Promise<number | null> {
    const key = String(userId);
    const local = this.memoryRevokedBefore.get(key);
    if (local !== undefined) return local;

    if (this.redis) {
      try {
        const val = await this.redis.get(`${USER_REVOKED_PREFIX}${key}`);
        if (val !== null) return Number.parseInt(val, 10);
      } catch {
        // Fallback cleanly if Redis is transiently unreachable.
      }
    }
    return null;
  }

  private async isJtiRevoked(jti: string): Promise<boolean> {
    const nowSec = Math.floor(Date.now() / 1000);
    const localExp = this.memoryRevokedJti.get(jti);
    if (localExp !== undefined) {
      if (localExp > nowSec) return true;
      this.memoryRevokedJti.delete(jti);
    }

    if (this.redis) {
      try {
        const exists = await this.redis.exists(`${REVOKED_PREFIX}${jti}`);
        return exists >= 1;
      } catch {
        // Ignore transient Redis errors during fallback checks.
      }
    }
    return false;
  }

  async issue(user: UserRow): Promise<{ token: string; expires_in: number; jti: string }> {
    const ttl = this.config.jwt.ttlSeconds;
    let nowMs = Date.now();
    const now = Math.floor(nowMs / 1000);

    const revokedBefore = await this.getUserRevokedBefore(user.id);
    if (revokedBefore !== null) {
      const cutoffMs = revokedBefore < 1_000_000_000_000 ? revokedBefore * 1000 : revokedBefore;
      if (nowMs <= cutoffMs) {
        nowMs = cutoffMs + 1;
      }
    }

    const jti = randomUUID();
    const payload: JwtPayload = {
      iss: this.config.jwt.issuer,
      sub: String(user.id),
      user_id: Number(user.id),
      uuid: String(user.id),
      jti,
      email: user.email,
      display_name: user.display_name,
      avatar: user.avatar ?? null,
      role: user.global_role,
      global_role: user.global_role,
      iat: now,
      iat_ms: nowMs,
      exp: now + ttl,
    };

    return {
      token: signJwt(payload, this.config.jwt.secret),
      expires_in: ttl,
      jti,
    };
  }

  async issueModuleToken(
    user: UserRow,
    moduleId: string,
    ttlSeconds = 300
  ): Promise<{ token: string; expires_in: number; jti: string }> {
    const ttl = Math.max(30, Math.min(900, ttlSeconds));
    let nowMs = Date.now();
    const now = Math.floor(nowMs / 1000);

    const revokedBefore = await this.getUserRevokedBefore(user.id);
    if (revokedBefore !== null) {
      const cutoffMs = revokedBefore < 1_000_000_000_000 ? revokedBefore * 1000 : revokedBefore;
      if (nowMs <= cutoffMs) {
        nowMs = cutoffMs + 1;
      }
    }

    const jti = randomUUID();
    const payload: JwtPayload = {
      iss: this.config.jwt.issuer,
      aud: `module:${moduleId}`,
      typ: 'module_access',
      module_id: moduleId,
      sub: String(user.id),
      user_id: Number(user.id),
      jti,
      email: user.email,
      display_name: user.display_name,
      role: user.global_role,
      global_role: user.global_role,
      iat: now,
      iat_ms: nowMs,
      exp: now + ttl,
    };

    return {
      token: signJwt(payload, this.config.jwt.secret),
      expires_in: ttl,
      jti,
    };
  }

  async issueRefreshToken(
    user: UserRow,
    familyId: string | null = null,
    ip: string | null = null,
    trx?: Knex | Knex.Transaction
  ): Promise<{ token: string; expires_in: number; family_id: string }> {
    const ttl = this.config.jwt.refreshTtlSeconds;
    const family = familyId || randomUUID();
    const plain = 'mosr_' + randomBytes(32).toString('hex');
    const now = new Date();
    const expiresAt = new Date(now.getTime() + ttl * 1000);

    const executor = trx || this.db;
    await executor('refresh_tokens').insert({
      user_id: Number(user.id),
      family_id: family,
      token_hash: sha256Hex(plain),
      expires_at: expiresAt,
      ip_address: ip,
      created_at: now,
    });

    return { token: plain, expires_in: ttl, family_id: family };
  }

  async rotateRefreshToken(
    plainToken: string,
    ip: string | null = null
  ): Promise<{
    user: UserRow;
    access: { token: string; expires_in: number; jti: string };
    refresh: { token: string; expires_in: number; family_id: string };
  } | null> {
    if (!plainToken) return null;
    const hash = sha256Hex(plainToken);

    const outcome = await this.db.transaction(async (trx) => {
      const record = await trx<RefreshTokenRow>('refresh_tokens')
        .where('token_hash', hash)
        .forUpdate()
        .first();

      if (!record) return { status: 'missing' as const };

      if (record.rotated_at !== null || record.revoked_at !== null) {
        await trx('refresh_tokens')
          .where('family_id', record.family_id)
          .whereNull('revoked_at')
          .update({ revoked_at: new Date() });
        return { status: 'reuse' as const, userId: Number(record.user_id), familyId: record.family_id };
      }

      if (new Date(record.expires_at).getTime() <= Date.now()) {
        await trx('refresh_tokens').where('id', record.id).update({ revoked_at: new Date() });
        return { status: 'expired' as const };
      }

      const user = await trx<UserRow>('users')
        .where('id', record.user_id)
        .where('status', 'active')
        .first();

      if (!user) {
        await trx('refresh_tokens')
          .where('family_id', record.family_id)
          .whereNull('revoked_at')
          .update({ revoked_at: new Date() });
        return { status: 'inactive' as const };
      }

      await trx('refresh_tokens').where('id', record.id).update({ rotated_at: new Date() });
      const newRefresh = await this.issueRefreshToken(user, record.family_id, ip, trx);
      return { status: 'ok' as const, user, refresh: newRefresh };
    });

    if (outcome.status === 'reuse') {
      await this.revokeAllForUser(outcome.userId);
      console.warn('[core-kernel] CAMS Security Alert: Refresh token reuse detected; revoked family and active sessions.', {
        user_id: outcome.userId,
        family_id: outcome.familyId,
        ip,
      });
      return null;
    }

    if (outcome.status !== 'ok') return null;

    const access = await this.issue(outcome.user);
    return { user: outcome.user, access, refresh: outcome.refresh };
  }

  async revokeRefreshToken(plainToken: string): Promise<void> {
    if (!plainToken) return;
    const record = await this.db<RefreshTokenRow>('refresh_tokens')
      .where('token_hash', sha256Hex(plainToken))
      .first();
    if (!record) return;
    await this.db('refresh_tokens')
      .where('family_id', record.family_id)
      .whereNull('revoked_at')
      .update({ revoked_at: new Date() });
  }

  async decode(token: string, allowModuleToken = false): Promise<JwtPayload> {
    const decoded = verifyJwtSignature(token, this.config.jwt.secret, this.config.jwt.issuer);
    if (!allowModuleToken && decoded.typ === 'module_access') {
      throw new Error('Scoped module tokens cannot access core endpoints.');
    }

    if (decoded.jti && (await this.isJtiRevoked(decoded.jti))) {
      throw new Error('Token has been revoked.');
    }

    const userId = decoded.sub ?? decoded.user_id;
    if (userId !== undefined && userId !== null) {
      const revokedBefore = await this.getUserRevokedBefore(userId);
      if (revokedBefore !== null) {
        const cutoffMs = revokedBefore < 1_000_000_000_000 ? revokedBefore * 1000 : revokedBefore;
        const tokenMs = typeof decoded.iat_ms === 'number' ? decoded.iat_ms : Number(decoded.iat || 0) * 1000;
        if (tokenMs <= cutoffMs) {
          throw new Error('User session has been revoked.');
        }
      }
    }

    return decoded;
  }

  async revoke(token: string): Promise<void> {
    let decoded: JwtPayload;
    try {
      decoded = verifyJwtSignature(token, this.config.jwt.secret, this.config.jwt.issuer);
    } catch {
      return;
    }

    if (!decoded.jti) return;
    const remaining = decoded.exp - Math.floor(Date.now() / 1000);
    if (remaining <= 0) return;

    this.memoryRevokedJti.set(decoded.jti, decoded.exp);

    if (this.redis) {
      try {
        await this.redis.setex(`${REVOKED_PREFIX}${decoded.jti}`, remaining, '1');
        await this.redis.publish(REVOCATION_CHANNEL, JSON.stringify({ jti: decoded.jti, exp: decoded.exp }));
      } catch {
        // Keep logout functional even when Redis is transiently unavailable.
      }
    }
  }

  async revokeAllForUser(userId: number | string): Promise<void> {
    const revokedBefore = Date.now();
    const ttl = Math.max(60, this.config.jwt.ttlSeconds);
    const uid = String(userId);

    this.memoryRevokedBefore.set(uid, revokedBefore);

    try {
      await this.db('refresh_tokens')
        .where('user_id', Number(userId))
        .whereNull('revoked_at')
        .update({ revoked_at: new Date() });
    } catch {
      // Best-effort revocation if table unavailable.
    }

    if (this.redis) {
      try {
        await this.redis.setex(`${USER_REVOKED_PREFIX}${uid}`, ttl, String(revokedBefore));
        await this.redis.publish(
          REVOCATION_CHANNEL,
          JSON.stringify({ user_id: uid, revoked_before: revokedBefore })
        );
      } catch {
        // Keep admin mutations functional when Redis is transiently unavailable.
      }
    }
  }

  async resolveActiveUser(token: string): Promise<UserRow | null> {
    let decoded: JwtPayload;
    try {
      decoded = await this.decode(token);
    } catch {
      return null;
    }

    const userId = decoded.sub ?? decoded.user_id;
    if (!userId) return null;

    const user = await this.db<UserRow>('users')
      .where('id', Number(userId))
      .where('status', 'active')
      .first();
    return user ?? null;
  }
}
