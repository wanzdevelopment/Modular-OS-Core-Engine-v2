import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { loadConfig } from '../src/config.js';
import { createDb } from '../src/db/knex.js';
import { migrateFresh } from '../src/db/migrate.js';
import { runSeed } from '../src/db/seed.js';
import { buildApp } from '../src/app.js';
import { createRedisClient } from '../src/services/redis.js';
import {
  deriveInternalRoutesToken,
  hmacSha256Hex,
  hashPassword,
  verifyPassword,
  decryptSecret,
} from '../src/services/crypto.js';
import { JwtService } from '../src/services/jwt.js';
import { STREAM_KEY } from '../src/services/eventBus.js';
import type { ModuleRow, UserRow } from '../src/types.js';

const config = loadConfig();
if (!config.jwt.secret || config.jwt.secret.length < 32) {
  config.jwt.secret = 'test_modular_os_node_kernel_jwt_secret_key_2026_32bytes';
}
if (!config.appKey) {
  config.appKey = 'base64:ModularOSTestKeyGeneration2026Secure12345=';
}
config.cams.superadminEnabled = true;
config.cams.superadminEmail = 'admin@modular-os.internal';
config.cams.superadminPassword = 'KernelTestAdminPassword123!';
config.starterEmitterSecret = 'mos_test_starter_emitter_secret_1234567890';
config.appUrl = 'https://seo.modular-os.test';
config.security.allowedModuleOrigins = ['https://trusted.modular-os.test'];

const db = createDb(config);
const redis = createRedisClient(config);
const app = await buildApp({ db, redis, config, enableRateLimit: false });
const jwt = new JwtService(db, redis, config);

function getCookie(res: { headers: Record<string, unknown> }, name: string): string {
  const raw = res.headers['set-cookie'];
  const list = Array.isArray(raw) ? raw : typeof raw === 'string' ? [raw] : [];
  for (const item of list) {
    const pair = String(item).split(';', 1)[0];
    const eq = pair.indexOf('=');
    if (eq !== -1 && pair.slice(0, eq).trim() === name) return pair.slice(eq + 1).trim();
  }
  return '';
}

test.before(async () => {
  await migrateFresh(db);
  await runSeed(db, redis, config);
});

test.after(async () => {
  await app.close();
  redis.disconnect();
  await db.destroy();
});

test('crypto verifies legacy PHP bcrypt $2y$ hashes seamlessly', async () => {
  const h = await hashPassword('LegacyPass123!', 4);
  const phpStyle = '$2y$' + h.slice(4);
  assert.equal(await verifyPassword('LegacyPass123!', phpStyle), true);
  assert.equal(await verifyPassword('WrongPass123!', phpStyle), false);
});

test('public health and bootstrap hide private data from guests', async () => {
  const guestHealth = await app.inject({ method: 'GET', url: '/api/health' });
  assert.equal(guestHealth.statusCode, 200);
  const gh = guestHealth.json();
  assert.equal(gh.status, 'ok');
  assert.equal('checks' in gh, false);

  const login = await app.inject({
    method: 'POST',
    url: '/api/extensions/cams/login',
    payload: { email: config.cams.superadminEmail, password: config.cams.superadminPassword },
  });
  assert.equal(login.statusCode, 200);
  const token = login.json().token as string;

  const adminHealth = await app.inject({
    method: 'GET',
    url: '/api/health',
    headers: { authorization: `Bearer ${token}` },
  });
  assert.equal(adminHealth.statusCode, 200);
  const ah = adminHealth.json();
  assert.equal(ah.checks.database, 'connected');
  assert.equal(ah.checks.redis, 'connected');
  assert.equal(ah.checks.database_driver, config.db.connection);
  assert.ok(String(ah.checks.node_version).startsWith('v'));

  const guestBoot = await app.inject({ method: 'GET', url: '/api/bootstrap' });
  assert.equal(guestBoot.statusCode, 200);
  const gb = guestBoot.json();
  assert.ok(gb.modules.some((m: { module_id: string }) => m.module_id === 'starter-emitter'));
  assert.equal(gb.extensions.some((e: { identifier: string }) => e.identifier === 'notification-center'), false);
});

