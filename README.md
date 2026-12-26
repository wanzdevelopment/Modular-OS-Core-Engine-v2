# Modular-OS Core Engine v2

A lean, plug-and-play **Microkernel & Micro-Frontend Website Engine** built around strict **Anti-Mesh** event communication and **Zero-Trust** security boundaries.

```text
Browser (:80)
  │
  ▼
Nginx Gateway (:80) — Zero hardcoded module rewrites + security headers
  ├── /                              → React 18 Host Shell (Bootstrap + Extension Slots + ErrorBoundary)
  ├── /modules/<id>/*                → Generic static bundles for satellite modules
  ├── /api/core/events/stream        → Node.js Realtime SSE Gateway (:8081, zero deps, 1 Redis sub fan-out)
  ├── /api/core/*                    → Laravel 11 Octane Microkernel (:8000, Registry, CAMS, Gatekeeper)
  └── /api/modules/starter-emitter/* → Optional module BFF (:4101, holds MODULE_SECRET server-side)
```

---

## Core Design Principles

1. **Truly Pluggable Modules & Extensions**
   - Satellite modules live under `modules/<id>/` with a `manifest.json` contract (`iframe`, `federation`, or `web-component`).
   - Core extensions (`cams`, `notification-center`) are discovered dynamically and enforced live via `ext.active` middleware + `GET /api/core/bootstrap` + `<ExtensionSlot />` — toggling an extension in Admin takes effect immediately on both backend and UI without restarting Octane.
2. **Anti-Mesh Event Bus (Separated SSE)**
   - Modules never call each other's APIs directly.
   - M2M events are published to `POST /api/core/event-bus/publish`, pushed through Redis Pub/Sub, and fanned out to authenticated clients by the dedicated zero-dependency `core/realtime-gateway` service (PHP/RoadRunner workers never block on SSE).
3. **Two-Layer Zero-Trust Security**
   - **Browser ↔ Core (User JWT):** Browsers never hold HMAC secrets. CAMS issues HS256 JWTs with `jti` revocation on `/logout`, login rate-limiting, and `super_admin` RBAC on all `/api/core/admin/*` routes.
   - **Module BFF ↔ Core (M2M HMAC):** `GatekeeperMiddleware` requires `X-Module-ID`, fresh `X-Timestamp`, unique `X-Nonce` (cached post-signature to block replays), and canonical `HMAC-SHA256(METHOD\nPATH\nTIMESTAMP\nNONCE\nBODY)`. Module secrets are stored encrypted (`encrypted` cast) and displayed only once when created or rotated.
   - **UI Isolation:** Strict `isSafeModuleUrl()` allowlist, sandboxed iframes without `allow-same-origin`, `event.source` / `event.origin` verification on `postMessage`, and no `innerHTML` sinks in starter modules.

---

## Quick Start

### Prerequisites
- Docker Desktop (with Compose v2)
- Node.js ≥ 22 & npm

### 1. Configure Environment
```bash
cp .env.example .env
```
Fill in strong values for `MYSQL_ROOT_PASSWORD`, `MYSQL_PASSWORD`, `REDIS_PASSWORD`, `APP_KEY` (`base64:...`), `JWT_SECRET` (minimum 32 chars), and `STARTER_EMITTER_SECRET`. Optionally set `CAMS_SUPERADMIN_ENABLED=true` and `CAMS_SUPERADMIN_PASSWORD` for the initial Super Admin account (disable after first login in production).

### 2. Build Frontend Workspaces & Start Stack
```bash
npm install
npm run build:all
docker compose up -d --build
```

### 3. Migrate & Seed Kernel Database
```bash
docker compose exec laravel-core php artisan migrate --force
docker compose exec laravel-core php artisan db:seed --force
```

Open:
- **Portal Hub:** `http://localhost/admin/hub`
- **Core Admin Registry:** `http://localhost/admin/registry`
- **Starter Emitter Demo:** `http://localhost/m/starter-emitter`
- **Starter Listener Demo:** `http://localhost/m/starter-listener`
- **Health Check:** `http://localhost/api/core/health`

---

## Monorepo Layout

```text
core/
├── kernel/              # Laravel 11 Octane microkernel (Registry, Gatekeeper, Event Bus)
├── extensions/          # Core extensions (cams, notification-center)
├── realtime-gateway/    # Zero-dependency Node.js Redis Pub/Sub → SSE gateway
└── frontend-shell/      # React 18 Host Shell, dynamic ExtensionSlot & modular Admin UI
packages/
└── core-bridge-sdk/     # @modular-os/bridge (browser client + ./server HMAC publisher)
modules/
├── starter-emitter/     # Demo emitter (React UI + zero-dep Node.js BFF holding secret)
└── starter-listener/    # Demo listener (zero-build sandboxed iframe using textContent)
docker/
├── laravel/Dockerfile   # Production PHP 8.4 + RoadRunner non-root image
└── nginx/nginx.conf     # Generic reverse proxy (no hardcoded module rewrites)
```

---

## Plugging In a New Module

1. Create `modules/<your-id>/` with a `manifest.json` declaring `module_id`, `frontend_type`, `remote_entry_url` (`/modules/<your-id>/index.html`), `requires_auth`, and `events`.
2. Mount its built static directory in `docker-compose.yml` under `/usr/share/nginx/html/modules/<your-id>:ro`.
3. Register the module in **Core Admin** (`/admin/registry`) and save the one-time `issued_secret` in your module backend's `MODULE_SECRET` env var (never in browser code).
4. From your module backend, publish events using `@modular-os/bridge/server`:
   ```js
   import { publishEvent } from '@modular-os/bridge/server';

   await publishEvent({
     gatewayUrl: process.env.GATEWAY_URL || 'http://laravel-core:8000/api',
     moduleId: 'my-module',
     moduleSecret: process.env.MODULE_SECRET,
     event: 'MY_EVENT',
     payload: { hello: 'world' },
   });
   ```

---

## Development & Verification

```bash
npm run lint       # ESLint across SDK, realtime-gateway, shell & modules
npm run build:all  # Compile @modular-os/bridge, Host Shell & starter-emitter frontend
npm test           # Run Node.js unit tests (bridge SDK, realtime-gateway, moduleUrl)
```

Backend PHPUnit suite (inside Docker):
```bash
docker compose run --rm --user root laravel-core sh -c "composer install --no-interaction && vendor/bin/phpunit --testdox"
```

## License

MIT
