# Modular-OS Core Engine v2

A lean, plug-and-play **Microkernel & Micro-Frontend Website Engine** built around strict **Anti-Mesh** event communication, **Zero-Trust** security boundaries, and an **Industrial Minimalism** Control Plane UI.

```text
Browser (:80)
  │
  ▼
Nginx Gateway (:80) — gzip, CSP, edge rate limits, zero hardcoded module routes
  ├── /                       → React 18 Host Shell (Bootstrap, Public Nav, Maintenance Gate, Extension Slots)
  ├── /modules/<id>/*         → Generic static bundles for satellite modules
  ├── /api/core/events/stream → Node.js Realtime Gateway (:8081, zero deps, single-use SSE tickets, live revocation)
  ├── /api/modules/<id>/*     → Dynamic BFF Proxy (resolved from Redis module:backend:<id> via realtime-gateway)
  └── /api/core/*             → Laravel 12 Octane Microkernel (:8000, RoadRunner, phpredis, Registry, CAMS, Gatekeeper)
```

---

## Wiki & Technical Documentation

Full index at [**docs/README.md**](docs/README.md):
- [System Architecture](docs/architecture.md) — topology, Anti-Mesh, `/bootstrap` flow, Public/Admin/Maintenance routing, Redis schema
- [Module Development](docs/module-development.md) — CLI scaffold, zero-config staging, `manifest.json`, BFF & HMAC, Event ACLs
- [Extension Development](docs/extension-development.md) — Core Kernel Extensions & Runtime UI Extension Slots
- [CAMS Integration Guide](docs/cams-integration.md) — HttpOnly cookies, CSRF, BFF headers (`x-modular-user-*`), `web-component`/`federation` vs sandboxed `iframe`
- [Security & API Reference](docs/security-and-api.md) — Gatekeeper HMAC, SSE tickets, REST API & error codes
- [Operations & Production Deployment](docs/operations-and-deployment.md) — Caddy HTTPS, Artisan CLI, verification & troubleshooting

---

## Core Design Principles

1. **True Plug-and-Play Modules & Extensions**
   - Scaffold new modules in one command with `npm run create:module -- <id> [--with-bff]` and upsert directly via `manifest.json` (`POST /api/core/admin/modules/import-manifest`).
   - Adding a module with a backend requires **zero Nginx edits**: saving `backend_url` in the Registry mirrors `module:backend:<id>` into Redis, and `realtime-gateway` proxies `/api/modules/<id>/*` dynamically with SSRF host allowlisting (`ALLOWED_BACKEND_HOSTS`).
   - Core extensions (`cams`, `notification-center`) are enforced live via `ext.active`, `GET /api/core/bootstrap`, and `<ExtensionSlot />`. Protected core extension `cams` cannot be disabled or deleted.
2. **Anti-Mesh Event Bus & Real-Time Revocation**
   - Modules never call each other's APIs directly. M2M events enter `POST /api/core/event-bus/publish`, fan out via Redis Pub/Sub, and stream from `core/realtime-gateway` backed by `ioredis` (`MAX_CLIENTS` guarded).
   - Logging out revokes the JWT `jti` immediately and pushes `session_revoked` to active SSE connections; `CoreBridge` disconnects cleanly without reconnect loops.
3. **Zero-Trust Security & ACLs**
   - **Browser ↔ Core:** Short-lived HS256 access JWTs (15 min) and hashed rotating refresh tokens (7 days) stored strictly in `HttpOnly` cookies (`SameSite=Lax` / `SameSite=Strict`, CSRF `X-Requested-With`/`Origin` checks, reuse detection revoking the full token family + user sessions). No JWTs are stored in `localStorage`. SSE uses **single-use tickets** (`POST /api/core/events/ticket`, TTL 30s, consumed with Redis `GETDEL`).
   - **Module BFF ↔ Core:** `GatekeeperMiddleware` enforces `X-Module-ID`, fresh `X-Timestamp`, unique `X-Nonce` (cached post-signature), and canonical `HMAC-SHA256(METHOD\nPATH\nTIMESTAMP\nNONCE\nBODY)`. `EventBusController` blocks reserved core prefixes (`MODULE_`, `EXTENSION_`, `USER_`, `CORE_`, `SYSTEM_`) and enforces per-module `allowed_events` and `allowed_scopes`.
   - **Host Hardening:** MySQL (`3307`), Redis (`6379`), and Kernel (`8000`) bind to `127.0.0.1` only. Nginx enforces CSP, `nosniff`, and login/API rate limiting.
4. **Website Engine & Control Plane**
   - **Users & RBAC:** `/api/core/admin/users` CRUD (`user`, `admin`, `super_admin`; `active`, `inactive`, `banned`) with self-lockout and last-super-admin guards.
   - **Site Settings:** Brand name, tagline, maintenance mode gate (admins retain access), and public top navigation builder served via `GET /api/core/bootstrap`.
   - **Observability:** On-demand module health probing (`GET /api/core/admin/modules/health` with latency measurement), Redis Event Bus log, and persistent MySQL `audit_logs`.
   - **Per-User Notifications:** MySQL-backed `user_notifications` with targeted/broadcast send, unread counts, IDOR-guarded `/{id}/read`, and `read-all`.

---

## Quick Start

### Prerequisites
- Docker Desktop (with Compose v2)
- Node.js ≥ 22 & npm

