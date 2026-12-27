import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { stageModules } from './build-modules.mjs';

test('stageModules copies static and pre-built frontend modules and skips invalid folders', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mos-stage-'));
  try {
    const modulesDir = path.join(tmp, 'modules');
    const outDir = path.join(tmp, 'dist', 'modules');

    // Static module
    const staticDir = path.join(modulesDir, 'alpha-static', 'public');
    fs.mkdirSync(staticDir, { recursive: true });
    fs.writeFileSync(path.join(staticDir, 'index.html'), '<h1>alpha</h1>', 'utf8');

    // Pre-built frontend module with custom module_id in manifest
    const feDir = path.join(modulesDir, 'beta-app', 'frontend');
    fs.mkdirSync(path.join(feDir, 'dist'), { recursive: true });
    fs.writeFileSync(path.join(modulesDir, 'beta-app', 'manifest.json'), JSON.stringify({ module_id: 'beta-custom' }), 'utf8');
    fs.writeFileSync(path.join(feDir, 'package.json'), JSON.stringify({ name: 'beta' }), 'utf8');
    fs.writeFileSync(path.join(feDir, 'dist', 'index.html'), '<h1>beta</h1>', 'utf8');

    // Invalid directory name must be ignored
    const invalidDir = path.join(modulesDir, 'Bad Module', 'public');
    fs.mkdirSync(invalidDir, { recursive: true });
    fs.writeFileSync(path.join(invalidDir, 'index.html'), '<h1>bad</h1>', 'utf8');

    const staged = stageModules({ modulesDir, outDir, runBuild: false });
    assert.deepEqual(staged.map((s) => s.moduleId), ['alpha-static', 'beta-custom']);
    assert.equal(fs.readFileSync(path.join(outDir, 'alpha-static', 'index.html'), 'utf8'), '<h1>alpha</h1>');
    assert.equal(fs.readFileSync(path.join(outDir, 'beta-custom', 'index.html'), 'utf8'), '<h1>beta</h1>');
    assert.equal(fs.existsSync(path.join(outDir, 'Bad Module')), false);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
