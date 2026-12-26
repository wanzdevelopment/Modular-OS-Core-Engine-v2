import test from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { createHmac } from 'node:crypto';
import { encodeRespCommand, parseRespFrame, RedisCommandClient, redisExists } from '../src/resp.mjs';
import { canReceiveEvent, revokeClientsByJti, verifyJwt } from '../src/auth.mjs';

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
