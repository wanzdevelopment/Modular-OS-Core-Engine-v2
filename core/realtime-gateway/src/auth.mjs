import { createHmac, timingSafeEqual } from 'node:crypto';

/**
 * Verify an HS256 JWT without external dependencies.
 * shortcut: verifies sig/exp/iss on SSE connect without Redis revocation lookup, add Redis GET cams:revoked:<jti> if instant logout kick is needed.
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
    if (typeof payload.exp === 'number' && payload.exp <= nowSec) return null;
    if (expectedIssuer && payload.iss && payload.iss !== expectedIssuer) return null;

    return payload;
  } catch {
    return null;
  }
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
