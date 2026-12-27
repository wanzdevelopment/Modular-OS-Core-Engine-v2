import assert from 'node:assert/strict';
import fs from 'node:fs';
import { chromium } from 'playwright-core';

const BASE_URL = (process.env.BASE_URL || 'http://localhost').replace(/\/+$/, '');
const ADMIN_EMAIL = process.env.CAMS_SUPERADMIN_EMAIL || 'admin@modular-os.internal';
const ADMIN_PASSWORD = process.env.CAMS_SUPERADMIN_PASSWORD || '';

if (!ADMIN_PASSWORD) {
  console.error('[browser-e2e] CAMS_SUPERADMIN_PASSWORD is required.');
  process.exit(1);
}

function findBrowserExecutable() {
  const candidates = [
    process.env.PLAYWRIGHT_EXECUTABLE_PATH,
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  ].filter(Boolean);

  return candidates.find((p) => fs.existsSync(p));
}

async function run() {
  const executablePath = findBrowserExecutable();
  console.log(`[browser-e2e] Targeting ${BASE_URL} (browser=${executablePath || 'default'})`);

  const browser = await chromium.launch({
    ...(executablePath ? { executablePath } : {}),
    headless: true,
    args: ['--no-sandbox', '--disable-dev-shm-usage'],
  });

  try {
    const context = await browser.newContext();
    const page = await context.newPage();
    const corsErrors = [];
    const pageErrors = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error' && /CORS|Access-Control-Allow-Origin/i.test(msg.text())) {
        corsErrors.push(msg.text());
      }
    });
    page.on('pageerror', (err) => pageErrors.push(String(err)));

    // 1. Guest at / without a default home module sees the standalone maintenance screen
    await page.goto(`${BASE_URL}/`, { waitUntil: 'networkidle' });
    assert.equal(new URL(page.url()).pathname, '/', 'Guest / must stay on /');
    assert.equal(await page.locator('.mos-sidebar').count(), 0, 'Guest / must not render admin sidebar');
    const homeText = await page.locator('body').innerText();
    assert.ok(homeText.includes('System Under Maintenance'), 'Guest / must show maintenance heading');
    assert.ok(homeText.includes('maintenance'), 'Guest / must show maintenance status badge');
    assert.equal(homeText.includes('Starter Emitter'), false, 'Guest / must not list modules');
    assert.equal(homeText.includes('Manage Registry'), false, 'Guest / must not show Manage Registry');
    assert.equal(homeText.includes('/modules/starter-emitter/index.html'), false, 'Guest / must not leak remote_entry_url');
    assert.equal(await page.locator('button:has-text("Sign In")').count(), 0, 'Guest / maintenance screen must not show Sign In button');

    // 2. Guest at /admin/hub and /admin/registry sees ONLY AdminAccessGate
    for (const adminPath of ['/admin/hub', '/admin/registry']) {
      await page.goto(`${BASE_URL}${adminPath}`, { waitUntil: 'networkidle' });
      assert.equal(await page.locator('.mos-sidebar').count(), 0, `Guest ${adminPath} must not render admin sidebar`);
      assert.ok(await page.locator('#admin-gate-email').isVisible(), `Guest ${adminPath} must show email login gate`);
      assert.ok(await page.locator('#admin-gate-password').isVisible(), `Guest ${adminPath} must show password login gate`);
      const text = await page.locator('body').innerText();
      assert.ok(text.includes('Administrator Sign In'), `Guest ${adminPath} must show Administrator Sign In`);
      assert.equal(text.includes('Portal Hub'), false, `Guest ${adminPath} must not leak Portal Hub`);
      assert.equal(text.includes('Manage Registry'), false, `Guest ${adminPath} must not leak Manage Registry`);
    }

    // 3. Guest at /m/starter-emitter renders full-bleed standalone without shell header/frame/metadata
    await page.goto(`${BASE_URL}/m/starter-emitter`, { waitUntil: 'networkidle' });
    assert.equal(await page.locator('.mos-sidebar').count(), 0, 'Guest /m/starter-emitter must not render admin sidebar');
    assert.equal(await page.locator('.mos-module-meta').count(), 0, 'Guest /m/starter-emitter must hide module metadata bar');
    assert.equal(await page.locator('header').count(), 0, 'Guest /m/starter-emitter must not render Host Shell header');
    const guestBox = await page.locator('iframe').first().boundingBox();
    assert.ok(guestBox && guestBox.x === 0 && guestBox.y === 0, `Guest module iframe must start at (0,0), got ${JSON.stringify(guestBox)}`);
    const iframeBody = page.frameLocator('iframe').locator('body');
    await iframeBody.waitFor({ state: 'visible', timeout: 10000 });
    const iframeText = await iframeBody.innerText();
    assert.ok(iframeText.includes('starter-emitter'), `Expected starter-emitter UI inside sandboxed iframe, got: ${iframeText.slice(0, 120)}`);

    // 4. Sign in as super_admin via /admin gate -> verify Control Plane, Hub, reload persistence, and logout
    await page.goto(`${BASE_URL}/admin`, { waitUntil: 'networkidle' });
    await page.fill('#admin-gate-email', ADMIN_EMAIL);
    await page.fill('#admin-gate-password', ADMIN_PASSWORD);
    await page.locator('form button[type="submit"]').click();

    await page.locator('.mos-sidebar').waitFor({ state: 'visible', timeout: 10000 });
    assert.ok((await page.locator('body').innerText()).includes('Control Plane'), 'Authenticated admin must see Control Plane');
    const activeTabText = (await page.locator('.mos-tab.is-active').innerText()).trim();
    assert.ok(activeTabText.startsWith('Modules'), `super_admin /admin must default to Modules tab, got: ${activeTabText}`);

    await page.locator('button[aria-label="Account settings"]').click();
    await page.locator('#profile-display-name').waitFor({ state: 'visible', timeout: 5000 });
    await page.locator('#profile-current-password').waitFor({ state: 'visible', timeout: 5000 });
    await page.locator('button[aria-label="Close"]').click();
    await page.locator('#profile-display-name').waitFor({ state: 'hidden', timeout: 5000 });

    await page.goto(`${BASE_URL}/admin/hub`, { waitUntil: 'networkidle' });
    assert.ok((await page.locator('body').innerText()).includes('Portal Hub'), 'Authenticated admin must see Portal Hub');

    await page.goto(`${BASE_URL}/m/starter-emitter`, { waitUntil: 'networkidle' });
    assert.equal(await page.locator('.mos-module-meta').count(), 0, 'Admin /m/starter-emitter must not render metadata bar');
    assert.equal(await page.locator('header').count(), 0, 'Admin /m/starter-emitter must not render Host Shell header');
    const adminBox = await page.locator('iframe').first().boundingBox();
    assert.ok(adminBox && adminBox.x === 0 && adminBox.y === 0, `Admin module iframe must start at (0,0), got ${JSON.stringify(adminBox)}`);
    assert.ok(await page.locator('.mos-dock-btn').isVisible(), 'Admin /m/starter-emitter must keep floating dock button');

    await page.goto(`${BASE_URL}/admin/hub`, { waitUntil: 'networkidle' });
    await page.reload({ waitUntil: 'networkidle' });
    await page.locator('.mos-sidebar').waitFor({ state: 'visible', timeout: 10000 });

    await page.locator('button[aria-label="Sign out"]').click();
    await page.locator('#admin-gate-email').waitFor({ state: 'visible', timeout: 10000 });
    assert.equal(await page.locator('.mos-sidebar').count(), 0, 'Admin sidebar must disappear immediately after sign out');

    assert.equal(corsErrors.length, 0, `Unexpected CORS console errors: ${corsErrors.join(' | ')}`);
    assert.equal(pageErrors.length, 0, `Unexpected uncaught page errors: ${pageErrors.join(' | ')}`);
    console.log('[browser-e2e] PASS: Public isolation, iframe render, /admin gate, cookie persistence, and logout verified.');
  } finally {
    await browser.close();
  }
}

run().catch((err) => {
  console.error('[browser-e2e] FAIL:', err);
  process.exit(1);
});
