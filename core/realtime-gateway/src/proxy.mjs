import { createHash } from 'node:crypto';
import http from 'node:http';
import https from 'node:https';
import { isTokenRevoked, parseCookie, verifyJwt } from './auth.mjs';

const MODULE_PROXY_RE = /^\/api\/modules\/([a-z0-9][a-z0-9\-_]*)(\/.*)?$/;
const MODULE_ASSET_RE = /^\/modules\/([a-z0-9][a-z0-9\-_]*)(?:\/|$)/;
const BACKEND_REDIS_PREFIX = 'module:backend:';
const ACCESS_REDIS_PREFIX = 'module:access:';
const httpAgent = new http.Agent({ keepAlive: true, maxSockets: 64 });
const httpsAgent = new https.Agent({ keepAlive: true, maxSockets: 64 });
const HOP_BY_HOP_HEADERS = new Set([
  'host',
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
  'proxy-connection',
]);

export function parseModuleProxyPath(pathname) {
  const match = MODULE_PROXY_RE.exec(pathname || '');
  if (!match) return null;
  return {
    moduleId: match[1],
    targetPath: match[2] || '/',
  };
}

export function parseModuleAssetId(rawUri) {
  const pathname = String(rawUri || '').split('?', 1)[0];
  const match = MODULE_ASSET_RE.exec(pathname);
  return match ? match[1] : null;
}

export function deriveInternalRoutesToken(jwtSecret) {
  return createHash('sha256').update(`${jwtSecret}:internal-routes`).digest('hex');
}

function parseBackendEntry(rawValue) {
  if (!rawValue || typeof rawValue !== 'string') return null;
  if (rawValue.startsWith('{')) {
    try {
      const parsed = JSON.parse(rawValue);
      if (parsed && typeof parsed.url === 'string' && /^https?:\/\//i.test(parsed.url)) {
        return { url: parsed.url.replace(/\/+$/, ''), requiresAuth: Boolean(parsed.requires_auth) };
      }
      return null;
    } catch {
      return null;
    }
  }
  if (/^https?:\/\//i.test(rawValue)) {
    return { url: rawValue.replace(/\/+$/, ''), requiresAuth: false };
  }
  return null;
}

function parseAccessEntry(rawValue) {
  if (typeof rawValue !== 'string' || !rawValue.startsWith('{')) return null;
  try {
    const parsed = JSON.parse(rawValue);
    if (!parsed || typeof parsed !== 'object') return null;
    return { active: Boolean(parsed.active), requiresAuth: Boolean(parsed.requires_auth) };
  } catch {
    return null;
  }
}

/**
 * Redis-first route resolver with throttled pull-through fallback to the Kernel internal route table.
 */
export function createRouteResolver({
  redisCmd,
  kernelUrl = '',
  jwtSecret = '',
  cooldownMs = 2000,
  fetchTimeoutMs = 2000,
}) {
  const normalizedKernelUrl = String(kernelUrl || '').replace(/\/+$/, '');
  const backendMap = new Map();
  const accessMap = new Map();
  let inFlight = null;
  let lastPullAt = 0;
  let lastPullOk = false;

  async function pullFromKernel() {
    if (!normalizedKernelUrl || !jwtSecret) return false;
    if (inFlight) return inFlight;
    if (lastPullAt > 0 && Date.now() - lastPullAt < cooldownMs) return lastPullOk;

    inFlight = (async () => {
      lastPullAt = Date.now();
      try {
        const res = await fetch(`${normalizedKernelUrl}/internal/routes`, {
          method: 'GET',
          headers: { 'X-Internal-Token': deriveInternalRoutesToken(jwtSecret) },
          signal: AbortSignal.timeout(fetchTimeoutMs),
        });
        if (!res.ok) {
          lastPullOk = false;
          return false;
        }
        const data = await res.json();
        if (!data || !data.success) {
          lastPullOk = false;
          return false;
        }

        backendMap.clear();
        if (data.backend && typeof data.backend === 'object') {
          for (const [id, entry] of Object.entries(data.backend)) {
            if (entry && typeof entry.url === 'string' && /^https?:\/\//i.test(entry.url)) {
              backendMap.set(id, {
                url: entry.url.replace(/\/+$/, ''),
                requiresAuth: Boolean(entry.requires_auth),
              });
            }
          }
        }

        accessMap.clear();
        if (data.access && typeof data.access === 'object') {
          for (const [id, entry] of Object.entries(data.access)) {
            if (entry && typeof entry === 'object') {
              accessMap.set(id, {
                active: Boolean(entry.active),
                requiresAuth: Boolean(entry.requires_auth),
              });
            }
          }
        }

        lastPullOk = true;
        return true;
      } catch (err) {
        console.warn('[realtime-gateway] Kernel route fallback failed:', err.message);
        lastPullOk = false;
        return false;
      } finally {
        inFlight = null;
      }
    })();

    return inFlight;
  }

  async function resolveKey(prefix, moduleId, parser, fallbackMap) {
    let redisError = false;
    try {
      const raw = await redisCmd.send(['GET', `${prefix}${moduleId}`]);
      if (raw !== null && raw !== undefined) {
        return { ok: true, value: parser(raw) };
      }
    } catch (err) {
      redisError = true;
      console.warn(`[realtime-gateway] Redis lookup failed for ${prefix}${moduleId}:`, err.message);
    }

    const pulled = await pullFromKernel();
    if (pulled) {
      return { ok: true, value: fallbackMap.get(moduleId) ?? null };
    }
    if (redisError || normalizedKernelUrl) {
      return { ok: false, unavailable: true };
    }
    return { ok: true, value: null };
  }

  return {
    getBackend: (moduleId) => resolveKey(BACKEND_REDIS_PREFIX, moduleId, parseBackendEntry, backendMap),
    getAccess: (moduleId) => resolveKey(ACCESS_REDIS_PREFIX, moduleId, parseAccessEntry, accessMap),
  };
}