test('CAMS cookie auth, CSRF, refresh rotation, reuse detection, refresh-only logout, password change, and user-scoped profile event', async () => {
  const login = await app.inject({
    method: 'POST',
    url: '/api/extensions/cams/login',
    payload: { email: config.cams.superadminEmail, password: config.cams.superadminPassword },
  });
  assert.equal(login.statusCode, 200);
  const access1 = getCookie(login, 'mos_access_token');
  const refresh1 = getCookie(login, 'mos_refresh_token');
  assert.ok(access1 && refresh1);

  const me = await app.inject({
    method: 'GET',
    url: '/api/extensions/cams/me',
    headers: { cookie: `mos_access_token=${access1}` },
  });
  assert.equal(me.statusCode, 200);

  // CSRF check fails on cookie mutation without header/origin
  const noCsrf = await app.inject({
    method: 'POST',
    url: '/api/extensions/cams/refresh',
    headers: { cookie: `mos_refresh_token=${refresh1}` },
  });
  assert.equal(noCsrf.statusCode, 403);

  // Rotate refresh token
  const rot = await app.inject({
    method: 'POST',
    url: '/api/extensions/cams/refresh',
    headers: { cookie: `mos_refresh_token=${refresh1}`, 'x-requested-with': 'XMLHttpRequest' },
  });
  assert.equal(rot.statusCode, 200);
  const refresh2 = getCookie(rot, 'mos_refresh_token');
  assert.ok(refresh2 && refresh2 !== refresh1);

  // Replay old token -> 401 and family revoked
  const replay = await app.inject({
    method: 'POST',
    url: '/api/extensions/cams/refresh',
    headers: { cookie: `mos_refresh_token=${refresh1}`, 'x-requested-with': 'XMLHttpRequest' },
  });
  assert.equal(replay.statusCode, 401);
  const afterReplay = await app.inject({
    method: 'POST',
    url: '/api/extensions/cams/refresh',
    headers: { cookie: `mos_refresh_token=${refresh2}`, 'x-requested-with': 'XMLHttpRequest' },
  });
  assert.equal(afterReplay.statusCode, 401);

  // Refresh-only logout revokes family and enforces CSRF
  const l2 = await app.inject({
    method: 'POST',
    url: '/api/extensions/cams/login',
    payload: { email: config.cams.superadminEmail, password: config.cams.superadminPassword },
  });
  const rOnly = getCookie(l2, 'mos_refresh_token');
  const badLogout = await app.inject({
    method: 'POST',
    url: '/api/extensions/cams/logout',
    headers: { cookie: `mos_refresh_token=${rOnly}` },
  });
  assert.equal(badLogout.statusCode, 403);

  const okLogout = await app.inject({
    method: 'POST',
    url: '/api/extensions/cams/logout',
    headers: { cookie: `mos_refresh_token=${rOnly}`, 'x-requested-with': 'XMLHttpRequest' },
  });
  assert.equal(okLogout.statusCode, 200);
  const postLogout = await app.inject({
    method: 'POST',
    url: '/api/extensions/cams/refresh',
    headers: { cookie: `mos_refresh_token=${rOnly}`, 'x-requested-with': 'XMLHttpRequest' },
  });
  assert.equal(postLogout.statusCode, 401);

  // Profile update publishes USER_PROFILE_UPDATED with scope: 'user'
  const l3 = await app.inject({
    method: 'POST',
    url: '/api/extensions/cams/login',
    payload: { email: config.cams.superadminEmail, password: config.cams.superadminPassword },
  });
  const adminTok = l3.json().token as string;
  const adminId = l3.json().user.id as number;
  const prof = await app.inject({
    method: 'POST',
    url: '/api/extensions/cams/profile/update',
    headers: { authorization: `Bearer ${adminTok}` },
    payload: { displayName: 'System Administrator' },
  });
  assert.equal(prof.statusCode, 200);
  const logs = await app.inject({
    method: 'GET',
    url: '/api/admin/event-bus/logs',
    headers: { authorization: `Bearer ${adminTok}` },
  });
  const ev = logs.json().logs.find((x: { event: string }) => x.event === 'USER_PROFILE_UPDATED');
  assert.ok(ev);
  assert.equal(ev.scope, 'user');
  assert.equal(ev.target_user_id, adminId);

  // Change password revokes old token and reissues valid cookie
  const ch = await app.inject({
    method: 'POST',
    url: '/api/extensions/cams/password',
    headers: { authorization: `Bearer ${adminTok}` },
    payload: {
      current_password: config.cams.superadminPassword,
      new_password: 'NewAdminPassword456!',
      new_password_confirmation: 'NewAdminPassword456!',
    },
  });
  assert.equal(ch.statusCode, 200);
  const newCookie = getCookie(ch, 'mos_access_token');
  assert.ok(newCookie);
  assert.equal(
    (await app.inject({ method: 'GET', url: '/api/extensions/cams/me', headers: { authorization: `Bearer ${adminTok}` } })).statusCode,
    401
  );
  assert.equal(
    (await app.inject({ method: 'GET', url: '/api/extensions/cams/me', headers: { cookie: `mos_access_token=${newCookie}` } })).statusCode,
    200
  );

  // Restore original password
  await app.inject({
    method: 'POST',
    url: '/api/extensions/cams/password',
    headers: { cookie: `mos_access_token=${newCookie}`, 'x-requested-with': 'XMLHttpRequest' },
    payload: {
      current_password: 'NewAdminPassword456!',
      new_password: config.cams.superadminPassword,
      new_password_confirmation: config.cams.superadminPassword,
    },
  });
});

