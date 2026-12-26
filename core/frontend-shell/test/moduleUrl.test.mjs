import test from 'node:test';
import assert from 'node:assert/strict';
import { isSafeModuleUrl } from '../src/core/moduleUrl.js';

const ORIGIN = 'http://localhost';
const ALLOW = ['https://modules.example.com'];

test('isSafeModuleUrl accepts valid local and allowlisted module URLs', () => {
  assert.equal(isSafeModuleUrl('/modules/starter-emitter/index.html', ORIGIN, ALLOW), true);
  assert.equal(isSafeModuleUrl('/modules/starter-listener/index.html', ORIGIN, ALLOW), true);
  assert.equal(isSafeModuleUrl('http://localhost/modules/foo/remoteEntry.js', ORIGIN, ALLOW), true);
  assert.equal(isSafeModuleUrl('https://modules.example.com/app/entry.js', ORIGIN, ALLOW), true);
});

test('isSafeModuleUrl rejects XSS schemes, traversal, and untrusted origins', () => {
  assert.equal(isSafeModuleUrl('javascript:alert(1)', ORIGIN, ALLOW), false);
  assert.equal(isSafeModuleUrl('data:text/html,<script>alert(1)</script>', ORIGIN, ALLOW), false);
  assert.equal(isSafeModuleUrl('/modules/../etc/passwd', ORIGIN, ALLOW), false);
  assert.equal(isSafeModuleUrl('//evil.example.com/bundle.js', ORIGIN, ALLOW), false);
  assert.equal(isSafeModuleUrl('/admin/registry', ORIGIN, ALLOW), false);
  assert.equal(isSafeModuleUrl('https://evil.example.com/index.html', ORIGIN, ALLOW), false);
  assert.equal(isSafeModuleUrl('', ORIGIN, ALLOW), false);
});
