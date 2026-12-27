# Kiến trúc hệ thống — ModularOS v2

## 1. Cấu trúc dịch vụ (Service Topology)

| Service | Công nghệ | Cổng nội bộ | Host bind (dev) | Vai trò |
| :--- | :--- | :---: | :--- | :--- |
| `caddy` *(chỉ prod)* | `caddy:2-alpine` | `80`, `443` | `0.0.0.0:80/443` | Reverse proxy TLS tự động (Let's Encrypt), thêm HSTS, ẩn header `Server` |
| `nginx-proxy` | `nginx:alpine` | `80` | `80` *(dev)* / tắt *(prod)* | Cổng API/static chung, gzip, CSP, rate limit, `auth_request` bảo vệ `/modules/*` |
| `laravel-core` | PHP 8.4 + Laravel 12 + Octane (RoadRunner) + `phpredis` | `8000` | `127.0.0.1:8000` | Microkernel: Registry, Gatekeeper HMAC, Event Bus, CAMS, RBAC, Site Settings, Audit |
| `realtime-gateway` | Node.js 22 (zero-dep) | `8081` | nội bộ | SSE fan-out (`GET /events/stream`), dynamic BFF proxy (`/api/modules/*`), cổng static `GET /internal/module-access` |
| `mysql` | MySQL 8.0 | `3306` | `127.0.0.1:3307` | Lưu `users`, `refresh_tokens`, `modules_registry`, `extensions_registry`, `site_settings`, `user_notifications`, `audit_logs` |
| `redis-broker` | Redis 7 (`--appendonly yes`, `--requirepass`) | `6379` | `127.0.0.1:6379` | Event Bus Pub/Sub, thu hồi phiên, SSE tickets, chống replay nonce, route/access cache |
| `<module>-api` | Bất kỳ (mẫu: Node.js 22 zero-dep) | tùy module | nội bộ | Backend-For-Frontend giữ `MODULE_SECRET` và ký HMAC khi publish sự kiện |

## 2. Nguyên tắc cốt lõi

### Anti-Mesh Event Bus
- Module **không bao giờ** gọi HTTP trực tiếp sang module khác.
- Khi cần phát sự kiện: Module Frontend → Module BFF (`/api/modules/<id>/*`) → `POST http://laravel-core:8000/api/event-bus/publish` (ký HMAC + Timestamp + Nonce) → Redis Pub/Sub (`modular_os_events`) → `realtime-gateway` lọc theo `scope` → SSE về trình duyệt.

### Zero-Trust & Fail-Closed
- Khách chưa đăng nhập **không** thấy module `requires_auth = true`, **không** thấy URL nội bộ hay telemetry.
- `/admin/*` luôn chặn cứng ở [AdminLayout.jsx](../core/frontend-shell/src/layouts/AdminLayout.jsx): chỉ `globalRole === 'super_admin'` mới mount được sidebar, Control Plane và `<Outlet />`.
- API `/api/admin/*` luôn kiểm tra cả `cams.auth` lẫn `role:super_admin`.

## 3. Luồng định tuyến giao diện & `/api/core/bootstrap`

### Thứ tự khởi động Host Shell
Trong [BootstrapContext.jsx](../core/frontend-shell/src/core/BootstrapContext.jsx):
1. Gọi `CoreAuth.syncSession('/api/core')` **trước** (gọi `GET /extensions/cams/me`, nếu `401` thì thử `POST /extensions/cams/refresh` đúng 1 lần).
2. Gọi `GET /api/core/bootstrap` để lấy `modules`, `default_home`, `extensions`, `site`.
3. Lắng nghe `MODULAR_OS_AUTH_CHANGED` (chỉ sau lần khởi tạo đầu) để tải lại `/bootstrap` ngay khi đăng nhập/đăng xuất.

### Khác biệt payload `GET /api/core/bootstrap`

| Trường | Khách (chưa đăng nhập) | Đã đăng nhập |
| :--- | :--- | :--- |
| `modules` | Chỉ module `is_active = true` **và** `requires_auth = false` | Tất cả module `is_active = true` |
| `default_home` | Nếu private: chỉ trả `{ id, module_id, name, requires_auth: true, is_default_home: true }` (tước `remote_entry_url`, `frontend_type`) | Trả đầy đủ |
| `extensions` | Loại bỏ `notification-center` (vẫn giữ `cams` và runtime extension) | Tất cả extension đang bật |
| `site.public_nav` | Lọc chỉ giữ các `module_id` có mặt trong `modules` trả về | Đầy đủ |

### Hành vi các đường dẫn trên Host Shell

| Đường dẫn | Khi khách truy cập | Khi `super_admin` truy cập |
| :--- | :--- | :--- |
| `/` (chưa đặt Default Home) | Màn hình bảo trì độc lập (`Hệ thống đang bảo trì`, **không** top nav, **không** danh sách module, **không** nút Sign In) | Như trên + ghi chú chưa chọn Default Home & nút `Control Plane` |
| `/` (có Default Home) | `DelegatedModuleLayout` (nếu bật `maintenance_mode` thì hiện bảo trì không nút Sign In) | `DelegatedModuleLayout` (luôn truy cập được, có nút `Control Plane`) |
| `/m/:moduleId` | `PublicLayout` tối giản (ẩn sidebar admin & thanh metadata kỹ thuật `module_id`, `frontend_type`, `remote_entry_url`) | `PublicLayout` kèm thanh metadata kỹ thuật và nút `Hub` / `Registry` |
| `/admin`, `/admin/hub`, `/admin/registry` | Chỉ hiện form đăng nhập độc lập `AdminAccessGate` (tài khoản thường thấy trang `403`) | Toàn bộ Control Plane & Portal Hub |

## 4. Schema khóa Redis

| Tiền tố / Kênh | Kiểu | Nội dung | Nơi ghi / đọc |
| :--- | :--- | :--- | :--- |
| `module:backend:<module_id>` | String (JSON) | `{ "url": "http://...", "requires_auth": bool }` | Ghi: `ModuleRegistry::syncBackendRoute` · Đọc: `realtime-gateway/src/proxy.mjs` |
| `module:access:<module_id>` | String (JSON) | `{ "active": bool, "requires_auth": bool }` | Ghi: `ModuleRegistry::syncBackendRoute` · Đọc: `realtime-gateway` (`/internal/module-access`) |
| `sse:ticket:<hex>` | String (JSON, TTL `30s`) | Claims user + `jti` + `iat_ms` | Ghi: `EventBusController::issueSseTicket` · Đọc & xóa nguyên tử (`GETDEL`): `realtime-gateway` |
| `cams:revoked:<jti>` | String (`"1"`, TTL còn lại của JWT) | Danh sách JWT `jti` đã logout | Ghi: `JwtTokenService::revoke` · Đọc: Kernel & `realtime-gateway` |
| `cams:revoked_before:<user_id>` | String (epoch ms, TTL ≥ access TTL) | Thu hồi tức thời toàn bộ phiên của user (đổi mật khẩu, hạ quyền, khóa, phát hiện reuse refresh token) | Ghi: `JwtTokenService::revokeAllForUser` · Đọc: Kernel & `realtime-gateway` |
| `gatekeeper:nonce:<module_id>:<nonce>` | Cache (`"1"`, TTL `180s`) | Chống replay attack cho M2M HMAC | `GatekeeperMiddleware` (`Cache::add` sau khi verify chữ ký) |
| `modular_os_events` | Pub/Sub channel | Event JSON `{ id, event, source_module, scope, target_user_id, payload, timestamp }` | Ghi: `EventBusService` · Đọc: `realtime-gateway` |
| `modular_os_auth_revocations` | Pub/Sub channel | `{ jti, exp }` hoặc `{ user_id, revoked_before }` để đá SSE stream đang mở ngay lập tức | Ghi: `JwtTokenService` · Đọc: `realtime-gateway` |

## 5. Tài liệu liên quan

- [Phát triển Module](module-development.md)
- [Phát triển Extension](extension-development.md)
- [Tích hợp CAMS vào Module](cams-integration.md)
- [Bảo mật & API Reference](security-and-api.md)
