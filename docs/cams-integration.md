# CAMS Integration Guide for Modules

**CAMS (Core Account Management System)** is the centralized identity provider in ModularOS v2. This guide covers authentication, RBAC, and session handling for both **Module BFFs** and **Module Frontends**.

## 1. v2 Session Architecture (HttpOnly Cookies + Rotating Refresh)

| Cookie | Default TTL | SameSite | Path | HttpOnly | Purpose |
| :--- | :--- | :--- | :--- | :---: | :--- |
| `mos_access_token` | `900s` (15m, `JWT_TTL_SECONDS`) | `Lax` | `/` | Yes | HS256 JWT containing `sub`, `user_id`, `jti`, `iat`, `iat_ms`, `exp`, `iss`, `global_role` |
| `mos_refresh_token` | `604800s` (7d, `REFRESH_TTL_SECONDS`) | `Strict` | `/api` | Yes | Opaque token (`mosr_...`), stored SHA-256 hashed in `refresh_tokens` by `family_id` |

Key guarantees:
- **Zero `localStorage` JWTs:** `CoreAuth.getToken()` always returns `null`. User profiles live only in memory (`CoreAuth.getUser()`).
- **CSRF defense-in-depth:** Cookie-authenticated mutations (`POST`, `PUT`, `PATCH`, `DELETE`) **must** include `X-Requested-With: XMLHttpRequest` (or an allowed `Origin` in `CORS_ALLOWED_ORIGINS` / `APP_URL`).
- **Refresh reuse detection:** Replaying a rotated or revoked refresh token immediately revokes the entire `family_id` and **all active sessions** for that user.
- **Millisecond revocation (`iat_ms`):** Password changes, demotions, bans/deletions, or refresh reuse push `cams:revoked_before:<user_id>` to Redis and immediately kick open SSE streams.

---

## 2. Module Backend / BFF Integration (`/api/modules/<id>/*`)

### When `requires_auth: true` in Registry
When a client calls `/api/modules/<module_id>/*`, `realtime-gateway` ([proxy.mjs](../core/realtime-gateway/src/proxy.mjs)) automatically:
1. **Strips** any spoofed incoming `x-modular-user-*` headers.
2. Reads the JWT from `Authorization: Bearer ...` or the `mos_access_token` cookie.
3. Enforces CSRF (`X-Requested-With: XMLHttpRequest`) on cookie-authenticated mutations.
4. Verifies the HS256 signature, `iss`, `exp`, and Redis revocation keys (`cams:revoked:<jti>`, `cams:revoked_before:<user_id>`).
5. Rejects invalid/missing tokens with `401` (or CSRF failures with `403`).
6. Injects two trusted headers upstream to your BFF:
   - `x-modular-user-id`: authenticated user ID (`sub` / `user_id`)
   - `x-modular-user-role`: global role (`user` | `admin` | `super_admin`)

### Node.js BFF Identity & RBAC Example
```js
import http from 'node:http';

function sendJson(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(data));
}

const server = http.createServer(async (req, res) => {
  // Verified and injected by realtime-gateway when module.requires_auth = true
  const userId = req.headers['x-modular-user-id'];
  const userRole = req.headers['x-modular-user-role'];

  if (req.url === '/health' && req.method === 'GET') {
    return sendJson(res, 200, { status: 'ok' });
  }

  if (!userId) {
    return sendJson(res, 401, { success: false, message: 'Authentication required' });
  }

  // Local module RBAC check
  if (req.url === '/admin/reports' && !['admin', 'super_admin'].includes(userRole)) {
    return sendJson(res, 403, { success: false, message: 'Admin role required' });
  }

  return sendJson(res, 200, { success: true, user_id: userId, role: userRole });
});

server.listen(4102, '0.0.0.0');
```

> **Security warning:** Never expose `<module>-api` ports to the host or public Internet. Accept traffic exclusively through `realtime-gateway` inside `modular-net`. When `requires_auth = false`, `proxy.mjs` still strips spoofed `x-modular-user-*` headers but does **not** inject identity headers.

### Publishing Events from a `requires_auth = true` BFF
`GatekeeperMiddleware` requires `Authorization: Bearer <user_jwt>` when `module.requires_auth = true`. Pass `bearerToken` into `publishEvent()`:

```js
import { publishEvent } from '@modular-os/bridge/server';

const authHeader = req.headers.authorization || '';
const bearerToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : undefined;

await publishEvent({
  gatewayUrl: process.env.GATEWAY_URL || 'http://laravel-core:8000/api',
  moduleId: process.env.MODULE_ID,
  moduleSecret: process.env.MODULE_SECRET,
  event: 'PRIVATE_ORDER_CREATED',
  payload: { order_id: 99 },
  scope: 'user',
  targetUserId: Number(userId),
  bearerToken,
});
```

