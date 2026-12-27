import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, execSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

const MODULE_ID_RE = /^[a-z0-9][a-z0-9\-_]*$/;

/**
 * Build (optional) and stage every satellite module under modules/* into outDir/<moduleId>.
 */
export function stageModules({ modulesDir, outDir, runBuild = true }) {
  fs.rmSync(outDir, { recursive: true, force: true });
  fs.mkdirSync(outDir, { recursive: true });

  if (!fs.existsSync(modulesDir)) {
    return [];
  }

  const staged = [];
  const entries = fs.readdirSync(modulesDir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));

  for (const entry of entries) {
    if (!entry.isDirectory() || !MODULE_ID_RE.test(entry.name)) continue;

    const modDir = path.join(modulesDir, entry.name);
    let moduleId = entry.name;
    const manifestPath = path.join(modDir, 'manifest.json');
    if (fs.existsSync(manifestPath)) {
      const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
      if (typeof manifest?.module_id === 'string' && MODULE_ID_RE.test(manifest.module_id)) {
        moduleId = manifest.module_id;
      }
    }

    const frontendDir = path.join(modDir, 'frontend');
    const frontendPkg = path.join(frontendDir, 'package.json');
    const frontendDist = path.join(frontendDir, 'dist');
    const publicDir = path.join(modDir, 'public');
    const targetDir = path.join(outDir, moduleId);

    if (fs.existsSync(frontendPkg)) {
      if (runBuild) {
        if (process.platform === 'win32') {
          execSync('npm run build', { cwd: frontendDir, stdio: 'inherit' });
        } else {
          execFileSync('npm', ['run', 'build'], { cwd: frontendDir, stdio: 'inherit' });
        }
      }
      if (!fs.existsSync(frontendDist)) {
        throw new Error(`Expected built frontend dist directory at ${frontendDist}`);
      }
      fs.cpSync(frontendDist, targetDir, { recursive: true });
      staged.push({ moduleId, sourceDir: frontendDist, targetDir });
    } else if (fs.existsSync(publicDir)) {
      fs.cpSync(publicDir, targetDir, { recursive: true });
      staged.push({ moduleId, sourceDir: publicDir, targetDir });
    }
  }

  return staged;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const staged = stageModules({
    modulesDir: path.resolve('modules'),
    outDir: path.resolve('dist/modules'),
    runBuild: true,
  });
  console.log(`[build:modules] Staged ${staged.length} module(s): ${staged.map((m) => m.moduleId).join(', ') || 'none'}`);
}
