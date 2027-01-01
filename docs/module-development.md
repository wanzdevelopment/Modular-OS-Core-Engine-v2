# Module Development Guide (Plug-and-Play)

Modules are independent business applications (Blog, Store, CRM, Analytics Dashboard, etc.) registered in ModularOS v2 and communicating strictly through the Event Bus.

## 1. Creating & Plugging In a Module

### Step 1: Scaffold with the CLI
```bash
# Static frontend-only module
npm run create:module -- my-notes

# Fullstack module (frontend + BFF holding HMAC secret)
npm run create:module -- my-billing --with-bff --port 4102

# Optional mount type and display name
npm run create:module -- my-widget --type web-component --name "My Widget"
```

Supported `--type` values:
- `iframe` *(default)* — maximally isolated inside `<iframe sandbox="allow-scripts allow-forms allow-popups" referrerpolicy="no-referrer">`.
- `web-component` — loads `<script>` and mounts custom element `<modular-${module_id} data-module-id="${module_id}">`.
- `federation` — dynamic ESM `import(remote_entry_url)` rendering default export React component with props `{ bridge: CoreBridge, auth: CoreAuth }`.

### Step 2: Stage Frontend Bundles (Zero-Config)
```bash
npm run build:modules
```
[build-modules.mjs](../scripts/build-modules.mjs) automatically scans valid subdirectories (`/^[a-z0-9][a-z0-9\-_]*$/`) under `modules/`:
- If `modules/<dir>/frontend/package.json` exists: runs `npm run build` inside `frontend/` and copies `frontend/dist` → `dist/modules/<module_id>`.
- Otherwise, if `modules/<dir>/public` exists: copies `public/` → `dist/modules/<module_id>`.
- `docker-compose.yml` mounts `./dist/modules:/usr/share/nginx/html/modules:ro`, so **no Nginx or `docker-compose.yml` edits are required** for static bundles.

### Step 3: Add the BFF Service *(only with `--with-bff`)*
Add `<module_id>-api` to `docker-compose.yml` (or an override file):

```yaml
my-billing-api:
  build:
    context: .
    dockerfile: modules/my-billing/server/Dockerfile
  container_name: modular-my-billing-api
  restart: unless-stopped
  environment:
    PORT: 4102
    MODULE_ID: my-billing
    MODULE_SECRET: ${MY_BILLING_SECRET:?Set MY_BILLING_SECRET in .env}
    GATEWAY_URL: http://core-kernel:8000/api
  depends_on:
    - core-kernel
  networks:
    - modular-net
```

> Tip: End the service hostname with `-api` to match the default SSRF allowlist `ALLOWED_BACKEND_HOSTS=*-api`. No changes to `nginx.conf` are needed.

### Step 4: Register via `Import Manifest`
1. Open `/admin/registry?tab=modules` → **Import Manifest**.
2. Paste or upload `modules/<id>/manifest.json`.
3. Save the one-time **`issued_secret`** (shown only on initial creation) into your BFF's `.env`. Re-importing the same `module_id` updates metadata without rotating or exposing the existing secret.
4. Click **Set Home** to delegate `/` to this module, or configure links under **Control Plane → Site**.

## 2. `manifest.json` Schema

Real example from [modules/starter-emitter/manifest.json](../modules/starter-emitter/manifest.json):

```json
{
  "module_id": "starter-emitter",
  "name": "Starter Emitter (BFF + HMAC)",
  "version": "2.0.0",
  "frontend_type": "iframe",
  "remote_entry_url": "/modules/starter-emitter/index.html",
  "backend_url": "http://starter-emitter-api:4101",
  "health_url": "http://starter-emitter-api:4101/health",
  "api_prefix": "/api/modules/starter-emitter",
  "requires_auth": false,
  "events": {
    "emits": ["STARTER_MESSAGE_SENT"],
    "subscribes": []
  },
  "description": "Demo emitter module"
}
```

