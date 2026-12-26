import http from 'node:http';
import https from 'node:https';

const MODULE_PROXY_RE = /^\/api\/modules\/([a-z0-9][a-z0-9\-_]*)(\/.*)?$/;
const BACKEND_REDIS_PREFIX = 'module:backend:';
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

function sendJson(res, status, body) {
  if (res.headersSent) {
    res.end();
    return;
  }
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(body));
}

function filterHeaders(rawHeaders) {
  const out = {};
  for (const [key, value] of Object.entries(rawHeaders || {})) {
    if (value === undefined) continue;
    if (HOP_BY_HOP_HEADERS.has(key.toLowerCase())) continue;
    out[key] = value;
  }
  return out;
}

/**
 * Forward /api/modules/<moduleId>/* dynamically using the backend_url synced into Redis by the Kernel.
 */
export async function proxyModuleRequest(
  req,
  res,
  { redisCmd, moduleId, targetPath, search = '', timeoutMs = 15000 }
) {
  let backendBase;
  try {
    backendBase = await redisCmd.send(['GET', `${BACKEND_REDIS_PREFIX}${moduleId}`]);
  } catch (err) {
    console.error('[realtime-gateway] Backend route lookup failed:', err.message);
    sendJson(res, 503, { success: false, error_code: 'ROUTE_REGISTRY_UNAVAILABLE' });
    return;
  }

  if (!backendBase || typeof backendBase !== 'string' || !/^https?:\/\//i.test(backendBase)) {
    sendJson(res, 404, {
      success: false,
      error_code: 'MODULE_BACKEND_NOT_FOUND',
      message: `No active backend registered for module [${moduleId}].`,
    });
    return;
  }

  let targetUrl;
  try {
    const normalizedBase = backendBase.replace(/\/+$/, '');
    targetUrl = new URL(`${normalizedBase}${targetPath || '/'}${search}`);
  } catch {
    sendJson(res, 502, { success: false, error_code: 'INVALID_MODULE_BACKEND_URL' });
    return;
  }

  const transport = targetUrl.protocol === 'https:' ? https : http;
  const headers = filterHeaders(req.headers);

  await new Promise((resolve) => {
    const proxyReq = transport.request(
      targetUrl,
      { method: req.method, headers, timeout: timeoutMs },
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
