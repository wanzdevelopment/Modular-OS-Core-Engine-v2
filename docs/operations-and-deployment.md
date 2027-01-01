# Operations, Production Deployment & Troubleshooting

## 1. Key `.env` Variables

Copy from [.env.example](../.env.example) before running. **Never commit `.env`.**

| Variable | Default | Notes |
| :--- | :--- | :--- |
| `DB_DATABASE`, `DB_USERNAME`, `DB_PASSWORD`, `DB_ROOT_PASSWORD`, `REDIS_PASSWORD` | *(required)* | Strong random passwords (`DB_ROOT_PASSWORD` for MySQL/MariaDB; legacy `MYSQL_*` names still work as fallbacks) |
| `APP_KEY` | *(required)* | `base64:...` format |
| `JWT_SECRET` | *(required)* | Minimum **32 characters** (`core-kernel`, `realtime-gateway` and `module-proxy` exit immediately if shorter) |
| `JWT_TTL_SECONDS` / `REFRESH_TTL_SECONDS` | `900` / `604800` | Access token (15m) and refresh token (7d) lifetimes |
| `COOKIE_SECURE` | *(auto)* | Leave blank for local HTTP; `docker-compose.prod.yml` forces `"true"` |
| `GATEKEEPER_TIMESTAMP_SKEW` / `GATEKEEPER_NONCE_TTL` | `60` / `180` | Anti-replay windows (seconds) |
| `SSE_TICKET_TTL_SECONDS` | `30` | Single-use SSE ticket lifetime |
| `CORS_ALLOWED_ORIGINS` | `http://localhost` | Comma-separated allowed origins |
| `ALLOWED_MODULE_ORIGINS` | *(empty)* | External origins allowed for module/extension frontends |
| `ALLOWED_BACKEND_HOSTS` | `*-api` | Glob patterns allowed for `backend_url`/`health_url` (SSRF guard) |
| `CAMS_SUPERADMIN_ENABLED` | `false` | Optional bootstrap flag only; production override forces `"false"` |
| `STARTER_EMITTER_SECRET` | *(required for demo)* | HMAC secret for `starter-emitter-api` |
| `SITE_DOMAIN` | *(required in prod)* | DNS-pointed domain for Caddy auto-TLS |

## 2. Production HTTPS Deployment (Caddy Auto-TLS)

