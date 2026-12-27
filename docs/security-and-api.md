# Bảo mật, Event Bus & API Reference

## 1. Mô hình phòng thủ nhiều lớp (Defense-in-Depth)

| Lớp | Cơ chế thực thi |
| :--- | :--- |
| Edge TLS (Production) | Caddy auto-TLS, `Strict-Transport-Security: max-age=31536000; includeSubDomains`, ẩn header `Server` |
| Nginx Gateway | `server_tokens off`, gzip, `X-Content-Type-Options: nosniff`, `X-Frame-Options: SAMEORIGIN`, `Referrer-Policy`, CSP (`script-src 'self'`, `object-src 'none'`), giới hạn body (`16k` auth/ticket, `256k` API), rate limit riêng cho `api_limit` (`30r/s`), `auth_limit` (`20r/m`), `ticket_limit` (`10r/m`) |
| Static Bundle Gate | `auth_request /_internal/module-access` fail-closed cho mọi `/modules/*` (không đăng ký/bị tắt → `403`, private thiếu/revoked token → `401`) |
| Dynamic BFF Proxy | Strip `x-modular-user-*` giả, verify JWT + Redis revocation, CSRF check khi mutation qua cookie |
| CAMS Auth | HttpOnly cookie `SameSite=Lax`/`Strict`, rotating refresh token SHA-256 + reuse detection, thu hồi tức thời theo mili-giây (`iat_ms`), tách riêng throttle bucket (`cams-login`, `cams-refresh`, `cams-password`) |
| M2M Gatekeeper | Canonical `HMAC-SHA256`, `X-Timestamp` (skew mặc định `60s`), `X-Nonce` (TTL `180s`, lưu **sau** khi verify chữ ký), Event ACL, cấm reserved prefixes |
| SSRF Guard | Kiểm tra `backend_url`/`health_url` theo `ALLOWED_BACKEND_HOSTS` (mặc định `*-api`), chặn host nội bộ, phân giải DNS & chặn IP private/metadata, `withoutRedirecting()`, giới hạn phản hồi probe |

---

## 2. Chuẩn ký M2M HMAC-SHA256 (`GatekeeperMiddleware`)

Mọi request tới `POST /api/core/event-bus/publish` phải gửi đủ 4 header:

| Header | Định dạng |
| :--- | :--- |
| `X-Module-ID` | `module_id` đang active trong `modules_registry` |
| `X-Timestamp` | Epoch giây hoặc mili-giây (độ lệch tối đa `GATEKEEPER_TIMESTAMP_SKEW`, mặc định `60s`) |
| `X-Nonce` | Regex `/^[A-Za-z0-9_\-]{8,128}$/`, duy nhất trong cửa sổ `GATEKEEPER_NONCE_TTL` (`180s`) |
| `X-HMAC-Signature` | `hex(HMAC_SHA256(canonicalString, moduleSecret))` |

Chuỗi canonical:
```text
<UPPER_HTTP_METHOD>\n/<path_without_leading_slash>\n<X-Timestamp>\n<X-Nonce>\n<raw_body>
```
Ví dụ cho `publish`:
```text
POST\n/api/event-bus/publish\n1735267200000\n550e8400-e29b-41d4-a716-446655440000\n{"event":"PING","payload":{},"scope":"public"}
```

*(Khuyến nghị dùng trực tiếp `publishEvent()` hoặc `signGatewayRequest()` từ `@modular-os/bridge/server` thay vì tự ghép chuỗi.)*

---

## 3. Luồng SSE Single-Use Ticket

1. Trình duyệt đã đăng nhập gọi `POST /api/core/events/ticket` (cookie + `X-Requested-With: XMLHttpRequest`).
2. Kernel sinh ticket hex 48 ký tự (`bin2hex(random_bytes(24))`), lưu claims vào Redis `sse:ticket:<ticket>` với TTL `SSE_TICKET_TTL_SECONDS` (mặc định `30s`).
3. Trình duyệt mở `GET /api/core/events/stream?ticket=<ticket>`.
4. `realtime-gateway` tiêu thụ ticket nguyên tử bằng **`GETDEL`**, kiểm tra thu hồi (`cams:revoked:*`, `cams:revoked_before:*`) rồi mở stream. Ticket dùng lại → `401`.
5. **JWT không bao giờ xuất hiện trong query string** (`?token=...` luôn bị từ chối `401`).
6. Khi logout/thu hồi, gateway phát `event: session_revoked` rồi đóng kết nối; `CoreBridge` ngừng reconnect ngay.

---

## 4. Bảng REST API đầy đủ

Tất cả path bên dưới được gọi từ bên ngoài qua prefix `/api/core` (vd: `/api/core/bootstrap`).

### Public & Discovery

| Method | Path | Auth | Mô tả |
| :--- | :--- | :---: | :--- |
| `GET` | `/health` | Không / Admin | Khách chỉ nhận `{ status }`; `admin`/`super_admin` nhận thêm `checks` (`php_version`, `database`, `redis`, `timestamp`) |
| `GET` | `/bootstrap` | Không / User | Trả `modules`, `default_home`, `extensions`, `site` (lọc dữ liệu private nếu là khách) |
| `POST` | `/events/ticket` | `cams.auth` | Cấp single-use ticket mở SSE stream |

### Event Bus & Module BFF Proxy

| Method | Path | Auth | Mô tả |
| :--- | :--- | :---: | :--- |
| `POST` | `/event-bus/publish` | Gatekeeper HMAC (+ JWT nếu `requires_auth`) | Đẩy event vào Redis Pub/Sub với Event ACL |
| `GET` | `/api/core/events/stream?ticket=...` | Ticket (hoặc Bearer header) | SSE stream realtime |
| `*` | `/api/modules/<id>/*` | Tùy `requires_auth` | Dynamic reverse proxy vào backend module |

