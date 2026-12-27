import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { signGatewayRequest, publishEvent, verifyKernelWebhook } from '../dist/server.js';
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

test('CoreAuth keeps user in memory, purges legacy localStorage tokens, and deduplicates refresh', async () => {
  const store = new Map([
    ['modular_os_cams_token', 'legacy-jwt'],
    ['modular_os_cams_user', '{}'],
  ]);
  const prevWindow = globalThis.window;
  const prevStorage = globalThis.localStorage;
  const prevFetch = globalThis.fetch;

  globalThis.localStorage = {
    getItem: (k) => store.get(k) ?? null,
    setItem: (k, v) => store.set(k, v),
    removeItem: (k) => store.delete(k),
  };
  globalThis.window = {
    localStorage: globalThis.localStorage,
    dispatchEvent: () => true,
  };

  let fetchCalls = 0;
  globalThis.fetch = async (url, init) => {
    fetchCalls++;
    assert.equal(url, '/api/core/extensions/cams/refresh');
    assert.equal(init.credentials, 'include');
    assert.equal(init.headers['X-Requested-With'], 'XMLHttpRequest');
    await new Promise((r) => setTimeout(r, 15));
    return new Response(
      JSON.stringify({
        success: true,
        user: { id: 42, email: 'admin@example.com', displayName: 'Admin', globalRole: 'super_admin' },
      }),
      { status: 200 }
    );
  };

  try {
    CoreAuth.setUser({ id: 1, email: 'u@e.c', displayName: 'U', globalRole: 'user' });
    assert.equal(store.has('modular_os_cams_token'), false);
    assert.equal(store.has('modular_os_cams_user'), false);
    assert.equal(CoreAuth.getToken(), null);

    const [r1, r2] = await Promise.all([
      CoreAuth.refreshSession('/api/core'),
      CoreAuth.refreshSession('/api/core'),
    ]);
    assert.equal(fetchCalls, 1, 'concurrent refreshes must share a single in-flight request');
    assert.equal(r1?.id, 42);
    assert.equal(r2?.id, 42);
    assert.equal(CoreAuth.getUser()?.globalRole, 'super_admin');

    CoreAuth.clearSession();
    assert.equal(CoreAuth.getUser(), null);
  } finally {
    globalThis.window = prevWindow;
    globalThis.localStorage = prevStorage;
    globalThis.fetch = prevFetch;
  }
});

test('verifyKernelWebhook validates signature and rejects tampering or stale timestamps', () => {
  const secret = 'mos_webhook_secret_123456';
  const body = JSON.stringify({ event: 'ORDER_CREATED', payload: { id: 1 } });
  const nowTs = Date.now().toString();
  const signed = signGatewayRequest({
    method: 'POST',
    path: '/hooks/events',
    body,
    secret,
    timestamp: nowTs,
  });

  assert.equal(
    verifyKernelWebhook({ path: '/hooks/events', body, secret, ...signed }),
    true
  );
  assert.equal(
    verifyKernelWebhook({ path: '/hooks/events', body: body + ' ', secret, ...signed }),
    false
  );

  const staleTs = (Date.now() - 120_000).toString();
  const stale = signGatewayRequest({
    method: 'POST',
    path: '/hooks/events',
    body,
    secret,
    timestamp: staleTs,
  });
  assert.equal(
    verifyKernelWebhook({ path: '/hooks/events', body, secret, ...stale, maxSkewSeconds: 60 }),
    false
  );
});