[docker-compose.prod.yml](../docker-compose.prod.yml):
- Runs `caddy` as the **single production edge proxy** on ports `80` / `443` with [Caddyfile](../docker/caddy/Caddyfile) (automatic Let's Encrypt TLS, HSTS, zstd/gzip, static SPA + `dist/modules/`, `forward_auth` gate, SSE & API routing).
- Disables `nginx-proxy` in production via the `dev-only` Compose profile (eliminates the redundant Caddy → Nginx hop).
- Enforces `APP_ENV=production`, `APP_DEBUG=false`, `COOKIE_SECURE=true`, `CAMS_SUPERADMIN_ENABLED=false`, and `https://${SITE_DOMAIN}` for `APP_URL` & `CORS_ALLOWED_ORIGINS`.

Deployment steps:

```bash
# 1. Build SDK, Host Shell & stage all modules into dist/modules/
npm ci
npm run build:all

# 2. Validate production compose config (replace <db> with mysql, mariadb, or postgres)
docker compose -f docker-compose.yml -f docker-compose.<db>.yml -f docker-compose.prod.yml config -q

# 3. Start the stack
docker compose -f docker-compose.yml -f docker-compose.<db>.yml -f docker-compose.prod.yml up -d --build
```

## 2b. Choosing a Database Engine (MySQL / MariaDB / PostgreSQL)

Base `docker-compose.yml` does **not** enable any database by default. All three engines are equal choices, and the Node.js 22 kernel image uses Knex (`mysql2` + `pg`). Select one engine by setting `COMPOSE_FILE` in `.env` (with `COMPOSE_PATH_SEPARATOR=:`) or passing `-f` explicitly:

| Engine | Image | Host Bind (dev) | `.env` `COMPOSE_FILE` |
| :--- | :--- | :--- | :--- |
| MySQL | `mysql:8.0` | `127.0.0.1:3307` | `docker-compose.yml:docker-compose.mysql.yml` |
| MariaDB | `mariadb:11.4` | `127.0.0.1:3308` | `docker-compose.yml:docker-compose.mariadb.yml` |
| PostgreSQL | `postgres:16-alpine` | `127.0.0.1:5432` | `docker-compose.yml:docker-compose.postgres.yml` |

Example with PostgreSQL + Caddy auto-TLS:
```bash
docker compose -f docker-compose.yml -f docker-compose.postgres.yml -f docker-compose.prod.yml up -d --build
```

*(Each database uses its own Docker volume: `mysql-data`, `mariadb-data`, `postgres-data`. After switching database engines on an existing install, run `node dist/cli.js migrate`, create your admin account, and run `node dist/cli.js modules:sync-redis`.)*

```bash
# 4. Migrate, create the initial super_admin, and sync Redis
docker compose exec core-kernel node dist/cli.js migrate
docker compose exec core-kernel node dist/cli.js cams:create-admin admin@your-domain.com --password="StrongPassword!"
docker compose exec core-kernel node dist/cli.js modules:sync-redis
```

> After deploying, visit `https://your-domain.com/admin` to sign in, import modules, and click **Set Home**. When no module is assigned as Default Home, `/` automatically shows the maintenance screen (with no Sign In button).

## 3. Operational Kernel CLI

| Command | Purpose |
| :--- | :--- |
| `node dist/cli.js modular:health` | Quick Microkernel CLI check |
| `node dist/cli.js migrate` / `migrate:fresh` | Run idempotent cross-DB schema migrations |
| `node dist/cli.js seed` | Seed starter modules, core extensions, and optional bootstrap admin |
| `node dist/cli.js cams:create-admin <email> --password=<pw> [--name="Super Admin"] [--reset]` | Creates or resets a `super_admin` account; `--reset` revokes all existing sessions |
| `node dist/cli.js modules:sync-redis` | Rebuilds all `module:backend:*` and `module:access:*` keys in Redis from the DB registry |

## 4. Verification Commands

```bash
# Frontend / Kernel / JS / Staging / Scaffold
npm audit --audit-level=high
npm run lint
npm run build:all
npm test

# Kernel integration suite (against MySQL, MariaDB, or PostgreSQL + Redis)
npm run test:kernel

# Live API E2E (BFF -> Gatekeeper -> Redis -> SSE ticket -> Auth gate -> Revocation)
npm run test:e2e

# Live Browser UI E2E (Playwright: / maintenance, /admin gate, ProfileModal, cookie reload, logout)
npm run test:browser
```

*(Both E2E commands require `CAMS_SUPERADMIN_EMAIL` and `CAMS_SUPERADMIN_PASSWORD` in the current process environment.)*

## 5. Troubleshooting Playbook

| Symptom | Cause & Fix |
| :--- | :--- |
| `GET /modules/<id>/index.html` returns **`403`** | Module is unregistered, inactive, or missing `module:access:<id>` in Redis. Run `docker compose exec core-kernel node dist/cli.js modules:sync-redis` and verify status in Control Plane. |
| `GET /modules/<id>/index.html` returns **`404`** when authenticated | Bundle not staged. Run `npm run build:modules` and confirm `dist/modules/<id>/index.html` exists. |
| `POST /api/modules/<id>/*` returns **`404` (`MODULE_BACKEND_NOT_FOUND`)** | Module has no active `backend_url` synced to Redis → run `modules:sync-redis`. |
| `POST /api/modules/<id>/*` returns **`403` (`CSRF_CHECK_FAILED`)** | Cookie-authenticated mutation missing `X-Requested-With: XMLHttpRequest` (or mismatched `Origin`). |
| `POST /api/core/extensions/cams/login` returns **`429`** | Hit `cams-login` rate limit (`10/min` Kernel or `20/min` Nginx). Wait 1 minute and retry. |
| `realtime-gateway` exits immediately | Missing `JWT_SECRET` or shorter than 32 characters. |
| `/` shows **System Under Maintenance** despite active modules | No Default Home module is selected (or `maintenance_mode` is enabled under **Control Plane → Site**). Visit `/admin` → **Modules** → click **Set Home**. |
| `ProfileModal` / `NotificationBell` missing | Confirm `cams` / `notification-center` extensions are enabled in **Control Plane → Extensions**. |
