import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import net from 'node:net';
import { createHmac } from 'node:crypto';
import { encodeRespCommand, parseRespFrame, RedisCommandClient, redisExists } from '../src/resp.mjs';
import { canReceiveEvent, isTokenRevoked, revokeClientsByJti, revokeClientsByUserId, verifyJwt } from '../src/auth.mjs';
import { checkModuleAssetAccess, parseModuleAssetId, parseModuleProxyPath, proxyModuleRequest } from '../src/proxy.mjs';

const SECRET = 'test_realtime_gateway_jwt_secret_key_32bytes';

function makeToken(payload, secret = SECRET) {
  const h = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const p = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const s = createHmac('sha256', secret).update(`${h}.${p}`).digest('base64url');
  return `${h}.${p}.${s}`;
}

test('encodeRespCommand and parseRespFrame handle UTF-8 Pub/Sub frames and partial chunks', () => {
  const cmd = encodeRespCommand(['SUBSCRIBE', 'modular_os_events']);
  assert.equal(cmd, '*2\r\n$9\r\nSUBSCRIBE\r\n$17\r\nmodular_os_events\r\n');

  const payload = JSON.stringify({ id: '1', event: 'DEMO', payload: { text: 'Xin chào Việt Nam!' } });
  const byteLen = Buffer.byteLength(payload, 'utf8');
  const full = Buffer.from(`*3\r\n$7\r\nmessage\r\n$17\r\nmodular_os_events\r\n$${byteLen}\r\n${payload}\r\n`);

  assert.equal(parseRespFrame(full.subarray(0, 12)), null);
  const parsed = parseRespFrame(full);
  assert.ok(parsed);
  assert.deepEqual(parsed.value, ['message', 'modular_os_events', payload]);
  assert.equal(parsed.nextOffset, full.length);
});