| Field | Required | Notes |
| :--- | :---: | :--- |
| `module_id` | Yes | Unique, matches `/^[a-z0-9][a-z0-9\-_]*$/` |
| `name` | Yes | Human-readable display name |
| `frontend_type` | No | `iframe` (default), `web-component`, `federation` |
| `remote_entry_url` | Yes | Local path (`/modules/...`) or origin listed in `ALLOWED_MODULE_ORIGINS` (blocks `javascript:` and traversal) |
| `backend_url` | No | Internal HTTP/HTTPS URL for dynamic proxy `/api/modules/<id>/*`. Checked by SSRF guard (`ALLOWED_BACKEND_HOSTS`, blocks `localhost`, `mysql`, `mariadb`, `postgres`, `redis-broker`, `core-kernel`, `realtime-gateway`, `module-proxy`, `nginx-proxy`, `caddy`, and private/metadata IPs) |
| `health_url` | No | Endpoint probed by Control Plane (`GET /api/core/admin/modules/health`) to measure availability and latency; must return `2xx` |
| `requires_auth` | No | `true` = hidden from guests in `/api/bootstrap`, gated on static bundle (`auth_request`), gated on BFF proxy (`proxy.mjs`), and enforces JWT in Gatekeeper |
| `events.emits` | No | Mapped to `allowed_events` whitelist. Omitted = unrestricted non-reserved; `[]` = deny all publishes |

## 3. Publishing Events from a BFF (`@modular-os/bridge/server`)

Never place `MODULE_SECRET` in frontend code. Publish from your backend using `publishEvent()`:

```js
import { publishEvent } from '@modular-os/bridge/server';

const result = await publishEvent({
  gatewayUrl: process.env.GATEWAY_URL || 'http://core-kernel:8000/api',
  moduleId: process.env.MODULE_ID,
  moduleSecret: process.env.MODULE_SECRET,
  event: 'MY_BILLING_INVOICE_PAID',
  payload: { invoice_id: 1024, amount: 500000 },
  scope: 'public', // 'public' | 'user' | 'admin'
  // targetUserId: 42, // only when scope = 'user'
  // bearerToken: userJwt, // required when module has requires_auth = true
});
```

If you need raw HMAC headers for custom calls, use `signGatewayRequest()` from `@modular-os/bridge/server`:

```js
import { signGatewayRequest } from '@modular-os/bridge/server';

const { timestamp, nonce, signature } = signGatewayRequest({
  method: 'POST',
  path: '/api/event-bus/publish',
  body: rawJsonBody,
  secret: process.env.MODULE_SECRET,
});
```

### Event ACL & Reserved Namespaces
- Reserved prefixes are strictly **forbidden** for modules (kernel/extension use only): `MODULE_`, `EXTENSION_`, `USER_`, `CORE_`, `SYSTEM_`.
- `allowed_events`: supports exact match (`DEMO_PING`), trailing wildcard (`DEMO_*`), or `*`.
- `allowed_scopes`: defaults to `['public']`. Update `allowed_scopes` via `PUT /api/core/admin/modules/{id}` to allow `user` or `admin`.

### Backend-to-Backend Webhooks (`webhook_url` + `subscribed_events`)
Modules that need to react to events server-side can declare `webhook_url` (SSRF-guarded by `ALLOWED_BACKEND_HOSTS`) and `events.subscribes` (e.g. `["ORDER_*"]`) in `manifest.json`. The Kernel signs every delivery with the module's secret (`X-Module-ID: core-kernel`, `X-Timestamp`, `X-Nonce`, `X-HMAC-Signature`, `X-Event-ID`, `X-Event-Name`). Verify inbound webhooks using `verifyKernelWebhook()` from `@modular-os/bridge/server`:

```js
import { verifyKernelWebhook } from '@modular-os/bridge/server';

const ok = verifyKernelWebhook({
  path: '/hooks/events',
  timestamp: req.headers['x-timestamp'],
  nonce: req.headers['x-nonce'],
  signature: req.headers['x-hmac-signature'],
  body: rawBody,
  secret: process.env.MODULE_SECRET,
});
```

## 4. Subscribing to Events in Frontend Code

### Inside `web-component` or `federation`
Use `CoreBridge.on()` directly:

```js
import { CoreBridge } from '@modular-os/bridge';

const unsubscribe = CoreBridge.on('STARTER_MESSAGE_SENT', (payload) => {
  console.log('Received event:', payload);
});

// On unmount
unsubscribe();
```

### Inside a sandboxed `iframe`
The Host Shell forwards only `scope === 'public'` events to iframes via `postMessage`:

```js
window.addEventListener('message', (event) => {
  if (event.source !== window.parent) return;
  if (event.data?.type !== 'MODULAR_OS_EVENT') return;
  const { id, eventName, payload } = event.data;
  console.log('Received public event:', id, eventName, payload);
});
```

> Security: Always render event payload fields with `textContent` or proper escaping — never inject untrusted data with `innerHTML`.

## 5. Related Documentation

- [CAMS Integration Guide](cams-integration.md)
- [System Architecture](architecture.md)
- [Security & API Reference](security-and-api.md)
