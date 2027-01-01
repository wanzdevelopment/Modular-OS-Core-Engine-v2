import http from 'node:http';
import { createRedisClients } from './redis.mjs';
import { canReceiveEvent, isTokenRevoked, revokeClientsByJti, revokeClientsByUserId, verifyJwt } from './auth.mjs';
import {
  checkModuleAssetAccess,
  createRouteResolver,
  parseModuleProxyPath,
  proxyModuleRequest,
} from './proxy.mjs';
import { DEFAULT_STREAM_KEY, formatSseEvent, replayMissedEvents } from './stream.mjs';

const PORT = Number.parseInt(process.env.PORT || '8081', 10);
const GATEWAY_MODE = (process.env.GATEWAY_MODE || 'all').trim().toLowerCase();
const ENABLE_SSE = GATEWAY_MODE !== 'proxy';
const ENABLE_PROXY = GATEWAY_MODE !== 'sse';
const KERNEL_INTERNAL_URL = (process.env.KERNEL_INTERNAL_URL || 'http://core-kernel:8000').replace(/\/+$/, '');
const REDIS_HOST = process.env.REDIS_HOST || 'redis-broker';
const REDIS_PORT = Number.parseInt(process.env.REDIS_PORT || '6379', 10);
const REDIS_PASSWORD = process.env.REDIS_PASSWORD || '';
const REDIS_CHANNEL = process.env.REDIS_CHANNEL || 'modular_os_events';
const REVOCATION_CHANNEL = process.env.REDIS_REVOCATION_CHANNEL || 'modular_os_auth_revocations';
const SSE_TICKET_PREFIX = 'sse:ticket:';
const MAX_CLIENTS = Math.max(1, Number.parseInt(process.env.MAX_CLIENTS || '1000', 10));
const JWT_SECRET = process.env.JWT_SECRET || '';
const JWT_ISSUER = process.env.JWT_ISSUER || 'modular-os-kernel';
const TICKET_HEX_RE = /^[a-f0-9]{32,128}$/i;

if (JWT_SECRET.length < 32) {
  console.error('[realtime-gateway] FATAL: JWT_SECRET must be at least 32 characters.');
  process.exit(1);
}

const clients = new Set();
const { redisCmd, cmdClient, subClient } = createRedisClients({
  host: REDIS_HOST,
  port: REDIS_PORT,
  password: REDIS_PASSWORD,
  subscribe: ENABLE_SSE,
});

const routeResolver = ENABLE_PROXY
  ? createRouteResolver({ redisCmd, kernelUrl: KERNEL_INTERNAL_URL, jwtSecret: JWT_SECRET })
  : null;

let redisConnected = false;

cmdClient.on('ready', () => {
  if (!ENABLE_SSE) redisConnected = true;
});
cmdClient.on('close', () => {
  if (!ENABLE_SSE) redisConnected = false;
});

function writeSafe(client, chunk) {
  if (client.res.writableEnded || client.res.destroyed) {
    clients.delete(client);
    return false;
  }
  try {
    client.res.write(chunk);
    return true;
  } catch {
    clients.delete(client);
    return false;
  }
}

function broadcast(rawMessage) {
  let eventData;
  try {
    eventData = JSON.parse(rawMessage);
  } catch {
    return;
  }

  const frame = formatSseEvent(rawMessage, eventData?.stream_id || null);
  for (const client of clients) {
    if (canReceiveEvent(client.user, eventData)) {
      writeSafe(client, frame);
    }
  }
}

function handleRevocation(rawMessage) {
  try {
    const data = JSON.parse(rawMessage);
    if (data?.jti) {
      revokeClientsByJti(clients, data.jti);
    }
    if (data?.user_id !== undefined && data?.user_id !== null) {
      revokeClientsByUserId(clients, data.user_id);
    }
  } catch {
    // Ignore malformed revocation payloads
  }
}

if (subClient) {
  subClient.on('ready', () => {
    redisConnected = true;
    subClient.subscribe(REDIS_CHANNEL, REVOCATION_CHANNEL).then(
      () => console.log(`[realtime-gateway] Subscribed to "${REDIS_CHANNEL}", "${REVOCATION_CHANNEL}" at ${REDIS_HOST}:${REDIS_PORT}`),
      (err) => console.error('[realtime-gateway] Subscribe failed:', err.message)
    );
  });

  subClient.on('message', (channel, message) => {
    if (channel === REVOCATION_CHANNEL) {
      handleRevocation(message);
    } else if (channel === REDIS_CHANNEL) {
      broadcast(message);
    }
  });

  subClient.on('close', () => {
    redisConnected = false;
  });

  subClient.on('end', () => {
    redisConnected = false;
  });
}