test('Gatekeeper HMAC, nonce replay, reserved namespaces, ACLs, Redis Stream, and scoped module tokens', async () => {
  const secret = config.starterEmitterSecret;
  const path = '/api/event-bus/publish';
  const bodyObj = { event: 'STARTER_MESSAGE_SENT', payload: { msg: 'kernel-ts' }, scope: 'public' };
  const body = JSON.stringify(bodyObj);
  const ts = String(Date.now());
  const nonce = randomUUID();
  const sig = hmacSha256Hex(`POST\n${path}\n${ts}\n${nonce}\n${body}`, secret);

  const missing = await app.inject({ method: 'POST', url: path, payload: bodyObj });
  assert.equal(missing.statusCode, 403);

  const badSig = await app.inject({
    method: 'POST',
    url: path,
    headers: {
      'content-type': 'application/json',
      'x-module-id': 'starter-emitter',
      'x-timestamp': ts,
      'x-nonce': nonce,
      'x-hmac-signature': 'deadbeef',
    },
    payload: body,
  });
  assert.equal(badSig.statusCode, 403);

  const ok = await app.inject({
    method: 'POST',
    url: path,
    headers: {
      'content-type': 'application/json',
      'x-module-id': 'starter-emitter',
      'x-timestamp': ts,
      'x-nonce': nonce,
      'x-hmac-signature': sig,
    },
    payload: body,
  });
  assert.equal(ok.statusCode, 201);
  const streamId = ok.json().event.stream_id as string;
  assert.match(streamId, /^\d+-\d+$/);
  const streamRows = await redis.xrange(STREAM_KEY, streamId, streamId);
  assert.equal(streamRows.length, 1);

  // Replaying same nonce -> 403
  const replay = await app.inject({
    method: 'POST',
    url: path,
    headers: {
      'content-type': 'application/json',
      'x-module-id': 'starter-emitter',
      'x-timestamp': ts,
      'x-nonce': nonce,
      'x-hmac-signature': sig,
    },
    payload: body,
  });
  assert.equal(replay.statusCode, 403);
  assert.equal(replay.json().error_code, 'REPLAY_NONCE_DETECTED');

  // Event ACL violation
  const n2 = randomUUID();
  const forbiddenBody = JSON.stringify({ event: 'OTHER_EVENT', payload: {}, scope: 'public' });
  const s2 = hmacSha256Hex(`POST\n${path}\n${ts}\n${n2}\n${forbiddenBody}`, secret);
  const aclRes = await app.inject({
    method: 'POST',
    url: path,
    headers: {
      'content-type': 'application/json',
      'x-module-id': 'starter-emitter',
      'x-timestamp': ts,
      'x-nonce': n2,
      'x-hmac-signature': s2,
    },
    payload: forbiddenBody,
  });
  assert.equal(aclRes.statusCode, 403);
  assert.equal(aclRes.json().error_code, 'EVENT_NOT_ALLOWED');

  // Scoped module token rejected on core/admin/ticket
  const adminUser = (await db<UserRow>('users').where('email', config.cams.superadminEmail).first())!;
  const scoped = await jwt.issueModuleToken(adminUser, 'starter-emitter', 300);
  assert.equal((await app.inject({ method: 'GET', url: '/api/extensions/cams/me', headers: { authorization: `Bearer ${scoped.token}` } })).statusCode, 401);
  assert.equal((await app.inject({ method: 'GET', url: '/api/admin/modules', headers: { authorization: `Bearer ${scoped.token}` } })).statusCode, 401);
  assert.equal((await app.inject({ method: 'POST', url: '/api/events/ticket', headers: { authorization: `Bearer ${scoped.token}` } })).statusCode, 401);
});

