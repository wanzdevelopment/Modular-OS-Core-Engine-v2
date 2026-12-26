import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { scaffoldModule } from './create-module.mjs';

test('scaffoldModule creates static module and rejects invalid IDs or overwrite', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mos-scaffold-'));
  try {
    assert.throws(() => scaffoldModule({ moduleId: 'Bad ID!', outDir: path.join(tmp, 'bad') }), /Invalid module ID/);

    const dir = path.join(tmp, 'notes');
    const res = scaffoldModule({ moduleId: 'notes', name: 'Notes App', type: 'iframe', outDir: dir });
    assert.equal(res.manifest.module_id, 'notes');
    assert.equal(res.manifest.backend_url, undefined);
    assert.ok(fs.existsSync(path.join(dir, 'manifest.json')));
    assert.ok(fs.existsSync(path.join(dir, 'public/index.html')));
    assert.ok(fs.existsSync(path.join(dir, 'public/app.js')));

    assert.throws(() => scaffoldModule({ moduleId: 'notes', outDir: dir }), /already exists/);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('scaffoldModule --with-bff generates server files and backend/health URLs', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mos-scaffold-bff-'));
  try {
    const dir = path.join(tmp, 'billing');
    const res = scaffoldModule({ moduleId: 'billing', withBff: true, port: 4110, outDir: dir });
    assert.equal(res.manifest.backend_url, 'http://billing-api:4110');
    assert.equal(res.manifest.health_url, 'http://billing-api:4110/health');
    assert.deepEqual(res.manifest.events.emits, ['BILLING_PING']);
    assert.ok(fs.existsSync(path.join(dir, 'server/server.mjs')));
    assert.ok(fs.existsSync(path.join(dir, 'server/Dockerfile')));
    assert.ok(fs.readFileSync(path.join(dir, 'server/Dockerfile'), 'utf8').includes('USER node'));
    assert.ok(fs.existsSync(path.join(dir, 'server/package.json')));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
