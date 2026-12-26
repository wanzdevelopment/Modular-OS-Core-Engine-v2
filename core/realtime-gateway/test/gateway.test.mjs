import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { encodeRespCommand, parseRespFrame } from '../src/resp.mjs';
import { canReceiveEvent, verifyJwt } from '../src/auth.mjs';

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
