# Extension Development Guide

## 1. Extension vs Module

| Aspect | Module | Extension |
| :--- | :--- | :--- |
| Purpose | Independent business feature (Blog, CRM, Dashboard...) | Extends core kernel or Host Shell capabilities (Auth, Notifications, global banners...) |
| Location | `modules/<id>/` | `core/extensions/<id>/` (Kernel) or ESM/iframe URL (Runtime UI) |
| Backend lifecycle | Separate container/BFF, HMAC-signed via Gatekeeper | Auto-loaded directly into Laravel Kernel by `ExtensionServiceProvider` |
| Toggle behavior | `modules_registry.is_active` | `extensions_registry.is_active` (live-enforced via `ext.active:<id>` middleware) |
| Communication | Anti-Mesh via Event Bus | Direct access to Kernel services / Host Shell `ExtensionSlot` |

ModularOS v2 supports **2 types of extensions**.

---

## 2. Type 1: Core Kernel Extension (`core/extensions/<id>/`)

Automatically discovered and booted by [ExtensionServiceProvider.php](../core/kernel/app/Providers/ExtensionServiceProvider.php).

### Directory Layout
```text
core/extensions/my-ext/
├── extension.json                 # Required — auto-discovery manifest
├── database/migrations/           # Optional — auto-loaded via loadMigrationsFrom()
├── routes/
│   ├── api.php                    # Optional — default prefix: api/extensions/<id>
│   └── web.php                    # Optional — middleware: ['web', 'ext.active:<id>']
├── src/Controllers/               # PHP controllers
└── frontend/                      # React components mounted in ExtensionSlot
```

### `extension.json`
Example (see [cams/extension.json](../core/extensions/cams/extension.json)):

```json
{
  "identifier": "audit-alert",
  "name": "Audit Alert Extension",
  "version": "1.0.0",
  "description": "Dispatches alerts when critical events occur.",
  "author": "Core Team",
  "routes_prefix": "api/extensions/audit-alert",
  "listeners": {
    "App\\Events\\SomeKernelEvent": "Extensions\\AuditAlert\\Listeners\\HandleEvent"
  },
  "enabled": true
}
```

### `ExtensionServiceProvider` Behavior
1. Dynamically registers a PSR-4 autoloader for `<extDir>/src/` (using `"namespace"` from `extension.json` if specified, otherwise `Extensions\<StudlyDirName>\`) — **zero `composer.json` edits required**.
2. Calls `ExtensionRegistry::firstOrCreate(['identifier' => $identifier], ['name' => $name, 'is_active' => true])`.
3. Loads `database/migrations/` if present.
4. For `routes/api.php`: mounts under `$manifest['routes_prefix'] ?? "api/extensions/{$identifier}"` with **`['api', "ext.active:{$identifier}"]`** middleware. Disabling the extension in Control Plane blocks its API immediately without restarting containers.
5. For `routes/web.php`: attaches `['web', "ext.active:{$identifier}"]`.
6. For `listeners`: registers each binding with `Event::listen($eventName, $listenerClass)`.

> Note: The `cams` core extension is protected (`PROTECTED_EXTENSION`) and cannot be disabled or deleted via the API or UI.

### Example `routes/api.php`
```php
<?php

use Extensions\AuditAlert\Controllers\AlertController;
use Illuminate\Support\Facades\Route;

Route::middleware(['cams.auth'])->group(function () {
    Route::get('/', [AlertController::class, 'index']);
});

Route::middleware(['cams.auth', 'role:super_admin,admin'])->post('/trigger', [AlertController::class, 'trigger']);
```

### Mounting Built-In UI in Host Shell
Built-in extensions (`cams`, `notification-center`) are mapped in `SLOT_REGISTRY` inside [ExtensionSlot.jsx](../core/frontend-shell/src/core/ExtensionSlot.jsx). After adding or editing a core extension, rebuild:

```bash
npm run build:shell
docker compose up -d --build laravel-core
```

---

## 3. Type 2: Runtime UI Extension (No Shell Rebuild)

Attach dynamic UI widgets at runtime via **Control Plane → Extensions** (or `POST /api/core/admin/extensions`).

### Available Slots

| Slot | Render Location |
| :--- | :--- |
| `global-overlay` | Global overlay mounted in `App.jsx` (e.g., `GlobalLoginModal`, `ProfileModal`) |
| `header-right` | Right side of the `AdminLayout` top bar (e.g., `NotificationBell`) |
| `workspace-banner` | Full-width banner above main content in `AdminLayout` |

### Register via API
```http
POST /api/core/admin/extensions
Authorization: Bearer <super_admin_jwt>
Content-Type: application/json

{
  "identifier": "release-banner",
  "name": "Release Status Banner",
  "slot": "workspace-banner",
  "entry_url": "/modules/release-banner/widget.mjs"
}
```

Security constraints on `entry_url`:
- Validated by `isSafeModuleUrl()` — only local paths or origins listed in `ALLOWED_MODULE_ORIGINS` are accepted.
- Blocks `javascript:`, `data:`, and path traversal.

### Contract A: ESM Module (`.mjs` / `.js`)
[ExtensionSlot.jsx](../core/frontend-shell/src/core/ExtensionSlot.jsx) loads the module via `import(/* @vite-ignore */ entryUrl)` and calls `mod.mount(container, context)`. Any returned function runs as cleanup on unmount or extension disable:

```js
// modules/release-banner/public/widget.mjs
export function mount(container, { extension, CoreBridge, CoreAuth }) {
  const bar = document.createElement('div');
  bar.style.cssText = 'padding:8px 16px;border-bottom:1px solid #2a2d34;background:#16181c;color:#eceef2;font-size:12px;';

  const render = () => {
    const user = CoreAuth.getUser();
    bar.textContent = `[${extension.name}] Signed in: ${user ? user.email : 'guest'}`;
  };

  render();
  container.appendChild(bar);

  const onAuth = () => render();
  window.addEventListener('MODULAR_OS_AUTH_CHANGED', onAuth);
  const offEvent = CoreBridge.on('STARTER_MESSAGE_SENT', (payload) => {
    bar.textContent = `[${extension.name}] Event: ${payload?.message || ''}`;
  });

  // Cleanup when unmounted or disabled
  return () => {
    window.removeEventListener('MODULAR_OS_AUTH_CHANGED', onAuth);
    offEvent();
  };
}
```

Stage the widget via `npm run build:modules` (and ensure the owning module is registered active in `modules_registry` so it passes Nginx `auth_request`).

### Contract B: Sandboxed Iframe (`.html`)
Any `entry_url` not ending in `.js` / `.mjs` renders inside `<iframe sandbox="allow-scripts allow-forms allow-popups">`:
- `48px` height, `100%` width for `workspace-banner`.
- `30px` height, `120px` width for other slots.

## 4. Related Documentation

- [System Architecture](architecture.md)
- [Module Development](module-development.md)
- [Security & API Reference](security-and-api.md)
