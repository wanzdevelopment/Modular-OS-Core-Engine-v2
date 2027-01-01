# System Architecture — ModularOS v2

## 1. Service Topology

| Service | Technology | Internal Port | Host Bind (dev) | Role |
| :--- | :--- | :---: | :--- | :--- |
| `caddy` *(prod only)* | `caddy:2-alpine` | `80`, `443` | `0.0.0.0:80/443` | Single production edge proxy: auto-TLS (Let's Encrypt), static SPA/modules, `forward_auth`, SSE & API routing (`nginx-proxy` disabled via `dev-only` profile) |
| `nginx-proxy` | `nginx:alpine` | `80` | `80` *(dev)* / none *(prod)* | Edge gateway, gzip, CSP, rate limits, `auth_request` gate for `/modules/*` |
| `core-kernel` | Node.js 22 + TypeScript + Fastify 5 + Knex 3 (`mysql2` + `pg`) + `ioredis` | `8000` | `127.0.0.1:8000` | Microkernel: Registry, Gatekeeper HMAC, Event Bus, CAMS, Notification Center, RBAC, Site Settings, SEO, Audit |
| `realtime-gateway` | Node.js 22 (`ioredis`, `GATEWAY_MODE=sse`) | `8081` | internal | Dedicated SSE fan-out (`GET /events/stream`) isolated from BFF proxy traffic |
| `module-proxy` | Node.js 22 (`ioredis`, `GATEWAY_MODE=proxy`) | `8082` | internal | Isolated dynamic BFF proxy (`/api/modules/*`) & static gate (`GET /internal/module-access`) with Kernel route fallback |
| `mysql` / `mariadb` / `postgres` *(choose one)* | MySQL 8.0 / MariaDB 11.4 / PostgreSQL 16 (Knex: `mysql2` + `pg`) | `3306` / `3306` / `5432` | `127.0.0.1:3307` / `3308` / `5432` | Stores `users`, `refresh_tokens`, `modules_registry`, `extensions_registry`, `site_settings`, `user_notifications`, `audit_logs` |
| `redis-broker` | Redis 7 (`--appendonly yes`, `--requirepass`) | `6379` | `127.0.0.1:6379` | Event Bus Pub/Sub, session revocation, SSE tickets, anti-replay nonces, route/access cache |
| `<module>-api` | Any (sample: Node.js 22 zero-dep) | per module | internal | Backend-For-Frontend holding `MODULE_SECRET` and signing HMAC event publications |

## 2. Core Principles

### Anti-Mesh Event Bus
- Modules **never** make direct HTTP calls to other modules.
- Event publication flow: Module Frontend → Module BFF (`/api/modules/<id>/*`) → `POST http://core-kernel:8000/api/event-bus/publish` (HMAC + Timestamp + Nonce) → Redis Streams/Pub/Sub (`modular_os_events`) → `realtime-gateway` filters by `scope` → SSE to browsers.

### Zero-Trust & Fail-Closed
- Unauthenticated visitors **cannot** see `requires_auth = true` modules, internal entry URLs, or telemetry.
- `/admin/*` is strictly gated inside [AdminLayout.jsx](../core/frontend-shell/src/layouts/AdminLayout.jsx): only `globalRole === 'super_admin'` mounts the sidebar, Control Plane, and `<Outlet />`.
- `/api/admin/*` routes always enforce both `cams.auth` and `role:super_admin`.

## 3. Host Shell Routing & `/api/core/bootstrap`

### Boot Sequence
In [BootstrapContext.jsx](../core/frontend-shell/src/core/BootstrapContext.jsx):
1. Calls `CoreAuth.syncSession('/api/core')` **first** (`GET /extensions/cams/me`, falling back to a single `POST /extensions/cams/refresh` on `401`).
2. Calls `GET /api/core/bootstrap` to load `modules`, `default_home`, `extensions`, and `site`.
3. Subscribes to `MODULAR_OS_AUTH_CHANGED` (only after initial mount) to re-fetch `/bootstrap` immediately upon sign-in or sign-out.

### `GET /api/core/bootstrap` Payload Differences

| Field | Guest (unauthenticated) | Authenticated user |
| :--- | :--- | :--- |
| `modules` | Only `is_active = true` **and** `requires_auth = false` | All `is_active = true` modules |
| `default_home` | If private: returns only `{ id, module_id, name, requires_auth: true, is_default_home: true }` (strips `remote_entry_url`, `frontend_type`) | Full object |
| `extensions` | Excludes `notification-center` (keeps `cams` and runtime extensions) | All active extensions |
| `site.public_nav` | Filtered to `module_id` entries present in returned `modules` | Full list |

### Route Behavior Matrix

| Route | Guest visitor | `super_admin` |
| :--- | :--- | :--- |
| `/` (no Default Home set) | Standalone maintenance screen (`System Under Maintenance`, **no** top nav, **no** module list, **no** Sign In button) | Same + note that no Default Home is set & `Control Plane` button |
| `/` (Default Home set) | Standalone edge-to-edge `DelegatedModuleLayout` (no shell header/frame; shows maintenance without Sign In button if `maintenance_mode` is enabled) | Standalone edge-to-edge `DelegatedModuleLayout` with floating `Control Plane` dock button |
| `/m/:moduleId` | Standalone edge-to-edge `DelegatedModuleLayout` (no shell header, frame, padding, or metadata bar) | Standalone edge-to-edge `DelegatedModuleLayout` with floating `Control Plane` dock button |
| `/admin`, `/admin/hub`, `/admin/registry` | Standalone `AdminAccessGate` login form (non-`super_admin` users see `403`) | Full Control Plane & Portal Hub |

### Server-Side SEO Shell
Edge proxies route `/`, `/m/{moduleId}`, `/robots.txt`, and `/sitemap.xml` through stateless SEO routes in `core-kernel` (mounted read-only with `./core/frontend-shell/dist` at `/app/public/shell`):
- Injects escaped `<title>`, `<meta name="description">`, `<meta name="robots">`, Open Graph, `twitter:card`, canonical link, and `<noscript>` fallback while returning HTTP `200`.
- Active public pages emit `index, follow`; maintenance, missing default home, private, inactive, and unknown routes emit `noindex, nofollow` without leaking module names.
- `/robots.txt` disallows `/admin`, `/api/`, and `/modules/` (or `Disallow: /` during `maintenance_mode`). `/sitemap.xml` lists only active `requires_auth = false` modules and `/` when a public default home exists.

## 4. Redis Key & Channel Schema

| Prefix / Channel | Type | Contents | Writer / Reader |
| :--- | :--- | :--- | :--- |
| `module:backend:<module_id>` | String (JSON) | `{ "url": "http://...", "requires_auth": bool }` | Writer: `registrySync.ts` (auto-resynced on Redis `ready` + `GET /internal/routes` fallback) · Reader: `module-proxy` (`proxy.mjs`) |
| `module:access:<module_id>` | String (JSON) | `{ "active": bool, "requires_auth": bool }` | Writer: `registrySync.ts` (auto-resynced on Redis `ready` + `GET /internal/routes` fallback) · Reader: `module-proxy` (`/internal/module-access`) |
| `sse:ticket:<hex>` | String (JSON, TTL `30s`) | User claims + `jti` + `iat_ms` | Writer: `routes/public.ts` (`POST /api/events/ticket`) · Reader (atomic `GETDEL`): `realtime-gateway` |
| `cams:revoked:<jti>` | String (`"1"`, remaining JWT TTL) | Logged-out JWT `jti` entries | Writer: `services/jwt.ts` · Reader: Kernel, `realtime-gateway` & `module-proxy` |
| `cams:revoked_before:<user_id>` | String (epoch ms, TTL ≥ access TTL) | Instant user-level revocation cutoff (password change, demote, ban, refresh token reuse) | Writer: `services/jwt.ts` · Reader: Kernel, `realtime-gateway` & `module-proxy` |
| `gatekeeper:nonce:<module_id>:<nonce>` | String (`"1"`, TTL `180s`) | Anti-replay M2M HMAC nonce store | `middleware/gatekeeper.ts` (atomic `SET ... EX ... NX` after signature check) |
| `modular_os_events_stream` | Redis Stream (`MAXLEN ~ 1000`) | Durable event history supporting SSE `Last-Event-ID` replay | Writer: `services/eventBus.ts` · Reader: `realtime-gateway` (`XRANGE`) |
| `modular_os_events` | Pub/Sub channel | Live fan-out JSON `{ id, stream_id, event, source_module, scope, target_user_id, payload, timestamp }` | Writer: `services/eventBus.ts` · Reader: `realtime-gateway` |
| `modular_os_auth_revocations` | Pub/Sub channel | `{ jti, exp }` or `{ user_id, revoked_before }` to immediately disconnect open SSE streams | Writer: `services/jwt.ts` · Reader: `realtime-gateway` |

## 5. Related Documentation

- [Module Development](module-development.md)
- [Extension Development](extension-development.md)
- [CAMS Integration Guide](cams-integration.md)
- [Security & API Reference](security-and-api.md)
