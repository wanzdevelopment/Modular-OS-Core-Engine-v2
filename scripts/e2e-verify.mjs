import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

const BASE_URL = (process.env.BASE_URL || 'http://localhost').replace(/\/+$/, '');
const ADMIN_EMAIL = process.env.CAMS_SUPERADMIN_EMAIL || 'admin@modular-os.internal';
const ADMIN_PASSWORD = process.env.CAMS_SUPERADMIN_PASSWORD || '';

if (!ADMIN_PASSWORD) {
  console.error('[e2e] CAMS_SUPERADMIN_PASSWORD is required.');
  process.exit(1);
}

function createSseReader(response) {
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  return {
    async nextEvent(timeoutMs = 8000) {
      const deadline = Date.now() + timeoutMs;
      while (Date.now() < deadline) {
        const sep = buffer.indexOf('\n\n');
        if (sep !== -1) {
          const raw = buffer.slice(0, sep);
          buffer = buffer.slice(sep + 2);
          if (raw.startsWith(':')) continue;
          const eventLine = raw.split('\n').find((l) => l.startsWith('event: '));
          const dataLine = raw.split('\n').find((l) => l.startsWith('data: '));
          return {
            event: eventLine ? eventLine.slice(7).trim() : 'message',
            data: dataLine ? dataLine.slice(6) : '',
          };
        }

        const remaining = Math.max(100, deadline - Date.now());
        const chunk = await Promise.race([
          reader.read(),
          new Promise((_, reject) => setTimeout(() => reject(new Error('SSE read timeout')), remaining)),
        ]);
        if (chunk.done) return null;
        buffer += decoder.decode(chunk.value, { stream: true });
      }
      throw new Error('SSE wait timed out');
    },
    cancel() {
      return reader.cancel().catch(() => {});
    },
  };
}

