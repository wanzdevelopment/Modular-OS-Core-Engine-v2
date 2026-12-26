import http from 'node:http';
import net from 'node:net';
import { encodeRespCommand, parseRespFrame, redisExists } from './resp.mjs';
import { canReceiveEvent, revokeClientsByJti, verifyJwt } from './auth.mjs';

const PORT = Number.parseInt(process.env.PORT || '8081', 10);
const REDIS_HOST = process.env.REDIS_HOST || 'redis-broker';
const REDIS_PORT = Number.parseInt(process.env.REDIS_PORT || '6379', 10);
const REDIS_PASSWORD = process.env.REDIS_PASSWORD || '';
const REDIS_CHANNEL = process.env.REDIS_CHANNEL || 'modular_os_events';
const REVOCATION_CHANNEL = process.env.REDIS_REVOCATION_CHANNEL || 'modular_os_auth_revocations';
const REVOKED_PREFIX = 'cams:revoked:';
const JWT_SECRET = process.env.JWT_SECRET || '';
const JWT_ISSUER = process.env.JWT_ISSUER || 'modular-os-kernel';

if (JWT_SECRET.length < 32) {
  console.error('[realtime-gateway] FATAL: JWT_SECRET must be at least 32 characters.');
  process.exit(1);
}

const clients = new Set();
let redisConnected = false;
let redisSocket = null;
let reconnectTimer = null;
let retryDelayMs = 1000;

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
      client.res.write(frame);
    }
  }
}

function handleRevocation(rawMessage) {
  try {
    const data = JSON.parse(rawMessage);
    if (data?.jti) {
      revokeClientsByJti(clients, data.jti);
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

function extractToken(req, urlObj) {
  const auth = req.headers.authorization;
  if (auth && auth.startsWith('Bearer ')) {
    return auth.slice(7).trim();
  }
  return urlObj.searchParams.get('token') || '';
}

const server = http.createServer(async (req, res) => {
  const urlObj = new URL(req.url || '/', 'http://localhost');

  if (req.method === 'GET' && urlObj.pathname === '/health') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ status: 'ok', redisConnected, clients: clients.size }));
    return;
  }

  if (req.method === 'GET' && (urlObj.pathname === '/events/stream' || urlObj.pathname === '/api/core/events/stream')) {
    const token = extractToken(req, urlObj);
    const user = verifyJwt(token, JWT_SECRET, JWT_ISSUER);
    if (!user) {
      res.writeHead(401, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ success: false, error_code: 'INVALID_OR_MISSING_TOKEN' }));
      return;
    }

    if (user.jti) {
      try {
        const revoked = await redisExists({
          host: REDIS_HOST,
          port: REDIS_PORT,
          password: REDIS_PASSWORD,
          key: `${REVOKED_PREFIX}${user.jti}`,
        });
        if (revoked) {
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
    }

    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });

    const client = { res, user };
    clients.add(client);

    res.write(
      `event: endpoint_connected\ndata: ${JSON.stringify({
        status: 'connected',
        stream: 'realtime-gateway',
        timestamp: new Date().toISOString(),
      })}\n\n`
    );

    const heartbeat = setInterval(() => {
      res.write(': ping\n\n');
    }, 25000);

    req.on('close', () => {
      clearInterval(heartbeat);
      clients.delete(client);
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
  for (const client of clients) client.res.end();
  clients.clear();
  redisSocket?.destroy();
  server.close(() => process.exit(0));
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
