import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const MODULE_ID_RE = /^[a-z0-9][a-z0-9\-_]*$/;
const VALID_TYPES = new Set(['iframe', 'web-component', 'federation']);

function toTitle(moduleId) {
  return moduleId
    .split(/[-_]+/)
    .filter(Boolean)
    .map((p) => p[0].toUpperCase() + p.slice(1))
    .join(' ');
}

function toEventPrefix(moduleId) {
  return moduleId.toUpperCase().replace(/[^A-Z0-9]+/g, '_');
}

export function scaffoldModule({
  moduleId,
  name,
  type = 'iframe',
  withBff = false,
  port = 4102,
  outDir,
}) {
  if (!moduleId || !MODULE_ID_RE.test(moduleId)) {
    throw new Error(`Invalid module ID "${moduleId}". Use lowercase letters, digits, hyphens, or underscores.`);
  }
  if (!VALID_TYPES.has(type)) {
    throw new Error(`Invalid type "${type}". Must be one of: iframe, web-component, federation.`);
  }
  const parsedPort = Number.parseInt(String(port), 10);
  if (!Number.isInteger(parsedPort) || parsedPort < 1024 || parsedPort > 65535) {
    throw new Error(`Invalid port "${port}". Must be between 1024 and 65535.`);
  }

  const displayName = (name || toTitle(moduleId)).trim();
  const targetDir = path.resolve(outDir || path.join(process.cwd(), 'modules', moduleId));
  if (fs.existsSync(targetDir)) {
    throw new Error(`Target directory already exists: ${targetDir}`);
  }

  const eventName = `${toEventPrefix(moduleId)}_PING`;
  const manifest = {
    module_id: moduleId,
    name: displayName,
    version: '1.0.0',
    frontend_type: type,
    remote_entry_url: `/modules/${moduleId}/index.html`,
    requires_auth: false,
    events: {
      emits: withBff ? [eventName] : [],
      subscribes: [eventName],
    },
    description: `Scaffolded ModularOS v2 module (${displayName}).`,
  };

  if (withBff) {
    manifest.backend_url = `http://${moduleId}-api:${parsedPort}`;
    manifest.health_url = `http://${moduleId}-api:${parsedPort}/health`;
    manifest.api_prefix = `/api/modules/${moduleId}`;
  }

  const publicDir = path.join(targetDir, 'public');
  fs.mkdirSync(publicDir, { recursive: true });
  fs.writeFileSync(path.join(targetDir, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n', 'utf8');

  const html = `<!doctype html>
<html lang="vi">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>${displayName}</title>
    <style>
      :root { color-scheme: dark; }
      body { margin: 0; padding: 20px; background: #111214; color: #eceef2; font-family: ui-sans-serif, system-ui, sans-serif; }
      .panel { max-width: 680px; border: 1px solid #2a2d34; background: #16181c; border-radius: 4px; padding: 18px; }
      h1 { margin: 0 0 6px; font-size: 16px; font-weight: 600; }
      .meta { margin: 0 0 16px; font-size: 12px; color: #9ca3af; font-family: ui-monospace, monospace; }
      button { background: #d97736; color: #111214; border: 0; border-radius: 3px; padding: 7px 12px; font-weight: 600; font-size: 12px; cursor: pointer; }
      #log { margin-top: 14px; display: flex; flex-direction: column; gap: 6px; font-family: ui-monospace, monospace; font-size: 12px; }
      .row { border: 1px solid #2a2d34; background: #111214; padding: 8px 10px; border-radius: 3px; color: #cbd5e1; }
    </style>
  </head>
  <body>
    <main class="panel">
      <h1>${displayName}</h1>
      <p class="meta">id=${moduleId} · type=${type}${withBff ? ` · bff=/api/modules/${moduleId}` : ' · static'}</p>
      ${withBff ? '<button id="pingBtn" type="button">Emit Ping Event</button>' : ''}
      <div id="log"></div>
    </main>
    <script src="./app.js" type="module"></script>
  </body>
</html>
`;
  fs.writeFileSync(path.join(publicDir, 'index.html'), html, 'utf8');

  const appJs = `const logEl = document.getElementById('log');
const MODULE_ID = ${JSON.stringify(moduleId)};

function appendLog(text) {
  const row = document.createElement('div');
  row.className = 'row';
  row.textContent = text;
  logEl.prepend(row);
}

window.addEventListener('message', (event) => {
  if (event.source !== window.parent) return;
  if (event.data?.type !== 'MODULAR_OS_EVENT') return;
  appendLog(\`[\${new Date().toLocaleTimeString()}] \${event.data.eventName}: \${JSON.stringify(event.data.payload ?? {})}\`);
});

appendLog('Ready. Listening for MODULAR_OS_EVENT frames from parent shell.');
${withBff ? `
const pingBtn = document.getElementById('pingBtn');
if (pingBtn) {
  pingBtn.addEventListener('click', async () => {
    try {
      const res = await fetch(\`/api/modules/\${MODULE_ID}/emit\`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: 'ping from module UI' }),
      });
      const data = await res.json();
      appendLog(\`POST /emit -> HTTP \${res.status}: \${data.message || 'ok'}\`);
    } catch (err) {
      appendLog(\`POST /emit failed: \${err.message}\`);
    }
  });
}
` : ''}`;
  fs.writeFileSync(path.join(publicDir, 'app.js'), appJs, 'utf8');

  const files = ['manifest.json', 'public/index.html', 'public/app.js'];

  if (withBff) {
    const serverDir = path.join(targetDir, 'server');
    fs.mkdirSync(serverDir, { recursive: true });

    fs.writeFileSync(
      path.join(serverDir, 'package.json'),
      JSON.stringify({
        name: `@modules/${moduleId}-server`,
        version: '1.0.0',
        private: true,
        type: 'module',
        scripts: { start: 'node server.mjs' },
      }, null, 2) + '\n',
      'utf8'
    );

    fs.writeFileSync(
      path.join(serverDir, 'Dockerfile'),
      `FROM node:22-alpine
WORKDIR /app
COPY packages/core-bridge-sdk/package.json ./node_modules/@modular-os/bridge/package.json
COPY packages/core-bridge-sdk/dist ./node_modules/@modular-os/bridge/dist
COPY modules/${moduleId}/server/package.json ./package.json
COPY modules/${moduleId}/server/server.mjs ./server.mjs
USER node
EXPOSE ${parsedPort}
CMD ["node", "server.mjs"]
`,
      'utf8'
    );

    fs.writeFileSync(
      path.join(serverDir, 'server.mjs'),
      `import http from 'node:http';
import { publishEvent } from '@modular-os/bridge/server';

const PORT = Number.parseInt(process.env.PORT || '${parsedPort}', 10);
const MODULE_ID = process.env.MODULE_ID || '${moduleId}';
const MODULE_SECRET = process.env.MODULE_SECRET || '';
const GATEWAY_URL = process.env.GATEWAY_URL || 'http://laravel-core:8000/api';
const EVENT_NAME = '${eventName}';

function sendJson(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(body));
}

const server = http.createServer(async (req, res) => {
  const urlObj = new URL(req.url || '/', 'http://localhost');
  if (req.method === 'GET' && urlObj.pathname === '/health') {
    sendJson(res, 200, { module: MODULE_ID, status: 'ok', configured: Boolean(MODULE_SECRET) });
    return;
  }

  if (req.method === 'POST' && urlObj.pathname === '/emit') {
    if (!MODULE_SECRET) {
      sendJson(res, 503, { success: false, message: 'MODULE_SECRET is not configured.' });
      return;
    }
    try {
      const result = await publishEvent({
        gatewayUrl: GATEWAY_URL,
        moduleId: MODULE_ID,
        moduleSecret: MODULE_SECRET,
        event: EVENT_NAME,
        payload: { module: MODULE_ID, sent_at: new Date().toISOString() },
        scope: 'public',
      });
      sendJson(res, 201, { success: true, message: 'Event published.', data: result });
    } catch (err) {
      console.error(\`[\${MODULE_ID}] Publish error:\`, err.message);
      sendJson(res, 502, { success: false, message: 'Failed to publish event.' });
    }
    return;
  }

  sendJson(res, 404, { success: false, message: 'Not found' });
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(\`[\${MODULE_ID}] BFF listening on :\${PORT}\`);
});
`,
      'utf8'
    );

    files.push('server/package.json', 'server/Dockerfile', 'server/server.mjs');
  }

  return { targetDir, manifest, files };
}

function parseCliArgs(argv) {
  const args = { moduleId: '', name: '', type: 'iframe', withBff: false, port: 4102, outDir: '' };
  const positional = [];
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (token === '--with-bff') args.withBff = true;
    else if (token === '--name' && argv[i + 1]) args.name = argv[++i];
    else if (token === '--type' && argv[i + 1]) args.type = argv[++i];
    else if (token === '--port' && argv[i + 1]) args.port = argv[++i];
    else if (token === '--out' && argv[i + 1]) args.outDir = argv[++i];
    else if (!token.startsWith('--')) positional.push(token);
  }
  args.moduleId = positional[0] || '';
  return args;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try {
    const options = parseCliArgs(process.argv.slice(2));
    const { targetDir, manifest, files } = scaffoldModule(options);
    console.log(`Scaffolded module [${manifest.module_id}] at ${targetDir}`);
    console.log(`Files: ${files.join(', ')}`);
    console.log('Next steps:');
    console.log(`  1. Mount ./modules/${manifest.module_id}/public:/usr/share/nginx/html/modules/${manifest.module_id}:ro in docker-compose.yml (no Nginx edit needed).`);
    if (options.withBff) {
      console.log(`  2. Add service ${manifest.module_id}-api (port ${options.port}) with MODULE_SECRET in docker-compose.yml.`);
    }
    console.log(`  ${options.withBff ? '3' : '2'}. Import modules/${manifest.module_id}/manifest.json in Control Plane -> Modules -> Import Manifest.`);
  } catch (err) {
    console.error(`[create:module] ${err.message}`);
    process.exit(1);
  }
}