---

## 3. Module Frontend Integration

### Case 1: `web-component` or `federation` (same origin as Host Shell)
Use `CoreAuth` from `@modular-os/bridge` and call your BFF with `credentials: 'include'`:

```js
import { CoreAuth } from '@modular-os/bridge';

// Read in-memory user profile (no localStorage)
const user = CoreAuth.getUser();

// React to login / logout / refresh / profile updates
window.addEventListener('MODULAR_OS_AUTH_CHANGED', (e) => {
  const nextUser = e.detail?.user || CoreAuth.getUser();
  console.log('Auth changed:', nextUser);
});

// CSRF-safe authenticated BFF call
async function createOrder(payload) {
  let res = await fetch('/api/modules/my-billing/orders', {
    method: 'POST',
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      'X-Requested-With': 'XMLHttpRequest',
    },
    body: JSON.stringify(payload),
  });

  if (res.status === 401) {
    // refreshSession() deduplicates concurrent calls to avoid false reuse alerts
    const refreshed = await CoreAuth.refreshSession('/api/core');
    if (!refreshed) {
      CoreAuth.requireLogin();
      return null;
    }
    res = await fetch('/api/modules/my-billing/orders', {
      method: 'POST',
      credentials: 'include',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        'X-Requested-With': 'XMLHttpRequest',
      },
      body: JSON.stringify(payload),
    });
  }

  return res.json();
}
```

### Case 2: Sandboxed `iframe` (Scoped Module Token Exchange)
`UniversalModuleLoader` mounts iframes with `sandbox="allow-scripts allow-forms allow-popups"` (without `allow-same-origin`):
- Because an opaque `null` origin omits `SameSite` cookies, private iframes receive a short-lived (5 min) audience-scoped token (`typ: 'module_access'`, `aud: 'module:<id>'`) issued via `POST /api/core/modules/<id>/token`.
- Scoped module tokens **cannot** access `/api/core/admin/*`, `/api/core/extensions/cams/*`, or any other module's BFF/assets.
- The Host Shell pushes the token on iframe load and whenever the iframe posts `{ type: 'MODULAR_OS_REQUEST_TOKEN' }`:

```js
window.addEventListener('message', (event) => {
  if (event.source !== window.parent) return;
  if (event.data?.type === 'MODULAR_OS_MODULE_TOKEN') {
    const { token, user } = event.data; // use Authorization: Bearer <token> for /api/modules/<id>/*
  }
});
window.parent.postMessage({ type: 'MODULAR_OS_REQUIRE_LOGIN' }, '*');
```

> Note: `UniversalModuleLoader` strictly verifies `event.source === iframeRef.current?.contentWindow` before opening the login modal.

---

## 4. CAMS HTTP & CustomEvent Reference

### HTTP Endpoints (prefix `/api/core/extensions/cams`)

| Method | Path | Auth | Rate limit bucket | Description |
| :--- | :--- | :---: | :--- | :--- |
| `POST` | `/login` | Public | `cams-login` (`10/min`, Nginx `20/min`) | Authenticates user, returns `{ success, token, expires_in, user }`, sets both HttpOnly cookies |
| `POST` | `/refresh` | Refresh cookie + CSRF | `cams-refresh` (`30/min`, Nginx `20/min`) | Rotates refresh token and issues a new access cookie; reuse revokes the entire family and user sessions |
| `GET` | `/me` | `cams.auth` | `api_limit` | Returns current authenticated user (with `status`) |
| `POST` | `/logout` | `cams.auth` | `api_limit` | Revokes `jti` + refresh family, disconnects SSE stream, clears cookies |
| `POST` | `/profile/update` | `cams.auth` + CSRF | `api_limit` | Updates `displayName` (`max:100`) and `avatar` (`url:http,https` or `null` to clear), emits `USER_PROFILE_UPDATED` |
| `POST` | `/password` | `cams.auth` + CSRF | `cams-password` (`10/min`) | Verifies `current_password`, sets `new_password` (`min:10, confirmed`), revokes all prior sessions, reissues cookies |

### Browser CustomEvents (`window`)

| Event name | `detail` payload | Purpose |
| :--- | :--- | :--- |
| `MODULAR_OS_AUTH_CHANGED` | `{ user: UserProfile \| null }` | Fired on login, logout, refresh, and profile updates |
| `MODULAR_OS_REQUIRE_LOGIN` | `{ action, redirectUrl, timestamp }` | Opens `GlobalLoginModal` |
| `MODULAR_OS_OPEN_PROFILE` | — | Opens `ProfileModal` (display name, avatar URL, password change) |

## 5. Related Documentation

- [Module Development](module-development.md)
- [Security & API Reference](security-and-api.md)
- [Operations & Production Deployment](operations-and-deployment.md)