test('redisExists parses AUTH + EXISTS replies accurately', async () => {
  const server = net.createServer((socket) => {
    let buf = Buffer.alloc(0);
    socket.on('data', (chunk) => {
      buf = Buffer.concat([buf, chunk]);
      while (true) {
        const frame = parseRespFrame(buf, 0);
        if (!frame) break;
        buf = buf.subarray(frame.nextOffset);
        const cmd = frame.value[0];
        if (cmd === 'AUTH') socket.write('+OK\r\n');
        else if (cmd === 'EXISTS') socket.write(frame.value[1] === 'cams:revoked:yes' ? ':1\r\n' : ':0\r\n');
        else if (cmd === 'QUIT') socket.end('+OK\r\n');
      }
    });
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  try {
    assert.equal(await redisExists({ host: '127.0.0.1', port, password: 'pw', key: 'cams:revoked:yes' }), true);
    assert.equal(await redisExists({ host: '127.0.0.1', port, password: 'pw', key: 'cams:revoked:no' }), false);
  } finally {
    server.close();
  }
});

test('verifyJwt validates signature, expiry, and issuer', () => {
  const future = Math.floor(Date.now() / 1000) + 600;
  const good = makeToken({ sub: '7', iss: 'modular-os-kernel', global_role: 'user', exp: future });
  assert.equal(verifyJwt(good, SECRET, 'modular-os-kernel')?.sub, '7');

  assert.equal(verifyJwt(good, 'wrong_secret_value_at_least_32_characters', 'modular-os-kernel'), null);
  assert.equal(verifyJwt(makeToken({ sub: '7', iss: 'other', exp: future }), SECRET, 'modular-os-kernel'), null);
  assert.equal(verifyJwt(makeToken({ sub: '7', iss: 'modular-os-kernel', exp: 100 }), SECRET, 'modular-os-kernel'), null);
});

test('canReceiveEvent enforces public, admin, and user scopes', () => {
  const regular = { sub: '10', global_role: 'user' };
  const admin = { sub: '2', global_role: 'admin' };
  const superAdmin = { sub: '1', global_role: 'super_admin' };

  assert.equal(canReceiveEvent(regular, { scope: 'public' }), true);
  assert.equal(canReceiveEvent(regular, { scope: 'admin' }), false);
  assert.equal(canReceiveEvent(admin, { scope: 'admin' }), true);
  assert.equal(canReceiveEvent(regular, { scope: 'user', target_user_id: 10 }), true);
  assert.equal(canReceiveEvent(regular, { scope: 'user', target_user_id: 99 }), false);
  assert.equal(canReceiveEvent(superAdmin, { scope: 'user', target_user_id: 99 }), true);
});

test('revokeClientsByJti disconnects only matching jti clients', () => {
  const makeClient = (jti) => {
    const client = {
      user: { jti },
      events: [],
      ended: false,
      res: {
        write(chunk) { client.events.push(chunk); },
        end() { client.ended = true; },
      },
    };
    return client;
  };

  const c1 = makeClient('jti-target');
  const c2 = makeClient('jti-other');
  const clients = new Set([c1, c2]);

  const removed = revokeClientsByJti(clients, 'jti-target');
  assert.equal(removed, 1);
  assert.equal(clients.size, 1);
  assert.equal(c1.ended, true);
  assert.ok(c1.events[0].includes('session_revoked'));
  assert.equal(c2.ended, false);
});

test('RedisCommandClient pipelines AUTH, EXISTS, GETDEL and reconnects after drop', async () => {
  const store = new Map([['sse:ticket:abc123', '{"sub":"1"}'], ['cams:revoked:j1', '1']]);
  let connections = 0;

  const server = net.createServer((socket) => {
    connections++;
    let buf = Buffer.alloc(0);
    socket.on('data', (chunk) => {
      buf = Buffer.concat([buf, chunk]);
      while (true) {
        const frame = parseRespFrame(buf, 0);
        if (!frame) break;
        buf = buf.subarray(frame.nextOffset);
        const [cmd, key] = frame.value;
        if (cmd === 'AUTH') {
          socket.write('+OK\r\n');
        } else if (cmd === 'EXISTS') {
          socket.write(store.has(key) ? ':1\r\n' : ':0\r\n');
        } else if (cmd === 'GETDEL') {
          if (store.has(key)) {
            const val = store.get(key);
            store.delete(key);
            socket.write(`$${Buffer.byteLength(val, 'utf8')}\r\n${val}\r\n`);
          } else {
            socket.write('$-1\r\n');
          }
        } else if (cmd === 'DROP') {
          socket.destroy();
          return;
        }
      }
    });
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const client = new RedisCommandClient({ host: '127.0.0.1', port, password: 'pw', timeoutMs: 1000 });

  try {
    const [existsReply, firstTicket, secondTicket] = await Promise.all([
      client.send(['EXISTS', 'cams:revoked:j1']),
      client.send(['GETDEL', 'sse:ticket:abc123']),
      client.send(['GETDEL', 'sse:ticket:abc123']),
    ]);
    assert.equal(existsReply, 1);
    assert.equal(firstTicket, '{"sub":"1"}');
    assert.equal(secondTicket, null);
    assert.equal(connections, 1, 'must reuse one persistent socket');

    await assert.rejects(() => client.send(['DROP']));
    assert.equal(await client.send(['EXISTS', 'cams:revoked:j1']), 1, 'must reconnect cleanly after drop');
    assert.equal(connections, 2);
  } finally {
    client.close();
    server.close();
  }
});

test('parseModuleProxyPath parses valid module routes and rejects invalid IDs', () => {
  assert.deepEqual(parseModuleProxyPath('/api/modules/starter-emitter/emit'), {
    moduleId: 'starter-emitter',
    targetPath: '/emit',
  });
  assert.deepEqual(parseModuleProxyPath('/api/modules/shop_v2'), {
    moduleId: 'shop_v2',
    targetPath: '/',
  });
  assert.equal(parseModuleProxyPath('/api/modules/../evil'), null);
  assert.equal(parseModuleProxyPath('/api/core/health'), null);
});

test('proxyModuleRequest forwards POST JSON, returns 404 for missing backend and 502 when unreachable', async () => {
  const upstream = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      res.writeHead(201, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        method: req.method,
        url: req.url,
        customHeader: req.headers['x-test-flag'] || null,
        body: JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'),
      }));
    });
  });

  await new Promise((resolve) => upstream.listen(0, '127.0.0.1', resolve));
  const upstreamPort = upstream.address().port;

  // Grab a guaranteed-closed port for 502 check
  const closedServer = http.createServer();
  await new Promise((resolve) => closedServer.listen(0, '127.0.0.1', resolve));
  const closedPort = closedServer.address().port;
  await new Promise((resolve) => closedServer.close(resolve));

  const routes = new Map([
    ['module:backend:demo-ok', `http://127.0.0.1:${upstreamPort}`],
    ['module:backend:demo-down', `http://127.0.0.1:${closedPort}`],
  ]);
  const mockRedis = {
    async send([cmd, key]) {
      assert.equal(cmd, 'GET');
      return routes.get(key) ?? null;
    },
  };

  const proxyServer = http.createServer(async (req, res) => {
    const urlObj = new URL(req.url, 'http://localhost');
    const parsed = parseModuleProxyPath(urlObj.pathname);
    await proxyModuleRequest(req, res, {
      redisCmd: mockRedis,
      moduleId: parsed.moduleId,
      targetPath: parsed.targetPath,
      search: urlObj.search,
    });
  });
  await new Promise((resolve) => proxyServer.listen(0, '127.0.0.1', resolve));
  const proxyPort = proxyServer.address().port;

  try {
    const okRes = await fetch(`http://127.0.0.1:${proxyPort}/api/modules/demo-ok/emit?v=1`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Test-Flag': 'yes' },
      body: JSON.stringify({ hello: 'world' }),
    });
    assert.equal(okRes.status, 201);
    const okData = await okRes.json();
    assert.equal(okData.url, '/emit?v=1');
    assert.equal(okData.customHeader, 'yes');
    assert.deepEqual(okData.body, { hello: 'world' });

    const missingRes = await fetch(`http://127.0.0.1:${proxyPort}/api/modules/unknown-mod/health`);
    assert.equal(missingRes.status, 404);
    assert.equal((await missingRes.json()).error_code, 'MODULE_BACKEND_NOT_FOUND');

    const downRes = await fetch(`http://127.0.0.1:${proxyPort}/api/modules/demo-down/health`);
    assert.equal(downRes.status, 502);
    assert.equal((await downRes.json()).error_code, 'MODULE_BACKEND_UNAVAILABLE');
  } finally {
    proxyServer.close();
    upstream.close();
  }
});