test('Admin modules, SSRF guard, inactive-home guard, extensions protection, RBAC 2-tier, notifications IDOR, uppercase email dup, and SEO shell', async () => {
  const adminUser = (await db<UserRow>('users').where('email', config.cams.superadminEmail).first())!;
  const adminTok = (await jwt.issue(adminUser)).token;
  const auth = { authorization: `Bearer ${adminTok}` };

  // Store module validates SSRF and rejects inactive default home
  const ssrf = await app.inject({
    method: 'POST',
    url: '/api/admin/modules',
    headers: auth,
    payload: {
      module_id: 'evil-mod',
      name: 'Evil',
      remote_entry_url: '/modules/evil-mod/index.html',
      backend_url: 'http://169.254.169.254/latest/meta-data',
    },
  });
  assert.equal(ssrf.statusCode, 422);

  const inactiveHome = await app.inject({
    method: 'POST',
    url: '/api/admin/modules',
    headers: auth,
    payload: {
      module_id: 'bad-home',
      name: 'Bad Home',
      remote_entry_url: '/modules/bad-home/index.html',
      is_active: false,
      is_default_home: true,
    },
  });
  assert.equal(inactiveHome.statusCode, 422);

  // Create public module & confirm secret encrypted + hidden
  const createMod = await app.inject({
    method: 'POST',
    url: '/api/admin/modules',
    headers: auth,
    payload: {
      module_id: 'qa-mod',
      name: 'QA Docs',
      remote_entry_url: '/modules/qa-mod/index.html',
      is_active: true,
      is_default_home: true,
    },
  });
  assert.equal(createMod.statusCode, 201);
  const modJson = createMod.json();
  assert.ok(modJson.issued_secret);
  assert.equal('secret_key_encrypted' in modJson.module, false);
  const dbMod = (await db<ModuleRow>('modules_registry').where('module_id', 'qa-mod').first())!;
  assert.equal(decryptSecret(dbMod.secret_key_encrypted, config.appKey), modJson.issued_secret);

  // SEO shell reflects public default home + sitemap + robots
  const rootHtml = await app.inject({ method: 'GET', url: '/' });
  assert.equal(rootHtml.statusCode, 200);
  assert.ok(rootHtml.body.includes('index, follow'));
  assert.ok(rootHtml.body.includes('rel="canonical"'));
  const sitemap = await app.inject({ method: 'GET', url: '/sitemap.xml' });
  assert.ok(sitemap.body.includes('/m/qa-mod'));
  const robots = await app.inject({ method: 'GET', url: '/robots.txt' });
  assert.ok(robots.body.includes('Disallow: /admin'));

  // Disabling home via PUT clears is_default_home
  const updMod = await app.inject({
    method: 'PUT',
    url: `/api/admin/modules/${modJson.module.id}`,
    headers: auth,
    payload: { is_active: false },
  });
  assert.equal(updMod.statusCode, 200);
  assert.equal(updMod.json().module.is_default_home, false);
  assert.ok((await app.inject({ method: 'GET', url: '/' })).body.includes('noindex, nofollow'));

  // Protected extension cams cannot be disabled
  const exts = await app.inject({ method: 'GET', url: '/api/admin/extensions', headers: auth });
  const cams = exts.json().extensions.find((e: { identifier: string }) => e.identifier === 'cams');
  const disCams = await app.inject({ method: 'PUT', url: `/api/admin/extensions/${cams.id}/toggle`, headers: auth });
  assert.equal(disCams.statusCode, 422);
  assert.equal(disCams.json().error_code, 'PROTECTED_EXTENSION');

  // Uppercase duplicate email returns 422 (even on PostgreSQL)
  const dupEmail = await app.inject({
    method: 'POST',
    url: '/api/admin/users',
    headers: auth,
    payload: {
      email: config.cams.superadminEmail.toUpperCase(),
      password: 'ValidPassword123!',
      display_name: 'Dup Admin',
      global_role: 'user',
    },
  });
  assert.equal(dupEmail.statusCode, 422);

  // Create operator (admin) & verify read-only observability vs 403 mutations
  const opCreate = await app.inject({
    method: 'POST',
    url: '/api/admin/users',
    headers: auth,
    payload: {
      email: 'operator@modular-os.internal',
      password: 'OperatorPassword123!',
      display_name: 'Operator',
      global_role: 'admin',
    },
  });
  assert.equal(opCreate.statusCode, 201);
  const opUser = (await db<UserRow>('users').where('email', 'operator@modular-os.internal').first())!;
  const opTok = (await jwt.issue(opUser)).token;
  const opAuth = { authorization: `Bearer ${opTok}` };
  assert.equal((await app.inject({ method: 'GET', url: '/api/admin/modules/health', headers: opAuth })).statusCode, 200);
  assert.equal((await app.inject({ method: 'GET', url: '/api/admin/audit-logs', headers: opAuth })).statusCode, 200);
  assert.equal((await app.inject({ method: 'GET', url: '/api/admin/modules', headers: opAuth })).statusCode, 403);

  // Notification IDOR guard
  const sendNotif = await app.inject({
    method: 'POST',
    url: '/api/extensions/notifications/send',
    headers: auth,
    payload: { title: 'Private', message: 'Secret', target_user_id: adminUser.id },
  });
  assert.equal(sendNotif.statusCode, 201);
  const notifId = sendNotif.json().notification.id;
  assert.equal(
    (await app.inject({ method: 'POST', url: `/api/extensions/notifications/${notifId}/read`, headers: opAuth })).statusCode,
    404
  );
  assert.equal(
    (await app.inject({ method: 'POST', url: `/api/extensions/notifications/${notifId}/read`, headers: auth })).statusCode,
    200
  );

  // Clean up test module & operator
  await app.inject({ method: 'DELETE', url: `/api/admin/modules/${modJson.module.id}`, headers: auth });
  await app.inject({ method: 'DELETE', url: `/api/admin/users/${opUser.id}`, headers: auth });
});

test('internal /internal/routes requires valid token and repopulates deleted Redis keys', async () => {
  const deniedMissing = await app.inject({ method: 'GET', url: '/internal/routes' });
  assert.equal(deniedMissing.statusCode, 403);

  const deniedWrong = await app.inject({
    method: 'GET',
    url: '/internal/routes',
    headers: { 'x-internal-token': 'deadbeef' },
  });
  assert.equal(deniedWrong.statusCode, 403);

  await redis.del('module:backend:starter-emitter', 'module:access:starter-emitter');
  assert.equal(await redis.get('module:backend:starter-emitter'), null);

  const ok = await app.inject({
    method: 'GET',
    url: '/internal/routes',
    headers: { 'x-internal-token': deriveInternalRoutesToken(config.jwt.secret) },
  });
  assert.equal(ok.statusCode, 200);
  const body = ok.json();
  assert.equal(body.success, true);
  assert.equal(body.backend['starter-emitter'].url, 'http://starter-emitter-api:4101');
  assert.equal(body.access['starter-emitter'].active, true);

  const restored = await redis.get('module:backend:starter-emitter');
  assert.ok(restored && restored.includes('starter-emitter-api:4101'));
});
