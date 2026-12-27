# ModularOS v2 — System Wiki

Welcome to the technical wiki for **Modular-OS Core Engine v2**. Every guide below is verified directly against the current codebase (`v2.0.0+`).

## Index by Role

| Document | Audience | Contents |
| :--- | :--- | :--- |
| [System Architecture](architecture.md) | Architects, DevOps | Service topology, Anti-Mesh, Zero-Trust, `/bootstrap` flow, Public/Admin/Maintenance routing, Redis schema |
| [Module Development](module-development.md) | Module Developers | Scaffold CLI, 3 mount types (`iframe`, `web-component`, `federation`), `manifest.json`, zero-config staging, BFF & HMAC, Event ACLs |
| [Extension Development](extension-development.md) | Core / UI Developers | Modules vs Extensions, Core Kernel Extensions (`core/extensions/`), Runtime UI Extension Slots, runnable examples |
| [CAMS Integration Guide](cams-integration.md) | Fullstack Developers | HttpOnly cookies + rotating refresh, BFF integration (`x-modular-user-*`), `web-component`/`federation` vs sandboxed `iframe`, CustomEvents |
| [Security & API Reference](security-and-api.md) | Security, Integrators | Defense-in-depth matrix, HMAC-SHA256 signing spec, SSE tickets, full REST API & error codes |
| [Operations & Production Deployment](operations-and-deployment.md) | DevOps, Admins | `.env` reference, Caddy HTTPS deployment, Artisan CLI (`cams:create-admin`, `modules:sync-redis`), verification & troubleshooting |

## Quick Overview

```text
Internet / Browser
  │
  ▼
Caddy (:80/:443, production only — auto-TLS, HSTS)
  │
  ▼
Nginx Gateway (:80 — gzip, CSP, rate limits, fail-closed auth_request for /modules/*)
  ├── /                       → React 18 Host Shell (Delegated Home / Maintenance / Control Plane)
  ├── /modules/<id>/*         → Static bundles from dist/modules/<id> (0-config, fail-closed auth_request)
  ├── /api/core/events/stream → realtime-gateway (:8081, SSE single-use tickets via Redis GETDEL)
  ├── /api/modules/<id>/*     → Dynamic BFF Proxy (Redis module:backend:<id>, enforces requires_auth)
  └── /api/core/*             → Laravel 12 Octane Microkernel (:8000, PHP 8.4, RoadRunner, phpredis)
```

## Mandatory v2 Conventions

1. **No direct module-to-module HTTP calls (Anti-Mesh).** All cross-module communication goes through `POST /api/core/event-bus/publish` → Redis Pub/Sub → SSE.
2. **No JWTs in `localStorage` or URL query strings.** Browsers use HttpOnly cookies (`mos_access_token`, `mos_refresh_token`); SSE uses single-use tickets (`POST /api/core/events/ticket`).
3. **No hardcoded module names in Nginx or `docker-compose.yml`.** Frontend bundles stage into `dist/modules/<id>` via `npm run build:modules`; backend BFFs route dynamically via Redis `module:backend:<id>`.
4. **All private assets and metadata fail closed.** Modules with `requires_auth = true` are hidden from unauthenticated `/api/bootstrap` responses and blocked by both `proxy.mjs` and Nginx `auth_request`.