test('revokeClientsByUserId and isTokenRevoked enforce account-level revocation', async () => {
  const makeClient = (sub, jti) => {
    const client = {
      user: { sub, jti },
      events: [],
      ended: false,
      res: {
        write(chunk) { client.events.push(chunk); },
        end() { client.ended = true; },
      },
    };
    return client;
  };

  const u1a = makeClient('42', 'j1');
  const u1b = makeClient('42', 'j2');
  const u2 = makeClient('99', 'j3');
  const clients = new Set([u1a, u1b, u2]);

  assert.equal(revokeClientsByUserId(clients, 42), 2);
  assert.equal(u1a.ended, true);
  assert.equal(u1b.ended, true);
  assert.equal(u2.ended, false);
  assert.ok(u1a.events[0].includes('account_revoked'));

  const mockRedis = {
    async send([cmd, key]) {
      if (cmd === 'EXISTS' && key === 'cams:revoked:bad-jti') return 1;
      if (cmd === 'GET' && key === 'cams:revoked_before:42') return '1000';
      return cmd === 'EXISTS' ? 0 : null;
    },
  };

  assert.equal(await isTokenRevoked(mockRedis, { sub: '42', jti: 'bad-jti', iat: 2000 }), true);
  assert.equal(await isTokenRevoked(mockRedis, { sub: '42', jti: 'ok-jti', iat: 1000 }), true);
  assert.equal(await isTokenRevoked(mockRedis, { sub: '42', jti: 'ok-jti', iat: 1001 }), false);
});

test('proxyModuleRequest enforces requires_auth, blocks revoked tokens, and strips spoofed identity headers', async () => {
  const upstream = http.createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({
      uid: req.headers['x-modular-user-id'] || null,
      role: req.headers['x-modular-user-role'] || null,
    }));
  });
  await new Promise((resolve) => upstream.listen(0, '127.0.0.1', resolve));
  const upstreamPort = upstream.address().port;

  const mockRedis = {
    async send([cmd, key]) {
      if (cmd === 'GET' && key === 'module:backend:priv-mod') {
        return JSON.stringify({ url: `http://127.0.0.1:${upstreamPort}`, requires_auth: true });
      }
      if (cmd === 'GET' && key === 'cams:revoked_before:7') return '2000';
      return cmd === 'EXISTS' ? 0 : null;
    },
  };

  const proxyServer = http.createServer(async (req, res) => {
    const urlObj = new URL(req.url, 'http://localhost');
    const parsed = parseModuleProxyPath(urlObj.pathname);
    await proxyModuleRequest(req, res, {
      redisCmd: mockRedis,
      moduleId: parsed.moduleId,
      targetPath: parsed.targetPath,
      jwtSecret: SECRET,
      jwtIssuer: 'modular-os-kernel',
    });
  });
  await new Promise((resolve) => proxyServer.listen(0, '127.0.0.1', resolve));
  const proxyPort = proxyServer.address().port;
  const future = Math.floor(Date.now() / 1000) + 600;

  try {
    const unauth = await fetch(`http://127.0.0.1:${proxyPort}/api/modules/priv-mod/me`, {
      headers: { 'x-modular-user-id': '1', 'x-modular-user-role': 'super_admin' },
    });
    assert.equal(unauth.status, 401);

    const revokedTok = makeToken({ sub: '7', iss: 'modular-os-kernel', global_role: 'user', iat: 1999, exp: future });
    const revRes = await fetch(`http://127.0.0.1:${proxyPort}/api/modules/priv-mod/me`, {
      headers: { Authorization: `Bearer ${revokedTok}` },
    });
    assert.equal(revRes.status, 401);

    const validTok = makeToken({ sub: '7', iss: 'modular-os-kernel', global_role: 'admin', iat: 2001, exp: future });
    const okRes = await fetch(`http://127.0.0.1:${proxyPort}/api/modules/priv-mod/me`, {
      headers: {
        Authorization: `Bearer ${validTok}`,
        'x-modular-user-id': '1',
        'x-modular-user-role': 'super_admin',
      },
    });
    assert.equal(okRes.status, 200);
    assert.deepEqual(await okRes.json(), { uid: '7', role: 'admin' });

    // HttpOnly cookie auth works for GET and enforces CSRF header on POST
    const cookieGet = await fetch(`http://127.0.0.1:${proxyPort}/api/modules/priv-mod/me`, {
      headers: { Cookie: `mos_access_token=${encodeURIComponent(validTok)}` },
    });
    assert.equal(cookieGet.status, 200);
    assert.deepEqual(await cookieGet.json(), { uid: '7', role: 'admin' });

    const cookiePostNoCsrf = await fetch(`http://127.0.0.1:${proxyPort}/api/modules/priv-mod/me`, {
      method: 'POST',
      headers: { Cookie: `mos_access_token=${encodeURIComponent(validTok)}` },
    });
    assert.equal(cookiePostNoCsrf.status, 403);
    assert.equal((await cookiePostNoCsrf.json()).error_code, 'CSRF_CHECK_FAILED');

    const cookiePostWithCsrf = await fetch(`http://127.0.0.1:${proxyPort}/api/modules/priv-mod/me`, {
      method: 'POST',
      headers: {
        Cookie: `mos_access_token=${encodeURIComponent(validTok)}`,
        'X-Requested-With': 'XMLHttpRequest',
      },
    });
    assert.equal(cookiePostWithCsrf.status, 200);
  } finally {
    proxyServer.close();
    upstream.close();
  }
});