// shortcut: sandboxed iframes have opaque origin and omit SameSite cookies; requires_auth static bundles work for web-component/federation or direct loads, while iframe auth stays on BFF /api/modules/<id>/*
export async function checkModuleAssetAccess(
  req,
  res,
  { redisCmd, jwtSecret = '', jwtIssuer = 'modular-os-kernel', routeResolver = null, kernelUrl = '' }
) {
  const moduleId = parseModuleAssetId(req.headers['x-original-uri'] || req.headers['x-forwarded-uri']);
  if (!moduleId) {
    res.writeHead(403);
    res.end();
    return;
  }

  let entry = null;
  const resolver = routeResolver || (kernelUrl ? createRouteResolver({ redisCmd, kernelUrl, jwtSecret }) : null);
  if (resolver) {
    const resolved = await resolver.getAccess(moduleId);
    if (!resolved.ok) {
      res.writeHead(503);
      res.end();
      return;
    }
    entry = resolved.value;
  } else {
    let rawEntry;
    try {
      rawEntry = await redisCmd.send(['GET', `${ACCESS_REDIS_PREFIX}${moduleId}`]);
    } catch (err) {
      console.error('[realtime-gateway] Module access lookup failed:', err.message);
      res.writeHead(503);
      res.end();
      return;
    }
    entry = parseAccessEntry(rawEntry);
  }

  if (!entry || !entry.active) {
    res.writeHead(403);
    res.end();
    return;
  }

  if (!entry.requiresAuth) {
    res.writeHead(200);
    res.end();
    return;
  }

  let rawToken = '';
  const auth = req.headers.authorization;
  if (auth && auth.startsWith('Bearer ')) {
    rawToken = auth.slice(7).trim();
  } else {
    rawToken = parseCookie(req.headers.cookie, 'mos_access_token');
  }

  const user = rawToken ? verifyJwt(rawToken, jwtSecret, jwtIssuer) : null;
  if (!user || (user.typ === 'module_access' && user.aud !== `module:${moduleId}`)) {
    res.writeHead(401);
    res.end();
    return;
  }

  try {
    if (await isTokenRevoked(redisCmd, user)) {
      res.writeHead(401);
      res.end();
      return;
    }
  } catch (err) {
    console.error('[realtime-gateway] Module access revocation check failed:', err.message);
    res.writeHead(503);
    res.end();
    return;
  }

  res.writeHead(200);
  res.end();
}

function sendJson(res, status, body) {
  if (res.headersSent) {
    res.end();
    return;
  }
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(body));
}

function filterHeaders(rawHeaders, stripIdentity = false) {
  const out = {};
  for (const [key, value] of Object.entries(rawHeaders || {})) {
    if (value === undefined) continue;
    const lower = key.toLowerCase();
    if (HOP_BY_HOP_HEADERS.has(lower)) continue;
    if (stripIdentity && lower.startsWith('x-modular-user-')) continue;
    out[key] = value;
  }
  return out;
}

/**
 * Forward /api/modules/<moduleId>/* dynamically using Redis routes with optional Kernel fallback.
 */