async function authenticateStreamRequest(req, urlObj) {
  const ticket = urlObj.searchParams.get('ticket');
  if (ticket !== null) {
    if (!TICKET_HEX_RE.test(ticket)) {
      return { ok: false, status: 401, error_code: 'INVALID_OR_EXPIRED_TICKET' };
    }
    let rawClaims;
    try {
      rawClaims = await redisCmd.send(['GETDEL', `${SSE_TICKET_PREFIX}${ticket}`]);
    } catch (err) {
      console.error('[realtime-gateway] Ticket lookup failed:', err.message);
      return { ok: false, status: 503, error_code: 'AUTH_CHECK_UNAVAILABLE' };
    }
    if (!rawClaims || typeof rawClaims !== 'string') {
      return { ok: false, status: 401, error_code: 'INVALID_OR_EXPIRED_TICKET' };
    }
    let user;
    try {
      user = JSON.parse(rawClaims);
    } catch {
      return { ok: false, status: 401, error_code: 'INVALID_OR_EXPIRED_TICKET' };
    }
    if (!user || !user.sub) {
      return { ok: false, status: 401, error_code: 'INVALID_OR_EXPIRED_TICKET' };
    }
    return { ok: true, user };
  }

  // Only Authorization header is accepted for direct JWT auth (never ?token= query param).
  const auth = req.headers.authorization;
  if (!auth || !auth.startsWith('Bearer ')) {
    return { ok: false, status: 401, error_code: 'INVALID_OR_MISSING_TOKEN' };
  }
  const user = verifyJwt(auth.slice(7).trim(), JWT_SECRET, JWT_ISSUER);
  if (!user || user.typ === 'module_access') {
    return { ok: false, status: 401, error_code: 'INVALID_OR_MISSING_TOKEN' };
  }
  return { ok: true, user };
}

const server = http.createServer(async (req, res) => {
  try {
    const urlObj = new URL(req.url || '/', 'http://localhost');

  if (req.method === 'GET' && urlObj.pathname === '/health') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ status: 'ok', mode: GATEWAY_MODE, redisConnected, clients: clients.size, maxClients: MAX_CLIENTS }));
    return;
  }

  if (ENABLE_PROXY && req.method === 'GET' && urlObj.pathname === '/internal/module-access') {
    await checkModuleAssetAccess(req, res, {
      redisCmd,
      jwtSecret: JWT_SECRET,
      jwtIssuer: JWT_ISSUER,
      routeResolver,
    });
    return;
  }

  if (ENABLE_SSE && req.method === 'GET' && (urlObj.pathname === '/events/stream' || urlObj.pathname === '/api/core/events/stream')) {
    if (clients.size >= MAX_CLIENTS) {
      res.writeHead(503, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ success: false, error_code: 'TOO_MANY_CONNECTIONS' }));
      return;
    }

    const authResult = await authenticateStreamRequest(req, urlObj);
    if (!authResult.ok) {
      res.writeHead(authResult.status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ success: false, error_code: authResult.error_code }));
      return;
    }

    const { user } = authResult;
    try {
      if (await isTokenRevoked(redisCmd, user)) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ success: false, error_code: 'TOKEN_REVOKED' }));
        return;
      }
    } catch (err) {
      console.error('[realtime-gateway] Revocation check failed:', err.message);
      res.writeHead(503, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ success: false, error_code: 'AUTH_CHECK_UNAVAILABLE' }));
      return;
    }

    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });

    const client = { res, user };
    clients.add(client);

    writeSafe(
      client,
      `event: endpoint_connected\ndata: ${JSON.stringify({
        status: 'connected',
        stream: 'realtime-gateway',
        timestamp: new Date().toISOString(),
      })}\n\n`
    );

    const lastEventId = urlObj.searchParams.get('last_event_id') || req.headers['last-event-id'] || '';
    if (lastEventId) {
      await replayMissedEvents({
        redisCmd,
        streamKey: DEFAULT_STREAM_KEY,
        lastEventId,
        client,
        writeSafe,
      });
    }

    const heartbeat = setInterval(() => {
      if (!writeSafe(client, ': ping\n\n')) {
        clearInterval(heartbeat);
      }
    }, 25000);

    req.on('close', () => {
      clearInterval(heartbeat);
      clients.delete(client);
    });
    return;
  }

  if (ENABLE_PROXY && urlObj.pathname.startsWith('/api/modules/')) {
    const route = parseModuleProxyPath(urlObj.pathname);
    if (!route) {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ success: false, error_code: 'INVALID_MODULE_PATH' }));
      return;
    }
    await proxyModuleRequest(req, res, {
      redisCmd,
      moduleId: route.moduleId,
      targetPath: route.targetPath,
      search: urlObj.search,
      jwtSecret: JWT_SECRET,
      jwtIssuer: JWT_ISSUER,
      routeResolver,
    });
    return;
  }

  res.writeHead(404, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ success: false, message: 'Not found' }));
  } catch (err) {
    console.error('[realtime-gateway] Unhandled request error:', err?.message || err);
    if (!res.headersSent) {
      res.writeHead(500, { 'Content-Type': 'application/json' });
    }
    if (!res.writableEnded && !res.destroyed) {
      res.end(JSON.stringify({ success: false, error_code: 'INTERNAL_GATEWAY_ERROR' }));
    }
  }
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`[realtime-gateway] Listening on :${PORT} (mode=${GATEWAY_MODE})`);
});

function shutdown() {
  for (const client of clients) {
    if (!client.res.writableEnded && !client.res.destroyed) client.res.end();
  }
  clients.clear();
  if (subClient) subClient.disconnect();
  cmdClient.disconnect();
  server.close(() => process.exit(0));
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