### 1. Configure Environment
```bash
cp .env.example .env
```
Fill in strong values for `DB_PASSWORD` (and `DB_ROOT_PASSWORD` for MySQL/MariaDB; legacy `MYSQL_*` aliases remain supported), `REDIS_PASSWORD`, `APP_KEY` (`base64:...`), `JWT_SECRET` (minimum 32 chars), and `STARTER_EMITTER_SECRET`. Uncomment **one** `COMPOSE_FILE` line to choose your database (`mysql`, `mariadb`, or `postgres` — none is enabled by default). Optionally set `CAMS_SUPERADMIN_ENABLED=true` and `CAMS_SUPERADMIN_PASSWORD` for the initial Super Admin account (disable after first login in production).

### 2. Build Frontend Workspaces & Start Stack
```bash
npm install
npm run build:all
docker compose up -d --build   # uses COMPOSE_FILE selected in .env
# Or specify your database file explicitly:
# docker compose -f docker-compose.yml -f docker-compose.mysql.yml up -d --build
# docker compose -f docker-compose.yml -f docker-compose.mariadb.yml up -d --build
# docker compose -f docker-compose.yml -f docker-compose.postgres.yml up -d --build
```

### 3. Migrate & Seed Kernel Database
```bash
docker compose exec laravel-core php artisan migrate --force
docker compose exec laravel-core php artisan db:seed --force
```

Open:
- **Portal Hub:** `http://localhost/admin/hub`
- **Control Plane (Modules / Extensions / Users / Site / Health & Audit):** `http://localhost/admin/registry`
- **Starter Emitter Demo:** `http://localhost/m/starter-emitter`
- **Starter Listener Demo:** `http://localhost/m/starter-listener`
- **Health Check:** `http://localhost/api/core/health`

---

## Monorepo Layout

```text
core/
├── kernel/              # Laravel 12 Octane microkernel (phpredis, Registry, Gatekeeper, RBAC, Site Settings, Audit)
├── extensions/          # Core extensions (cams, notification-center with per-user MySQL persistence)
├── realtime-gateway/    # Node.js SSE gateway (ioredis) + dynamic Redis-backed module BFF proxy
└── frontend-shell/      # React 18 Host Shell, dynamic ExtensionSlot, public nav & Control Plane UI
packages/
└── core-bridge-sdk/     # @modular-os/bridge (browser ticketed SSE client + ./server HMAC publisher)
modules/
├── starter-emitter/     # Demo emitter (React UI + zero-dep Node.js BFF holding secret)
└── starter-listener/    # Demo listener (zero-build sandboxed iframe using textContent)
scripts/
├── create-module.mjs    # Zero-dep module scaffolding CLI (static or --with-bff)
└── e2e-verify.mjs       # Live end-to-end verification (BFF proxy, health, RBAC, notifications, SSE tickets, revocation)
docker/
├── laravel/Dockerfile   # Lean PHP 8.4 + phpredis + RoadRunner non-root image
└── nginx/nginx.conf     # Generic reverse proxy (gzip, CSP, rate limits, zero hardcoded module routes)
```

---

## Plugging In a New Module

1. Scaffold the module:
   ```bash
   npm run create:module -- my-module --with-bff --port 4102
   ```
2. Run `npm run build:modules` to stage its static bundle into `dist/modules/my-module` (**zero Nginx or `docker-compose.yml` edits needed**; add the `my-module-api` service only if `--with-bff`).
3. In **Control Plane → Modules → Import Manifest**, upload `modules/my-module/manifest.json` and save the one-time `issued_secret` in your module backend's `MODULE_SECRET` env var.
4. Publish events from the module backend via `@modular-os/bridge/server`:
   ```js
   import { publishEvent } from '@modular-os/bridge/server';

   await publishEvent({
     gatewayUrl: process.env.GATEWAY_URL || 'http://laravel-core:8000/api',
     moduleId: 'my-module',
     moduleSecret: process.env.MODULE_SECRET,
     event: 'MY_MODULE_PING',
     payload: { ok: true },
   });
   ```

---

## Development & Verification

```bash
npm run lint       # ESLint across SDK, realtime-gateway, shell, scripts & modules
npm run build:all  # Compile @modular-os/bridge, Host Shell & starter-emitter frontend
npm test           # Run Node.js unit tests (bridge SDK, realtime-gateway + proxy, moduleUrl, create-module CLI)
npm run test:e2e   # Run live E2E verification against running stack (requires CAMS_SUPERADMIN_PASSWORD)
```

Backend audit & PHPUnit suite (inside Docker):
```bash
docker compose run --rm --user root laravel-core sh -c "composer install --no-interaction --prefer-dist && composer audit --locked && vendor/bin/phpunit --testdox"
```

---

## Production HTTPS Deployment

Set `SITE_DOMAIN=your-domain.com` in `.env` (DNS `A`/`AAAA` pointing to your server), ensure `CAMS_SUPERADMIN_ENABLED=false` after creating your initial admin account, then launch with the Caddy auto-TLS override (closes direct host port 80 on Nginx, enables HSTS, `COOKIE_SECURE=true`, and `APP_ENV=production`):

```bash
npm run build:all
docker compose -f docker-compose.yml -f docker-compose.<mysql|mariadb|postgres>.yml -f docker-compose.prod.yml up -d --build
docker compose exec laravel-core php artisan migrate --force
docker compose exec laravel-core php artisan cams:create-admin admin@your-domain.com
docker compose exec laravel-core php artisan modules:sync-redis
```

## License

MIT