test('parseModuleAssetId and checkModuleAssetAccess enforce fail-closed static gate', async () => {
  assert.equal(parseModuleAssetId('/modules/starter-emitter/index.html?v=1'), 'starter-emitter');
  assert.equal(parseModuleAssetId('/modules/notes'), 'notes');
  assert.equal(parseModuleAssetId('/modules/../secret'), null);
  assert.equal(parseModuleAssetId('/other/path'), null);

  const accessMap = new Map([
    ['module:access:pub-mod', JSON.stringify({ active: true, requires_auth: false })],
    ['module:access:off-mod', JSON.stringify({ active: false, requires_auth: false })],
    ['module:access:priv-mod', JSON.stringify({ active: true, requires_auth: true })],
  ]);
  const mockRedis = {
    async send([cmd, key]) {
      if (cmd === 'GET' && key === 'cams:revoked_before:9') return '2000';
      if (cmd === 'GET') return accessMap.get(key) ?? null;
      return cmd === 'EXISTS' ? 0 : null;
    },
  };

  const authServer = http.createServer(async (req, res) => {
    await checkModuleAssetAccess(req, res, {
      redisCmd: mockRedis,
      jwtSecret: SECRET,
      jwtIssuer: 'modular-os-kernel',
    });
  });
  await new Promise((resolve) => authServer.listen(0, '127.0.0.1', resolve));
  const port = authServer.address().port;
  const future = Math.floor(Date.now() / 1000) + 600;
  const check = (uri, headers = {}) =>
    fetch(`http://127.0.0.1:${port}/internal/module-access`, {
      headers: { 'X-Original-URI': uri, ...headers },
    });

  try {
    assert.equal((await check('/modules/pub-mod/index.html')).status, 200);
    assert.equal((await check('/modules/off-mod/index.html')).status, 403);
    assert.equal((await check('/modules/unknown/index.html')).status, 403);
    assert.equal((await check('/modules/../etc/passwd')).status, 403);
    assert.equal((await check('/modules/priv-mod/index.html')).status, 401);

    const revokedTok = makeToken({ sub: '9', iss: 'modular-os-kernel', iat: 1999, exp: future });
    assert.equal((await check('/modules/priv-mod/index.html', { Authorization: `Bearer ${revokedTok}` })).status, 401);

    const validTok = makeToken({ sub: '9', iss: 'modular-os-kernel', iat: 2001, exp: future });
    assert.equal((await check('/modules/priv-mod/index.html', { Authorization: `Bearer ${validTok}` })).status, 200);
    assert.equal((await check('/modules/priv-mod/index.html', { Cookie: `mos_access_token=${encodeURIComponent(validTok)}` })).status, 200);
  } finally {
    authServer.close();
  }
});
