import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { signGatewayRequest, publishEvent } from '../dist/server.js';
import { CoreAuth } from '../dist/client.js';

test('signGatewayRequest builds canonical v2 HMAC-SHA256 signature and unique nonces', () => {
  const body = JSON.stringify({ event: 'PING', payload: { ok: true } });
  const a = signGatewayRequest({
    method: 'post',
    path: 'api/event-bus/publish',
    body,
    secret: 'mos_test_secret_123456',
    timestamp: '1700000000000',
    nonce: 'nonce_12345678',
  });
  const expected = createHmac('sha256', 'mos_test_secret_123456')
    .update(`POST\n/api/event-bus/publish\n1700000000000\nnonce_12345678\n${body}`)
    .digest('hex');

  assert.equal(a.signature, expected);
  const b = signGatewayRequest({ method: 'POST', path: '/api/event-bus/publish', body, secret: 'mos_test_secret_123456' });
  const c = signGatewayRequest({ method: 'POST', path: '/api/event-bus/publish', body, secret: 'mos_test_secret_123456' });
  assert.notEqual(b.nonce, c.nonce);
});

test('publishEvent sends all zero-trust headers and throws on HTTP error', async () => {
  let captured = null;
  const okFetch = async (url, init) => {
    captured = { url, init };
    return new Response(JSON.stringify({ success: true }), { status: 201 });
  };

  const result = await publishEvent({
    gatewayUrl: 'http://laravel-core:8000/api/',
    moduleId: 'starter-emitter',
    moduleSecret: 'mos_test_secret_123456',
    event: 'STARTER_MESSAGE_SENT',
    payload: { message: 'hello' },
    fetchImpl: okFetch,
  });

  assert.deepEqual(result, { success: true });
  assert.equal(captured.url, 'http://laravel-core:8000/api/event-bus/publish');
  assert.equal(captured.init.headers['X-Module-ID'], 'starter-emitter');
  assert.ok(captured.init.headers['X-Timestamp']);
  assert.ok(captured.init.headers['X-Nonce']);
  assert.ok(captured.init.headers['X-HMAC-Signature']);

  const failFetch = async () => new Response('Forbidden', { status: 403 });
  await assert.rejects(
    () =>
      publishEvent({
        gatewayUrl: 'http://laravel-core:8000/api',
        moduleId: 'starter-emitter',
        moduleSecret: 'mos_test_secret_123456',
        event: 'STARTER_MESSAGE_SENT',
        payload: {},
        fetchImpl: failFetch,
      }),
    /Gateway rejected event \(403\)/
  );
});

test('CoreAuth.getUser rejects expired JWT and decodes valid JWT', () => {
  const store = new Map();
  const prevWindow = globalThis.window;
  const prevStorage = globalThis.localStorage;
  globalThis.localStorage = {
    getItem: (k) => store.get(k) ?? null,
    setItem: (k, v) => store.set(k, v),
    removeItem: (k) => store.delete(k),
  };
  globalThis.window = {
    localStorage: globalThis.localStorage,
    dispatchEvent: () => true,
  };

  try {
    const b64 = (obj) => Buffer.from(JSON.stringify(obj)).toString('base64url');
    const expired = `${b64({ alg: 'HS256' })}.${b64({ sub: '1', email: 'a@b.c', display_name: 'A', exp: 1 })}.sig`;
    store.set('modular_os_cams_token', expired);
    assert.equal(CoreAuth.getUser(), null);
    assert.equal(store.has('modular_os_cams_token'), false);

    const valid = `${b64({ alg: 'HS256' })}.${b64({
      sub: '42',
      email: 'admin@example.com',
      display_name: 'Admin',
      global_role: 'super_admin',
      exp: Math.floor(Date.now() / 1000) + 3600,
    })}.sig`;
    store.set('modular_os_cams_token', valid);
    assert.deepEqual(CoreAuth.getUser(), {
      id: '42',
      email: 'admin@example.com',
      displayName: 'Admin',
      avatar: undefined,
      globalRole: 'super_admin',
    });
  } finally {
    globalThis.window = prevWindow;
    globalThis.localStorage = prevStorage;
  }
});