### Notification Center (`/extensions/notifications`)

| Method | Path | Auth | Mô tả |
| :--- | :--- | :---: | :--- |
| `GET` | `/` | `cams.auth` | Lấy danh sách thông báo của user hiện tại & `unread_count` |
| `POST` | `/read-all` | `cams.auth` | Đánh dấu toàn bộ thông báo của user là đã đọc |
| `POST` | `/{id}/read` | `cams.auth` | Đánh dấu 1 thông báo đã đọc (có IDOR guard theo `user_id`) |
| `POST` | `/send` | `cams.auth`, `role:super_admin,admin` | Gửi thông báo cho user cụ thể hoặc broadcast |

### CAMS (`/extensions/cams`)
Xem bảng đầy đủ ở [Tích hợp CAMS vào Module](cams-integration.md#4-api--customevent-tham-chiếu-của-cams).

### Admin Control Plane (`/admin`, bắt buộc `cams.auth` + `role:super_admin`)

| Nhóm | Method & Path | Mô tả |
| :--- | :--- | :--- |
| Modules | `GET /admin/modules` | Liệt kê module (ẩn `secret_key_encrypted`, chỉ trả `secret_key_preview` + `has_secret`) |
| | `POST /admin/modules` | Tạo module mới, trả `issued_secret` 1 lần |
| | `POST /admin/modules/import-manifest` | Upsert module từ `manifest.json` (tạo mới trả `issued_secret`, cập nhật không lộ/xoay secret) |
| | `GET /admin/modules/health` | Probe sức khỏe & đo latency (`latency_ms`) các module có `health_url` |
| | `PUT /admin/modules/{id}` | Cập nhật metadata, `allowed_events`, `allowed_scopes`, `backend_url`, `health_url` |
| | `PUT /admin/modules/{id}/toggle` | Bật/tắt module (đồng bộ Redis ngay) |
| | `PUT /admin/modules/{id}/set-home` / `unset-home` | Đặt/gỡ module trang chủ `/` |
| | `POST /admin/modules/{id}/rotate-secret` | Xoay HMAC secret mới |
| | `DELETE /admin/modules/{id}` | Xóa module và xóa route/access key trên Redis |
| Extensions | `GET /admin/extensions` | Liệt kê extension |
| | `POST /admin/extensions` | Đăng ký runtime UI extension (`slot`, `entry_url`) |
| | `PUT /admin/extensions/{id}/toggle` | Bật/tắt extension (`cams` được bảo vệ) |
| | `DELETE /admin/extensions/{id}` | Xóa extension (`cams` được bảo vệ) |
| Users & RBAC | `GET /admin/users` | Liệt kê tài khoản |
| | `POST /admin/users` | Tạo tài khoản (`global_role`: `user`/`admin`/`super_admin`; `status`: `active`/`inactive`/`banned`) |
| | `PUT /admin/users/{id}` | Cập nhật tài khoản (chống self-lockout & last-super-admin; tự thu hồi phiên khi đổi role/status/password) |
| | `DELETE /admin/users/{id}` | Xóa tài khoản và thu hồi mọi phiên |
| Site | `GET /admin/site-settings` · `PUT /admin/site-settings` | Cấu hình `site_name`, `site_tagline`, `maintenance_mode`, `public_nav` |
| Observability | `GET /admin/event-bus/logs` | Nhật ký event bus gần nhất |
| | `GET /admin/audit-logs` | Nhật ký thao tác quản trị (MySQL) |

## 5. Mã lỗi chuẩn thường gặp

| `error_code` | HTTP | Ý nghĩa |
| :--- | :---: | :--- |
| `AUTH_TOKEN_REQUIRED` | `401` | Thiếu Bearer token hoặc cookie `mos_access_token` |
| `INVALID_OR_REVOKED_TOKEN` | `401` | JWT sai, hết hạn, đã logout hoặc tài khoản bị thu hồi phiên |
| `INVALID_REFRESH_TOKEN` | `401` | Refresh token thiếu, hết hạn, đã xoay hoặc bị thu hồi |
| `CSRF_CHECK_FAILED` | `403` | Mutation dùng cookie nhưng thiếu `X-Requested-With: XMLHttpRequest` và `Origin` không hợp lệ |
| `INSUFFICIENT_ROLE` | `403` | Tài khoản không đủ quyền `role` |
| `MISSING_MODULE_ID` / `INVALID_HMAC_SIGNATURE` / `REPLAY_ATTACK_DETECTED` / `REPLAY_NONCE_DETECTED` | `403` | Yêu cầu M2M thất bại kiểm tra Gatekeeper |
| `RESERVED_CORE_EVENT` / `EVENT_NOT_ALLOWED` / `SCOPE_NOT_ALLOWED` | `403` | Vi phạm ACL Event Bus |
| `PROTECTED_EXTENSION` | `422` | Cố tình tắt hoặc xóa extension lõi `cams` |
| `SELF_LOCKOUT_PREVENTED` / `LAST_SUPER_ADMIN` | `422` | Bảo vệ không cho tự khóa hoặc xóa `super_admin` cuối cùng |
| `MODULE_BACKEND_NOT_FOUND` / `MODULE_BACKEND_UNAVAILABLE` / `MODULE_BACKEND_TIMEOUT` | `404` / `502` / `504` | Lỗi định tuyến hoặc kết nối tới BFF của module |
