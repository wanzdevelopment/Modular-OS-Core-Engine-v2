import http from 'node:http';
import net from 'node:net';
import { encodeRespCommand, parseRespFrame, RedisCommandClient } from './resp.mjs';
import { canReceiveEvent, isTokenRevoked, revokeClientsByJti, revokeClientsByUserId, verifyJwt } from './auth.mjs';
import { checkModuleAssetAccess, parseModuleProxyPath, proxyModuleRequest } from './proxy.mjs';

const PORT = Number.parseInt(process.env.PORT || '8081', 10);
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
const redisCmd = new RedisCommandClient({
  host: REDIS_HOST,
  port: REDIS_PORT,
  password: REDIS_PASSWORD,
});

let redisConnected = false;
let redisSocket = null;
let reconnectTimer = null;
let retryDelayMs = 1000;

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

  const frame = `event: MODULAR_OS_EVENT\ndata: ${rawMessage}\n\n`;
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

function scheduleReconnect() {
  if (reconnectTimer) return;
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    connectRedis();
  }, retryDelayMs);
  retryDelayMs = Math.min(retryDelayMs * 2, 15000);
}

function connectRedis() {
  let buffer = Buffer.alloc(0);
  const socket = net.createConnection({ host: REDIS_HOST, port: REDIS_PORT });
  redisSocket = socket;

  socket.on('connect', () => {
    redisConnected = true;
    retryDelayMs = 1000;
    if (REDIS_PASSWORD) {
      socket.write(encodeRespCommand(['AUTH', REDIS_PASSWORD]));
    }
    socket.write(encodeRespCommand(['SUBSCRIBE', REDIS_CHANNEL, REVOCATION_CHANNEL]));
    console.log(`[realtime-gateway] Subscribed to "${REDIS_CHANNEL}", "${REVOCATION_CHANNEL}" at ${REDIS_HOST}:${REDIS_PORT}`);
  });

  socket.on('data', (chunk) => {
    buffer = Buffer.concat([buffer, chunk]);
    while (true) {
      let parsed;
      try {
        parsed = parseRespFrame(buffer, 0);
      } catch (err) {
        console.error('[realtime-gateway] RESP parse error:', err.message);
        socket.destroy();
        return;
      }
      if (!parsed) break;
      buffer = buffer.subarray(parsed.nextOffset);

      if (parsed.value instanceof Error) {
        console.error('[realtime-gateway] Redis error:', parsed.value.message);
        continue;
      }

      if (Array.isArray(parsed.value) && parsed.value[0] === 'message' && typeof parsed.value[2] === 'string') {
        if (parsed.value[1] === REVOCATION_CHANNEL) {
          handleRevocation(parsed.value[2]);
        } else if (parsed.value[1] === REDIS_CHANNEL) {
          broadcast(parsed.value[2]);
        }
      }
    }
  });

  socket.on('error', (err) => {
    console.warn('[realtime-gateway] Redis socket error:', err.message);
  });

  socket.on('close', () => {
    redisConnected = false;
    scheduleReconnect();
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
  if (!user) {
    return { ok: false, status: 401, error_code: 'INVALID_OR_MISSING_TOKEN' };
  }
  return { ok: true, user };
}

const server = http.createServer(async (req, res) => {
  const urlObj = new URL(req.url || '/', 'http://localhost');

  if (req.method === 'GET' && urlObj.pathname === '/health') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ status: 'ok', redisConnected, clients: clients.size, maxClients: MAX_CLIENTS }));
    return;
  }

  if (req.method === 'GET' && urlObj.pathname === '/internal/module-access') {
    await checkModuleAssetAccess(req, res, { redisCmd, jwtSecret: JWT_SECRET, jwtIssuer: JWT_ISSUER });
    return;
  }

  if (req.method === 'GET' && (urlObj.pathname === '/events/stream' || urlObj.pathname === '/api/core/events/stream')) {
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

  if (urlObj.pathname.startsWith('/api/modules/')) {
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
    });
    return;
  }

  res.writeHead(404, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ success: false, message: 'Not found' }));
});

connectRedis();

server.listen(PORT, '0.0.0.0', () => {
  console.log(`[realtime-gateway] Listening on :${PORT}`);
});

function shutdown() {
  for (const client of clients) {
    if (!client.res.writableEnded && !client.res.destroyed) client.res.end();
  }
  clients.clear();
  redisSocket?.destroy();
  redisCmd.close();
  server.close(() => process.exit(0));
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