async function run() {
  console.log(`[e2e] Targeting ${BASE_URL}`);

  // 1. Unauthenticated security gates
  const unauthAdmin = await fetch(`${BASE_URL}/api/core/admin/modules`);
  assert.equal(unauthAdmin.status, 401, 'Unauthenticated admin route must return 401');
  const unauthSse = await fetch(`${BASE_URL}/api/core/events/stream`);
  assert.equal(unauthSse.status, 401, 'Unauthenticated SSE route must return 401');
  const guestHealth = await fetch(`${BASE_URL}/api/core/health`);
  assert.equal(guestHealth.status, 200, 'Public health endpoint must return 200');
  const guestHealthJson = await guestHealth.json();
  assert.equal(guestHealthJson.status, 'ok', 'Public health status must be ok');
  assert.equal('checks' in guestHealthJson, false, 'Public health must not expose checks/node_version');

  // 1b. Server-side SEO endpoints (robots.txt, sitemap.xml, meta-injected shell)
  const robotsRes = await fetch(`${BASE_URL}/robots.txt`);
  assert.equal(robotsRes.status, 200, 'robots.txt must return 200');
  const robotsText = await robotsRes.text();
  assert.ok(robotsText.includes('Disallow: /admin'), 'robots.txt must disallow /admin');
  assert.ok(robotsText.includes('Sitemap:'), 'robots.txt must include Sitemap link');

  const sitemapRes = await fetch(`${BASE_URL}/sitemap.xml`);
  assert.equal(sitemapRes.status, 200, 'sitemap.xml must return 200');
  const sitemapText = await sitemapRes.text();
  assert.ok(sitemapText.includes('/m/starter-emitter'), 'sitemap.xml must list public starter-emitter module');

  const rootHtmlRes = await fetch(`${BASE_URL}/`);
  assert.equal(rootHtmlRes.status, 200, 'Root / must return 200');
  const rootHtml = await rootHtmlRes.text();
  assert.ok(rootHtml.includes('<meta name="robots" content="noindex, nofollow"'), 'Root / without default home must include noindex');

  const emitterHtmlRes = await fetch(`${BASE_URL}/m/starter-emitter`);
  assert.equal(emitterHtmlRes.status, 200, 'Public module route /m/starter-emitter must return 200');
  const emitterHtml = await emitterHtmlRes.text();
  assert.ok(emitterHtml.includes('<meta name="robots" content="index, follow"'), 'Public module route must be indexable');
  assert.ok(emitterHtml.includes('Starter Emitter'), 'Public module route must inject module name in metadata');

  // 2. Login via CAMS & verify HttpOnly cookie auth + rotating refresh reuse detection
  const getCookieValue = (res, name) => {
    const list = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [];
    for (const raw of list) {
      const pair = raw.split(';', 1)[0];
      const eq = pair.indexOf('=');
      if (eq !== -1 && pair.slice(0, eq).trim() === name) return pair.slice(eq + 1).trim();
    }
    return '';
  };

  const cookieLoginRes = await fetch(`${BASE_URL}/api/core/extensions/cams/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ email: ADMIN_EMAIL, password: ADMIN_PASSWORD }),
  });
  assert.equal(cookieLoginRes.status, 200, 'Initial cookie login must succeed');
  const accessCookie1 = getCookieValue(cookieLoginRes, 'mos_access_token');
  const refreshCookie1 = getCookieValue(cookieLoginRes, 'mos_refresh_token');
  assert.ok(accessCookie1 && refreshCookie1, 'Login must set mos_access_token and mos_refresh_token cookies');

  const cookieMe = await fetch(`${BASE_URL}/api/core/extensions/cams/me`, {
    headers: { Cookie: `mos_access_token=${accessCookie1}`, Accept: 'application/json' },
  });
  assert.equal(cookieMe.status, 200, 'GET /me must authenticate via HttpOnly cookie');

  const refreshRes = await fetch(`${BASE_URL}/api/core/extensions/cams/refresh`, {
    method: 'POST',
    headers: {
      Cookie: `mos_refresh_token=${refreshCookie1}`,
      'X-Requested-With': 'XMLHttpRequest',
      Accept: 'application/json',
    },
  });
  assert.equal(refreshRes.status, 200, 'Refresh endpoint must rotate cookie token');
  const refreshCookie2 = getCookieValue(refreshRes, 'mos_refresh_token');
  assert.ok(refreshCookie2 && refreshCookie2 !== refreshCookie1, 'Rotated refresh token must differ');

  // Replaying old refresh token must fail AND revoke the family
  const replayRes = await fetch(`${BASE_URL}/api/core/extensions/cams/refresh`, {
    method: 'POST',
    headers: {
      Cookie: `mos_refresh_token=${refreshCookie1}`,
      'X-Requested-With': 'XMLHttpRequest',
      Accept: 'application/json',
    },
  });
  assert.equal(replayRes.status, 401, 'Replayed refresh token must be rejected');

  const familyCheckRes = await fetch(`${BASE_URL}/api/core/extensions/cams/refresh`, {
    method: 'POST',
    headers: {
      Cookie: `mos_refresh_token=${refreshCookie2}`,
      'X-Requested-With': 'XMLHttpRequest',
      Accept: 'application/json',
    },
  });
  assert.equal(familyCheckRes.status, 401, 'Entire refresh token family must be revoked after reuse');

  // Logout using ONLY refresh cookie (simulating expired access cookie) must revoke refresh family
  const refreshOnlyLogin = await fetch(`${BASE_URL}/api/core/extensions/cams/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ email: ADMIN_EMAIL, password: ADMIN_PASSWORD }),
  });
  const refreshOnlyCookie = getCookieValue(refreshOnlyLogin, 'mos_refresh_token');
  assert.ok(refreshOnlyCookie, 'Expected refresh cookie for refresh-only logout check');
  const refreshOnlyLogout = await fetch(`${BASE_URL}/api/core/extensions/cams/logout`, {
    method: 'POST',
    headers: {
      Cookie: `mos_refresh_token=${refreshOnlyCookie}`,
      'X-Requested-With': 'XMLHttpRequest',
      Accept: 'application/json',
    },
  });
  assert.equal(refreshOnlyLogout.status, 200, 'Logout with only refresh cookie must succeed');
  const postRefreshOnlyLogout = await fetch(`${BASE_URL}/api/core/extensions/cams/refresh`, {
    method: 'POST',
    headers: {
      Cookie: `mos_refresh_token=${refreshOnlyCookie}`,
      'X-Requested-With': 'XMLHttpRequest',
      Accept: 'application/json',
    },
  });
  assert.equal(postRefreshOnlyLogout.status, 401, 'Refresh after refresh-only logout must fail');

  // Fresh login for remaining E2E checks
  const loginRes = await fetch(`${BASE_URL}/api/core/extensions/cams/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ email: ADMIN_EMAIL, password: ADMIN_PASSWORD }),
  });
  assert.equal(loginRes.status, 200, `CAMS login must succeed (got ${loginRes.status}: ${loginRes.status !== 200 ? await loginRes.text() : ''})`);
  const { token } = await loginRes.json();
  assert.ok(token, 'JWT token must be issued');

  // 3. Admin registry must list starter modules without leaking secrets
  const modulesRes = await fetch(`${BASE_URL}/api/core/admin/modules`, {
    headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
  });
  assert.equal(modulesRes.status, 200);
  const { modules } = await modulesRes.json();
  const emitter = modules.find((m) => m.module_id === 'starter-emitter');
  assert.ok(emitter, 'starter-emitter must exist in registry');
  assert.equal('secret_key' in emitter, false, 'secret_key must never be exposed');
  assert.equal('secret_key_encrypted' in emitter, false, 'secret_key_encrypted must never be exposed');

  // 3b. Dynamic BFF Proxy checks + Module Health Probe + Audit Trail
  const unknownBff = await fetch(`${BASE_URL}/api/modules/non-existent-module/health`);
  assert.equal(unknownBff.status, 404, 'Unknown dynamic BFF route must return 404');

  const emitterHealth = await fetch(`${BASE_URL}/api/modules/starter-emitter/health`);
  assert.equal(emitterHealth.status, 200, 'starter-emitter health via dynamic BFF proxy must return 200');

  const probeRes = await fetch(`${BASE_URL}/api/core/admin/modules/health`, {
    headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
  });
  assert.equal(probeRes.status, 200, 'Module health probe endpoint must return 200');
  const probeData = await probeRes.json();
  const emitterProbe = probeData.modules.find((m) => m.module_id === 'starter-emitter');
  const listenerProbe = probeData.modules.find((m) => m.module_id === 'starter-listener');
  assert.equal(emitterProbe?.status, 'healthy', `Expected starter-emitter healthy, got ${JSON.stringify(emitterProbe)}`);
  assert.equal(typeof emitterProbe?.latency_ms, 'number', 'Healthy probe must report numeric latency_ms');
  assert.equal(listenerProbe?.status, 'static', `Expected starter-listener static, got ${JSON.stringify(listenerProbe)}`);

  const auditRes = await fetch(`${BASE_URL}/api/core/admin/audit-logs`, {
    headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
  });
  assert.equal(auditRes.status, 200, 'Audit logs endpoint must return 200');

  const adminHealth = await fetch(`${BASE_URL}/api/core/health`, {
    headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
  });
  assert.equal(adminHealth.status, 200, 'Admin health endpoint must return 200');
  const adminHealthJson = await adminHealth.json();
  assert.equal(adminHealthJson?.checks?.database, 'connected', 'Admin health must include database check');

  // 3b-ii. Live Nginx static asset auth_request gate (fail-closed)
  const pubAsset = await fetch(`${BASE_URL}/modules/starter-emitter/index.html`);
  assert.equal(pubAsset.status, 200, 'Public module static asset must return 200');
  const unknownAsset = await fetch(`${BASE_URL}/modules/non-existent/index.html`);
  assert.equal(unknownAsset.status, 403, 'Unregistered module static asset must fail closed with 403');

  const privGateId = 'e2e-priv-gate';
  const createPrivRes = await fetch(`${BASE_URL}/api/core/admin/modules`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({
      module_id: privGateId,
      name: 'E2E Private Gate',
      frontend_type: 'iframe',
      remote_entry_url: `/modules/${privGateId}/index.html`,
      requires_auth: true,
      is_active: true,
    }),
  });
  assert.equal(createPrivRes.status, 201, `Creating ${privGateId} must succeed (got ${createPrivRes.status})`);
  const privDbId = (await createPrivRes.json())?.module?.id;
  try {
    const privUnauthAsset = await fetch(`${BASE_URL}/modules/${privGateId}/index.html`);
    assert.equal(privUnauthAsset.status, 401, 'Private module static asset without auth must return 401');
    const privAuthAsset = await fetch(`${BASE_URL}/modules/${privGateId}/index.html`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(privAuthAsset.status, 404, 'Private module static asset with valid auth must pass gate (404 from try_files)');
  } finally {
    if (privDbId) {
      await fetch(`${BASE_URL}/api/core/admin/modules/${privDbId}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
      });
    }
  }

  // 3c. Website Engine checks (bootstrap site config, users RBAC, site settings, per-user notifications)
  const bootstrapData = await (await fetch(`${BASE_URL}/api/core/bootstrap`)).json();
  assert.ok(bootstrapData?.site?.site_name, 'bootstrap must include site.site_name');

  const usersRes = await fetch(`${BASE_URL}/api/core/admin/users`, {
    headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
  });
  assert.equal(usersRes.status, 200, 'Admin users endpoint must return 200');

  const siteRes = await fetch(`${BASE_URL}/api/core/admin/site-settings`, {
    headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
  });
  assert.equal(siteRes.status, 200, 'Admin site-settings endpoint must return 200');

  const notifSend = await fetch(`${BASE_URL}/api/core/extensions/notifications/send`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ title: 'e2e-check', message: 'persistence ok', type: 'info' }),
  });
  assert.equal(notifSend.status, 201, `Notification send must return 201 (got ${notifSend.status})`);

  const notifBefore = await (await fetch(`${BASE_URL}/api/core/extensions/notifications`, {
    headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
  })).json();
  assert.ok(notifBefore.unread_count >= 1, 'Expected unread notification count >= 1');

  const readAllRes = await fetch(`${BASE_URL}/api/core/extensions/notifications/read-all`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
  });
  assert.equal(readAllRes.status, 200, 'Mark all read must return 200');

  const notifAfter = await (await fetch(`${BASE_URL}/api/core/extensions/notifications`, {
    headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
  })).json();
  assert.equal(notifAfter.unread_count, 0, 'Expected unread_count === 0 after read-all');

  // 4. Verify ?token= query param and scoped module_access JWT are rejected on SSE stream, then issue a single-use SSE ticket
  const queryTokenSse = await fetch(`${BASE_URL}/api/core/events/stream?token=${encodeURIComponent(token)}`);
  assert.equal(queryTokenSse.status, 401, 'SSE stream must reject JWT in query string');

  const modTokRes = await fetch(`${BASE_URL}/api/core/modules/starter-emitter/token`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
  });
  assert.equal(modTokRes.status, 200, 'Scoped module token issuance must succeed');
  const { token: scopedModToken } = await modTokRes.json();
  const scopedSse = await fetch(`${BASE_URL}/api/core/events/stream`, {
    headers: { Authorization: `Bearer ${scopedModToken}` },
  });
  assert.equal(scopedSse.status, 401, 'SSE stream must reject scoped module_access JWT');

  const ticketRes = await fetch(`${BASE_URL}/api/core/events/ticket`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
  });
  assert.equal(ticketRes.status, 201, `SSE ticket endpoint must return 201 (got ${ticketRes.status})`);
  const { ticket } = await ticketRes.json();
  assert.ok(ticket, 'One-time SSE ticket must be returned');

  const abortController = new AbortController();
  const sseRes = await fetch(`${BASE_URL}/api/core/events/stream?ticket=${encodeURIComponent(ticket)}`, {
    signal: abortController.signal,
  });
  assert.equal(sseRes.status, 200, 'Authenticated SSE stream with ticket must open');

  const replayTicketSse = await fetch(`${BASE_URL}/api/core/events/stream?ticket=${encodeURIComponent(ticket)}`);
  assert.equal(replayTicketSse.status, 401, 'Consumed SSE ticket must be rejected on reuse');

  const sse = createSseReader(sseRes);

  try {
    const handshake = await sse.nextEvent(5000);
    assert.equal(handshake?.event, 'endpoint_connected', 'SSE handshake expected');

    // 5. Publish through starter-emitter BFF (HMAC + Nonce -> Laravel Gatekeeper -> Redis Pub/Sub)
    const marker = `e2e-${randomUUID()}`;
    const emitRes = await fetch(`${BASE_URL}/api/modules/starter-emitter/emit`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sender: 'ci-e2e', message: marker }),
    });
    assert.equal(emitRes.status, 201, `starter-emitter BFF emit must return 201 (got ${emitRes.status}: ${emitRes.status !== 201 ? await emitRes.text() : ''})`);

    // 6. Verify SSE stream receives the exact event in real time
    let matched = false;
    for (let i = 0; i < 5; i++) {
      const ev = await sse.nextEvent(8000);
      if (ev?.event === 'MODULAR_OS_EVENT' && ev.data.includes('STARTER_MESSAGE_SENT') && ev.data.includes(marker)) {
        matched = true;
        break;
      }
    }
    assert.equal(matched, true, 'SSE stream must receive STARTER_MESSAGE_SENT with unique marker');

    // 7. Logout must revoke JWT immediately, kick open SSE stream, and block reuse
    const logoutRes = await fetch(`${BASE_URL}/api/core/extensions/cams/logout`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
    });
    assert.equal(logoutRes.status, 200, `CAMS logout must succeed (got ${logoutRes.status}: ${logoutRes.status !== 200 ? await logoutRes.text() : ''})`);

    let revoked = false;
    for (let i = 0; i < 5; i++) {
      const ev = await sse.nextEvent(5000);
      if (!ev) break;
      if (ev.event === 'session_revoked') {
        revoked = true;
        break;
      }
    }
    assert.equal(revoked, true, 'Open SSE stream must receive session_revoked immediately on logout');

    const postLogoutTicket = await fetch(`${BASE_URL}/api/core/events/ticket`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
    });
    assert.equal(postLogoutTicket.status, 401, 'Revoked JWT must be rejected on SSE ticket endpoint');

    const postLogoutSse = await fetch(`${BASE_URL}/api/core/events/stream`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(postLogoutSse.status, 401, 'Revoked JWT must be rejected on new SSE connect');

    const postLogoutAdmin = await fetch(`${BASE_URL}/api/core/admin/modules`, {
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
    });
    assert.equal(postLogoutAdmin.status, 401, 'Revoked JWT must be rejected on admin API');

    console.log('[e2e] PASS: Anti-Mesh BFF -> Gatekeeper -> Redis -> Single-Use Ticket SSE -> Live JWT Revocation verified.');
  } finally {
    await sse.cancel();
    abortController.abort();
  }
}

run().catch((err) => {
  console.error('[e2e] FAIL:', err);
  process.exit(1);
});
