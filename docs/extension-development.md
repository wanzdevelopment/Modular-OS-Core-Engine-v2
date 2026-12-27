# Hướng dẫn phát triển Extension

## 1. Phân biệt Extension và Module

| Tiêu chí | Module | Extension |
| :--- | :--- | :--- |
| Mục đích | Tính năng nghiệp vụ độc lập (Blog, CRM, Dashboard...) | Mở rộng năng lực lõi/khung Shell (Auth, Notifications, Banner toàn hệ thống...) |
| Vị trí | `modules/<id>/` | `core/extensions/<id>/` (Kernel) hoặc URL ESM/iframe (Runtime UI) |
| Lifecycle backend | Chạy container/BFF riêng, ký HMAC qua Gatekeeper | Tự động nạp trực tiếp vào Laravel Kernel qua `ExtensionServiceProvider` |
| Bật/tắt | `modules_registry.is_active` | `extensions_registry.is_active` (áp dụng live qua middleware `ext.active:<id>`) |
| Giao tiếp | Anti-Mesh qua Event Bus | Truy cập trực tiếp service Kernel / `ExtensionSlot` của Host Shell |

Có **2 loại Extension** trong ModularOS v2.

---

## 2. Loại 1: Core Kernel Extension (`core/extensions/<id>/`)

Được tự động phát hiện và nạp khi Laravel khởi động bởi [ExtensionServiceProvider.php](../core/kernel/app/Providers/ExtensionServiceProvider.php).

### Cấu trúc thư mục chuẩn
```text
core/extensions/my-ext/
├── extension.json                 # Bắt buộc — manifest để auto-discover
├── database/migrations/           # Tùy chọn — tự động load bởi loadMigrationsFrom()
├── routes/
│   ├── api.php                    # Tùy chọn — prefix mặc định: api/extensions/<id>
│   └── web.php                    # Tùy chọn — middleware: ['web', 'ext.active:<id>']
├── src/Controllers/               # Controller PHP
└── frontend/                      # Component React gắn vào ExtensionSlot
```

### `extension.json`
Mẫu thực tế (tham khảo [cams/extension.json](../core/extensions/cams/extension.json)):

```json
{
  "identifier": "audit-alert",
  "name": "Audit Alert Extension",
  "version": "1.0.0",
  "description": "Gửi cảnh báo khi phát hiện sự kiện quan trọng.",
  "author": "Core Team",
  "routes_prefix": "api/extensions/audit-alert",
  "listeners": {
    "App\\Events\\SomeKernelEvent": "Extensions\\AuditAlert\\Listeners\\HandleEvent"
  },
  "enabled": true
}
```

### Hành vi của `ExtensionServiceProvider`
1. Tự động `ExtensionRegistry::firstOrCreate(['identifier' => $identifier], ['name' => $name, 'is_active' => true])`.
2. Tự nạp thư mục `database/migrations/`.
3. Nếu có `routes/api.php`: gắn prefix `$manifest['routes_prefix'] ?? "api/extensions/{$identifier}"` và middleware **`['api', "ext.active:{$identifier}"]`**. Khi admin tắt extension trong Control Plane, mọi API của extension đó lập tức bị chặn mà không cần restart container.
4. Nếu có `routes/web.php`: gắn middleware `['web', "ext.active:{$identifier}"]`.
5. Nếu khai báo `listeners`: đăng ký `Event::listen($eventName, $listenerClass)`.

> Lưu ý: Extension `cams` được đánh dấu bảo vệ (`PROTECTED_EXTENSION`) — không thể tắt hoặc xóa qua API quản trị lẫn UI.

### Ví dụ `routes/api.php`
```php
<?php

use Extensions\AuditAlert\Controllers\AlertController;
use Illuminate\Support\Facades\Route;

Route::middleware(['cams.auth'])->group(function () {
    Route::get('/', [AlertController::class, 'index']);
});

Route::middleware(['cams.auth', 'role:super_admin,admin'])->post('/trigger', [AlertController::class, 'trigger']);
```

### Gắn UI tích hợp sẵn vào Host Shell
Các built-in extension hiện tại (`cams`, `notification-center`) được khai báo trong `SLOT_REGISTRY` của [ExtensionSlot.jsx](../core/frontend-shell/src/core/ExtensionSlot.jsx). Sau khi thêm hoặc sửa extension lõi trong `core/extensions/`, rebuild lại `laravel-core` (và `frontend-shell` nếu sửa UI):

```bash
npm run build:shell
docker compose up -d --build laravel-core
```

---

## 3. Loại 2: Runtime UI Extension (không cần rebuild Host Shell)

Cho phép gắn widget giao diện động ngay khi hệ thống đang chạy thông qua **Control Plane → Extensions** (hoặc `POST /api/core/admin/extensions`).

### Các slot hiện có

| Slot | Vị trí hiển thị |
| :--- | :--- |
| `global-overlay` | Overlay toàn cục trong `App.jsx` (ví dụ: `GlobalLoginModal`, `ProfileModal`) |
| `header-right` | Phía bên phải thanh top bar của `AdminLayout` (ví dụ: `NotificationBell`) |
| `workspace-banner` | Banner phía trên nội dung chính trong `AdminLayout` |

### Đăng ký qua API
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

Ràng buộc bảo mật cho `entry_url`:
- Phải qua kiểm tra `isSafeModuleUrl()` — chỉ chấp nhận đường dẫn cục bộ hoặc origin nằm trong `ALLOWED_MODULE_ORIGINS`.
- Không được dùng `javascript:`, `data:`, hay path traversal.

### Contract A: ESM Module (`.mjs` / `.js`)
[ExtensionSlot.jsx](../core/frontend-shell/src/core/ExtensionSlot.jsx) sẽ `import(/* @vite-ignore */ entryUrl)` và gọi `mod.mount(container, context)`. Hàm trả về (nếu có) được dùng làm cleanup khi unmount hoặc khi extension bị tắt:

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

  // Cleanup khi unmount hoặc tắt extension
  return () => {
    window.removeEventListener('MODULAR_OS_AUTH_CHANGED', onAuth);
    offEvent();
  };
}
```

Stage widget vào Nginx bằng `npm run build:modules` (và đảm bảo module chứa nó đã được đăng ký active trong `modules_registry` để qua cổng `auth_request`).

### Contract B: Sandboxed Iframe (`.html`)
Nếu `entry_url` không kết thúc bằng `.js` / `.mjs`, `ExtensionSlot` sẽ mount bằng `<iframe sandbox="allow-scripts allow-forms allow-popups">`:
- Cao `48px`, rộng `100%` cho `workspace-banner`.
- Cao `30px`, rộng `120px` cho các slot khác.

## 4. Tài liệu liên quan

- [Kiến trúc hệ thống](architecture.md)
- [Phát triển Module](module-development.md)
- [Bảo mật & API Reference](security-and-api.md)