export async function proxyModuleRequest(
  req,
  res,
  {
    redisCmd,
    moduleId,
    targetPath,
    search = '',
    jwtSecret = '',
    jwtIssuer = 'modular-os-kernel',
    timeoutMs = 15000,
    routeResolver = null,
    kernelUrl = '',
  }
) {
  let route = null;
  const resolver = routeResolver || (kernelUrl ? createRouteResolver({ redisCmd, kernelUrl, jwtSecret }) : null);
  if (resolver) {
    const resolved = await resolver.getBackend(moduleId);
    if (!resolved.ok) {
      sendJson(res, 503, { success: false, error_code: 'ROUTE_REGISTRY_UNAVAILABLE' });
      return;
    }
    route = resolved.value;
  } else {
    let rawEntry;
    try {
      rawEntry = await redisCmd.send(['GET', `${BACKEND_REDIS_PREFIX}${moduleId}`]);
    } catch (err) {
      console.error('[realtime-gateway] Backend route lookup failed:', err.message);
      sendJson(res, 503, { success: false, error_code: 'ROUTE_REGISTRY_UNAVAILABLE' });
      return;
    }
    route = parseBackendEntry(rawEntry);
  }

  if (!route) {
    sendJson(res, 404, {
      success: false,
      error_code: 'MODULE_BACKEND_NOT_FOUND',
      message: `No active backend registered for module [${moduleId}].`,
    });
    return;
  }

  const headers = filterHeaders(req.headers, true);

  if (route.requiresAuth) {
    let rawToken = '';
    let viaCookie = false;
    const auth = req.headers.authorization;
    if (auth && auth.startsWith('Bearer ')) {
      rawToken = auth.slice(7).trim();
    } else {
      rawToken = parseCookie(req.headers.cookie, 'mos_access_token');
      viaCookie = Boolean(rawToken);
    }

    if (!rawToken) {
      sendJson(res, 401, {
        success: false,
        error_code: 'AUTH_TOKEN_REQUIRED',
        message: `Module [${moduleId}] requires a valid authentication session.`,
      });
      return;
    }

    const method = (req.method || 'GET').toUpperCase();
    if (viaCookie && method !== 'GET' && method !== 'HEAD' && method !== 'OPTIONS') {
      if (req.headers['x-requested-with'] !== 'XMLHttpRequest') {
        sendJson(res, 403, {
          success: false,
          error_code: 'CSRF_CHECK_FAILED',
          message: 'CSRF validation failed for cookie-authenticated mutation.',
        });
        return;
      }
    }

    const user = verifyJwt(rawToken, jwtSecret, jwtIssuer);
    if (!user) {
      sendJson(res, 401, {
        success: false,
        error_code: 'INVALID_OR_REVOKED_TOKEN',
        message: 'Authentication token is invalid or expired.',
      });
      return;
    }

    if (user.typ === 'module_access' && user.aud !== `module:${moduleId}`) {
      sendJson(res, 401, {
        success: false,
        error_code: 'INVALID_MODULE_TOKEN_AUDIENCE',
        message: 'Module access token is not valid for this module.',
      });
      return;
    }

    try {
      if (await isTokenRevoked(redisCmd, user)) {
        sendJson(res, 401, {
          success: false,
          error_code: 'INVALID_OR_REVOKED_TOKEN',
          message: 'Authentication token has been revoked.',
        });
        return;
      }
    } catch (err) {
      console.error('[realtime-gateway] BFF auth revocation check failed:', err.message);
      sendJson(res, 503, { success: false, error_code: 'AUTH_CHECK_UNAVAILABLE' });
      return;
    }

    headers['x-modular-user-id'] = String(user.sub ?? user.user_id ?? '');
    headers['x-modular-user-role'] = String(user.global_role || user.role || 'user');
  }

  let targetUrl;
  try {
    const normalizedBase = route.url.replace(/\/+$/, '');
    targetUrl = new URL(`${normalizedBase}${targetPath || '/'}${search}`);
  } catch {
    sendJson(res, 502, { success: false, error_code: 'INVALID_MODULE_BACKEND_URL' });
    return;
  }

  const transport = targetUrl.protocol === 'https:' ? https : http;
  const agent = targetUrl.protocol === 'https:' ? httpsAgent : httpAgent;

  await new Promise((resolve) => {
    const proxyReq = transport.request(
      targetUrl,
      { method: req.method, headers, timeout: timeoutMs, agent },
      (proxyRes) => {
        res.writeHead(proxyRes.statusCode || 502, filterHeaders(proxyRes.headers));
        proxyRes.pipe(res);
        proxyRes.on('end', resolve);
        proxyRes.on('error', () => {
          if (!res.writableEnded) res.end();
          resolve();
        });
      }
    );

    proxyReq.on('timeout', () => {
      proxyReq.destroy();
      sendJson(res, 504, {
        success: false,
        error_code: 'MODULE_BACKEND_TIMEOUT',
        message: `Backend for module [${moduleId}] timed out.`,
      });
      resolve();
    });

    proxyReq.on('error', (err) => {
      console.warn(`[realtime-gateway] Proxy error for [${moduleId}]:`, err.message);
      sendJson(res, 502, {
        success: false,
        error_code: 'MODULE_BACKEND_UNAVAILABLE',
        message: `Backend for module [${moduleId}] is unreachable.`,
      });
      resolve();
    });

    req.on('aborted', () => proxyReq.destroy());
    req.pipe(proxyReq);
  });
}
