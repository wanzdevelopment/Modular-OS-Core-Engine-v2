# Security Model, Event Bus & API Reference

## 1. Defense-in-Depth Matrix

| Layer | Enforcement |
| :--- | :--- |
| Edge TLS (Production) | Caddy auto-TLS, `Strict-Transport-Security: max-age=31536000; includeSubDomains`, strips `Server` header, `request_body { max_size 16KB / 256KB }`, `Access-Control-Allow-Origin: *` on `/modules/*` |
| Nginx Gateway | `server_tokens off`, gzip, `limit_req_status 429`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: SAMEORIGIN`, `Referrer-Policy`, CSP (`script-src 'self'`, `object-src 'none'`), `Access-Control-Allow-Origin: *` on `/modules/*` (without credentials), body caps (`16k` auth/ticket, `256k` API), isolated rate limits (`api_limit` `30r/s`, `auth_limit` `20r/m`, `ticket_limit` `10r/m`) |
| Static Bundle Gate | Fail-closed `auth_request /_internal/module-access` on `/modules/*` (unregistered/disabled → `403`, private missing/revoked token → `401`) |
| Dynamic BFF Proxy | Strips spoofed `x-modular-user-*` headers, verifies JWT + Redis revocation, enforces CSRF on cookie mutations |
| CAMS Auth | HttpOnly `SameSite=Lax`/`Strict` cookies, SHA-256 rotating refresh tokens + reuse detection (`lockForUpdate()`), refresh-only `/logout` revocation (CSRF-guarded), millisecond revocation (`iat_ms`), Kernel throttle buckets (`cams-login`, `cams-refresh`, `cams-password`, `sse-ticket`, `module-token`, `admin-api`) |
| M2M Gatekeeper | Canonical `HMAC-SHA256`, `X-Timestamp` (default skew `60s`), `X-Nonce` (TTL `180s`, stored **after** signature check), Event ACLs, reserved prefix blocking |
| SSRF Guard | Validates `backend_url`/`health_url` against `ALLOWED_BACKEND_HOSTS` (default `*-api`), blocks internal hosts, resolves DNS against private/metadata IPs, `withoutRedirecting()`, capped probe response size |

---

## 2. Canonical M2M HMAC-SHA256 (`GatekeeperMiddleware`)

Every request to `POST /api/core/event-bus/publish` must include:

| Header | Format |
| :--- | :--- |
| `X-Module-ID` | Active `module_id` in `modules_registry` |
| `X-Timestamp` | Epoch seconds or milliseconds (max skew `GATEKEEPER_TIMESTAMP_SKEW`, default `60s`) |
| `X-Nonce` | Regex `/^[A-Za-z0-9_\-]{8,128}$/`, unique within `GATEKEEPER_NONCE_TTL` (`180s`) |
| `X-HMAC-Signature` | `hex(HMAC_SHA256(canonicalString, moduleSecret))` |

Canonical string:
```text
<UPPER_HTTP_METHOD>\n/<path_without_leading_slash>\n<X-Timestamp>\n<X-Nonce>\n<raw_body>
```
Example for `publish`:
```text
POST\n/api/event-bus/publish\n1735267200000\n550e8400-e29b-41d4-a716-446655440000\n{"event":"PING","payload":{},"scope":"public"}
```

*(Prefer `publishEvent()` or `signGatewayRequest()` from `@modular-os/bridge/server` over manual signing.)*

---

## 3. Single-Use SSE Ticket Flow

1. Signed-in browser calls `POST /api/core/events/ticket` (HttpOnly cookie + `X-Requested-With: XMLHttpRequest`).
2. Kernel creates a 48-char hex ticket (`bin2hex(random_bytes(24))`) and saves claims to Redis `sse:ticket:<ticket>` with TTL `SSE_TICKET_TTL_SECONDS` (default `30s`).
3. Browser opens `GET /api/core/events/stream?ticket=<ticket>`.
4. `realtime-gateway` consumes the ticket atomically via **`GETDEL`**, checks revocation (`cams:revoked:*`, `cams:revoked_before:*`), and opens the stream. Reusing a ticket returns `401`.
5. **JWTs are never accepted in query strings** (`?token=...` always returns `401`).
6. On logout or revocation, the gateway emits `event: session_revoked` and closes the socket; `CoreBridge` stops reconnecting immediately.

---

## 4. Complete REST API Reference

External callers reach Kernel routes under `/api/core` (e.g., `/api/core/bootstrap`).

### Public & Discovery

| Method | Path | Auth | Description |
| :--- | :--- | :---: | :--- |
| `GET` | `/health` | Public / Admin | Guests receive `{ status }` only; `admin`/`super_admin` also receive `checks` (`node_version`, `database`, `database_driver`, `redis`, `timestamp`) |
| `GET` | `/bootstrap` | Public / User | Returns `modules`, `default_home`, `extensions`, `site` (filtered for guests) |
| `GET` | `/`, `/m/{moduleId}` *(root web routes)* | Public | Stateless server-side SEO meta injection into SPA `index.html` (`noindex` & no name leak for private/inactive/maintenance) |
| `GET` | `/robots.txt`, `/sitemap.xml` *(root web routes)* | Public | Dynamic crawler directives and XML sitemap of active public modules only |
| `POST` | `/events/ticket` | `cams.auth` | Issues a single-use SSE connection ticket |
| `POST` | `/modules/{moduleId}/token` | `cams.auth` (`30/min`) | Issues a 5-min audience-scoped JWT (`typ: module_access`) usable only for that module |

### Event Bus & Module BFF Proxy

| Method | Path | Auth | Description |
| :--- | :--- | :---: | :--- |
| `POST` | `/event-bus/publish` | Gatekeeper HMAC (+ JWT if `requires_auth`) | Publishes event to Redis Pub/Sub with ACL checks |
| `GET` | `/api/core/events/stream?ticket=...` | Ticket (or Bearer header) | Real-time SSE stream |
| `*` | `/api/modules/<id>/*` | Per `requires_auth` | Dynamic reverse proxy to the module backend |

### Notification Center (`/extensions/notifications`)

| Method | Path | Auth | Description |
| :--- | :--- | :---: | :--- |
| `GET` | `/` | `cams.auth` | Lists current user's notifications and `unread_count` |
| `POST` | `/read-all` | `cams.auth` | Marks all notifications for current user as read |
| `POST` | `/{id}/read` | `cams.auth` | Marks one notification as read (IDOR-guarded by `user_id`) |
| `POST` | `/send` | `cams.auth`, `role:super_admin,admin` | Sends a targeted or broadcast notification |

### CAMS (`/extensions/cams`)
`POST /extensions/cams/logout` works even when the short-lived access cookie has expired (still enforces CSRF on cookie requests) so refresh token families are always revoked and cookies cleared. See the full table in [CAMS Integration Guide](cams-integration.md#4-cams-http--customevent-reference).

### Admin Control Plane (`/admin`, `role:super_admin`; read-only observability also allows `admin`)

| Group | Method & Path | Description |
| :--- | :--- | :--- |
| Modules | `GET /admin/modules` | Lists modules (hides `secret_key_encrypted`; exposes `secret_key_preview` + `has_secret`) |
| | `POST /admin/modules` | Creates a module and returns one-time `issued_secret` |
| | `POST /admin/modules/import-manifest` | Upserts module from `manifest.json` (returns `issued_secret` on create only) |
| | `GET /admin/modules/health` *(admin + super_admin)* | Probes `health_url` endpoints and reports latency (`latency_ms`) |
| | `PUT /admin/modules/{id}` | Updates metadata, `allowed_events`, `allowed_scopes`, `backend_url`, `health_url` |
| | `PUT /admin/modules/{id}/toggle` | Toggles active status (syncs Redis immediately) |
| | `PUT /admin/modules/{id}/set-home` / `unset-home` | Assigns or clears the root `/` module |
| | `POST /admin/modules/{id}/rotate-secret` | Rotates the HMAC secret |
| | `DELETE /admin/modules/{id}` | Deletes module and removes Redis route/access keys |
| Extensions | `GET /admin/extensions` | Lists registered extensions |
| | `POST /admin/extensions` | Registers a runtime UI extension (`slot`, `entry_url`) |
| | `PUT /admin/extensions/{id}/toggle` | Enables/disables an extension (`cams` is protected) |
| | `DELETE /admin/extensions/{id}` | Deletes an extension (`cams` is protected) |
| Users & RBAC | `GET /admin/users` | Lists users |
| | `POST /admin/users` | Creates user (`global_role`: `user`/`admin`/`super_admin`; `status`: `active`/`inactive`/`banned`) |
| | `PUT /admin/users/{id}` | Updates user (self-lockout & last-super-admin guards; revokes sessions on role/status/password change) |
| | `DELETE /admin/users/{id}` | Deletes user and revokes all active sessions |
| Site | `GET /admin/site-settings` · `PUT /admin/site-settings` | Configures `site_name`, `site_tagline`, `maintenance_mode`, `public_nav` |
| Observability | `GET /admin/event-bus/logs` | Recent Event Bus log entries |
| | `GET /admin/audit-logs` | Persistent MySQL admin audit trail |

## 5. Common Error Codes

| `error_code` | HTTP | Meaning |
| :--- | :---: | :--- |
| `AUTH_TOKEN_REQUIRED` | `401` | Missing Bearer token or `mos_access_token` cookie |
| `INVALID_OR_REVOKED_TOKEN` | `401` | Invalid, expired, logged-out, or user-revoked JWT |
| `INVALID_REFRESH_TOKEN` | `401` | Missing, expired, rotated, or revoked refresh token |
| `CSRF_CHECK_FAILED` | `403` | Cookie mutation missing `X-Requested-With: XMLHttpRequest` and allowed `Origin` |
| `INSUFFICIENT_ROLE` | `403` | Account lacks required role |
| `MISSING_MODULE_ID` / `INVALID_HMAC_SIGNATURE` / `REPLAY_ATTACK_DETECTED` / `REPLAY_NONCE_DETECTED` | `403` | M2M request failed Gatekeeper verification |
| `RESERVED_CORE_EVENT` / `EVENT_NOT_ALLOWED` / `SCOPE_NOT_ALLOWED` | `403` | Event Bus ACL violation |
| `PROTECTED_EXTENSION` | `422` | Attempt to disable or delete protected core extension `cams` |
| `SELF_LOCKOUT_PREVENTED` / `LAST_SUPER_ADMIN` | `422` | Guard preventing self-lockout or removing the final active `super_admin` |
| `MODULE_BACKEND_NOT_FOUND` / `MODULE_BACKEND_UNAVAILABLE` / `MODULE_BACKEND_TIMEOUT` | `404` / `502` / `504` | Routing or upstream connectivity failure for module BFF |
