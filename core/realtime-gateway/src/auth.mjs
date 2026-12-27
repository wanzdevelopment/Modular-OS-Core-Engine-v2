import { createHmac, timingSafeEqual } from 'node:crypto';

const REVOKED_PREFIX = 'cams:revoked:';
const USER_REVOKED_PREFIX = 'cams:revoked_before:';

export function parseCookie(cookieHeader, name) {
  if (!cookieHeader || !name) return '';
  for (const part of String(cookieHeader).split(';')) {
    const eq = part.indexOf('=');
    if (eq === -1) continue;
    const key = part.slice(0, eq).trim();
    if (key === name) {
      try {
        return decodeURIComponent(part.slice(eq + 1).trim());
      } catch {
        return '';
      }
    }
  }
  return '';
}

/**
 * Verify an HS256 JWT without external dependencies.
 */
export function verifyJwt(token, secret, expectedIssuer = 'modular-os-kernel') {
  if (!token || !secret || typeof token !== 'string') return null;

  const parts = token.split('.');
  if (parts.length !== 3) return null;

  const [headerB64, payloadB64, sigB64] = parts;
  try {
    const header = JSON.parse(Buffer.from(headerB64, 'base64url').toString('utf8'));
    if (header.alg !== 'HS256') return null;

    const expectedSig = createHmac('sha256', secret).update(`${headerB64}.${payloadB64}`).digest();
    const providedSig = Buffer.from(sigB64, 'base64url');
    if (expectedSig.length !== providedSig.length || !timingSafeEqual(expectedSig, providedSig)) {
      return null;
    }

    const payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
    const nowSec = Math.floor(Date.now() / 1000);
    if (typeof payload.exp !== 'number' || payload.exp <= nowSec) return null;
    if (expectedIssuer && payload.iss !== expectedIssuer) return null;

    return payload;
  } catch {
    return null;
  }
}

export async function isTokenRevoked(redisCmd, user) {
  if (!user) return true;

  if (user.jti) {
    const reply = await redisCmd.send(['EXISTS', `${REVOKED_PREFIX}${user.jti}`]);
    if (typeof reply === 'number' && reply >= 1) return true;
  }

  const userId = user.sub ?? user.user_id;
  if (userId !== undefined && userId !== null && userId !== '') {
    const revokedBefore = await redisCmd.send(['GET', `${USER_REVOKED_PREFIX}${userId}`]);
    if (revokedBefore !== null && revokedBefore !== undefined) {
      const rawCutoff = Number.parseInt(String(revokedBefore), 10);
      if (Number.isFinite(rawCutoff)) {
        const cutoffMs = rawCutoff < 1_000_000_000_000 ? rawCutoff * 1000 : rawCutoff;
        const tokenMs = user.iat_ms !== undefined
          ? Number(user.iat_ms)
          : Number(user.iat || 0) * 1000;
        if (tokenMs <= cutoffMs) {
          return true;
        }
      }
    }
  }

  return false;
}

export function canReceiveEvent(user, eventData) {
  if (!user || !eventData) return false;
  const scope = eventData.scope || 'public';
  const role = user.global_role || user.role || 'user';

  if (scope === 'public') return true;
  if (scope === 'admin') return role === 'super_admin' || role === 'admin';
  if (scope === 'user') {
    return role === 'super_admin' || String(eventData.target_user_id) === String(user.sub ?? user.user_id);
  }
  return false;
}

function disconnectClient(clients, client, reason) {
  if (!client.res.writableEnded && !client.res.destroyed) {
    try {
      client.res.write(`event: session_revoked\ndata: ${JSON.stringify({ reason })}\n\n`);
      client.res.end();
    } catch {
      // Ignore already closed sockets during revocation fan-out.
    }
  }
  clients.delete(client);
}

export function revokeClientsByJti(clients, jti) {
  if (!jti) return 0;
  let removed = 0;
  for (const client of Array.from(clients)) {
    if (client.user?.jti === jti) {
      disconnectClient(clients, client, 'logged_out');
      removed++;
    }
  }
  return removed;
}

export function revokeClientsByUserId(clients, userId) {
  if (userId === undefined || userId === null || userId === '') return 0;
  let removed = 0;
  const target = String(userId);
  for (const client of Array.from(clients)) {
    const clientUid = client.user?.sub ?? client.user?.user_id;
    if (clientUid !== undefined && String(clientUid) === target) {
      disconnectClient(clients, client, 'account_revoked');
      removed++;
    }
  }
  return removed;
}
