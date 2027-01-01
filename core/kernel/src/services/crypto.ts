import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  randomBytes,
  timingSafeEqual,
} from 'node:crypto';
import dns from 'node:dns/promises';
import net from 'node:net';
import bcrypt from 'bcryptjs';
import type { KernelConfig } from '../config.js';
import type { JwtPayload } from '../types.js';

const ENC_PREFIX = 'enc:v1:';

function deriveKey(appKey: string): Buffer {
  const source = appKey || 'insecure-default-dev-key-change-me';
  return createHash('sha256').update(source).digest();
}

export function generateModuleSecret(): string {
  return 'mos_' + randomBytes(24).toString('hex');
}

export function makeSecretPreview(secret: string): string {
  if (secret.length <= 12) return '*'.repeat(secret.length);
  return `${secret.slice(0, 8)}...${secret.slice(-4)}`;
}

export function encryptSecret(plain: string, appKey: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', deriveKey(appKey), iv);
  const enc = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${ENC_PREFIX}${iv.toString('base64url')}.${tag.toString('base64url')}.${enc.toString('base64url')}`;
}

export function decryptSecret(stored: string | null | undefined, appKey: string): string | null {
  if (!stored || !stored.startsWith(ENC_PREFIX)) return null;
  const parts = stored.slice(ENC_PREFIX.length).split('.');
  if (parts.length !== 3) return null;
  try {
    const [ivB64, tagB64, dataB64] = parts;
    const decipher = createDecipheriv('aes-256-gcm', deriveKey(appKey), Buffer.from(ivB64, 'base64url'));
    decipher.setAuthTag(Buffer.from(tagB64, 'base64url'));
    return Buffer.concat([decipher.update(Buffer.from(dataB64, 'base64url')), decipher.final()]).toString('utf8');
  } catch {
    return null;
  }
}

export function sha256Hex(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

export function deriveInternalRoutesToken(jwtSecret: string): string {
  return sha256Hex(`${jwtSecret}:internal-routes`);
}

export function hmacSha256Hex(canonical: string, secret: string): string {
  return createHmac('sha256', secret).update(canonical).digest('hex');
}

export function safeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length || a.length === 0) return false;
  try {
    return timingSafeEqual(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'));
  } catch {
    return false;
  }
}

export async function hashPassword(password: string, rounds = 10): Promise<string> {
  return bcrypt.hash(password, rounds);
}

export async function verifyPassword(password: string, storedHash: string): Promise<boolean> {
  // Normalize PHP bcrypt '$2y$' hashes so existing Laravel DB volumes keep logging in seamlessly.
  const normalized = storedHash.startsWith('$2y$') ? '$2a$' + storedHash.slice(4) : storedHash;
  return bcrypt.compare(password, normalized);
}

export function signJwt(payload: JwtPayload, secret: string): string {
  if (secret.length < 32) {
    throw new Error('JWT_SECRET is not configured or too short (minimum 32 characters required).');
  }
  const h = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const p = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const s = createHmac('sha256', secret).update(`${h}.${p}`).digest('base64url');
  return `${h}.${p}.${s}`;
}

export function verifyJwtSignature(token: string, secret: string, expectedIssuer: string): JwtPayload {
  if (secret.length < 32) {
    throw new Error('JWT_SECRET is not configured or too short (minimum 32 characters required).');
  }
  const parts = token.split('.');
  if (parts.length !== 3) throw new Error('Malformed JWT.');
  const [h, p, s] = parts;
  const header = JSON.parse(Buffer.from(h, 'base64url').toString('utf8')) as { alg?: string };
  if (header.alg !== 'HS256') throw new Error('Unsupported JWT algorithm.');

  const expected = createHmac('sha256', secret).update(`${h}.${p}`).digest();
  const provided = Buffer.from(s, 'base64url');
  if (expected.length !== provided.length || !timingSafeEqual(expected, provided)) {
    throw new Error('Invalid JWT signature.');
  }

  const payload = JSON.parse(Buffer.from(p, 'base64url').toString('utf8')) as JwtPayload;
  const nowSec = Math.floor(Date.now() / 1000);
  if (typeof payload.exp !== 'number' || payload.exp <= nowSec) throw new Error('JWT has expired.');
  if (expectedIssuer && payload.iss !== expectedIssuer) throw new Error('Invalid token issuer.');
  return payload;
}

export function validateSafeEntryUrl(value: unknown, config: KernelConfig): string | null {
  if (typeof value !== 'string' || value.trim() === '') return 'is invalid';
  const url = value.trim();
  if (/[\x00-\x1F\x7F]/.test(url) || url.includes('..') || url.startsWith('//')) {
    return 'contains unsafe characters or structure';
  }
  if (url.startsWith('/')) {
    return /^\/modules\/[a-zA-Z0-9._/\-]+$/.test(url)
      ? null
      : 'relative path must start with /modules/ and contain only valid characters';
  }
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return 'is invalid';
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return `scheme [${parsed.protocol.replace(':', '')}] is not allowed`;
  }
  const origin = parsed.origin.toLowerCase();
  if (!config.security.allowedModuleOrigins.includes(origin)) {
    return `origin [${origin}] is not listed in ALLOWED_MODULE_ORIGINS`;
  }
  return null;
}

function globMatch(pattern: string, value: string): boolean {
  const escaped = pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.');
  return new RegExp(`^${escaped}$`, 'i').test(value);
}

function isBlockedIp(ip: string): boolean {
  return (
    ip.startsWith('127.') ||
    ip.startsWith('169.254.') ||
    ip === '0.0.0.0' ||
    ip === '::1' ||
    ip.startsWith('fe80:')
  );
}

export async function isBackendUrlSafe(url: string, config: KernelConfig): Promise<string | null> {
  if (/[\x00-\x1F\x7F]/.test(url)) return 'contains control characters';
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return 'must be a valid http(s) URL';
  }
  if (parsed.username || parsed.password) return 'must not embed credentials';
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return `scheme [${parsed.protocol.replace(':', '')}] is not permitted`;
  }

  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (config.security.blockedBackendHosts.includes(host)) {
    return `host [${host}] is blocked`;
  }

  if (net.isIP(host) !== 0 && isBlockedIp(host)) {
    return `IP [${host}] is blocked`;
  }

  const allowed = config.security.allowedBackendHosts.some((pat) => pat !== '' && globMatch(pat, host));
  if (!allowed) {
    return `host [${host}] does not match ALLOWED_BACKEND_HOSTS`;
  }

  if (net.isIP(host) === 0) {
    try {
      const records = await dns.lookup(host, { all: true });
      for (const rec of records) {
        if (isBlockedIp(rec.address)) {
          return `host [${host}] resolves to blocked IP [${rec.address}]`;
        }
      }
    } catch {
      // Unresolvable internal test hostnames still pass static allowlist checks (HTTP probe handles connection errors).
    }
  }

  return null;
}

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}
