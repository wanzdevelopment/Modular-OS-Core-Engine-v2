# Hướng dẫn tích hợp CAMS vào Module

**CAMS (Core Account Management System)** là extension định danh tập trung của ModularOS v2. Tài liệu này hướng dẫn tích hợp xác thực, phân quyền (RBAC) và quản lý phiên cho cả **Module BFF** lẫn **Module Frontend**.

## 1. Kiến trúc phiên v2 (HttpOnly Cookie + Rotating Refresh)

| Cookie | TTL mặc định | SameSite | Path | HttpOnly | Mục đích |
| :--- | :--- | :--- | :--- | :---: | :--- |
| `mos_access_token` | `900s` (15 phút, `JWT_TTL_SECONDS`) | `Lax` | `/` | Có | HS256 JWT chứa `sub`, `user_id`, `jti`, `iat`, `iat_ms`, `exp`, `iss`, `global_role` |
| `mos_refresh_token` | `604800s` (7 ngày, `REFRESH_TTL_SECONDS`) | `Strict` | `/api` | Có | Token opaque (`mosr_...`) lưu hash SHA-256 trong bảng `refresh_tokens` theo `family_id` |

Nguyên tắc quan trọng:
- **Zero `localStorage` JWT:** `CoreAuth.getToken()` luôn trả về `null`. Thông tin user chỉ giữ trong bộ nhớ (`CoreAuth.getUser()`).
- **CSRF defense-in-depth:** Mọi request thay đổi dữ liệu (`POST`, `PUT`, `PATCH`, `DELETE`) dùng cookie **bắt buộc** kèm header `X-Requested-With: XMLHttpRequest` (hoặc `Origin` nằm trong `CORS_ALLOWED_ORIGINS` / `APP_URL`).
- **Phát hiện tái sử dụng (Reuse Detection):** Gửi lại một refresh token đã xoay/thu hồi sẽ lập tức thu hồi cả `family_id` và **toàn bộ phiên đang mở** của user đó.
- **Thu hồi tức thời theo mili-giây (`iat_ms`):** Đổi mật khẩu, hạ quyền, khóa/xóa tài khoản hoặc reuse refresh token đều đẩy `cams:revoked_before:<user_id>` lên Redis và đá SSE stream đang mở ngay lập tức.

---

## 2. Tích hợp ở Module Backend / BFF (`/api/modules/<id>/*`)

### Trường hợp A: Module đặt `requires_auth: true` trong Registry
Khi trình duyệt hoặc client gọi `/api/modules/<module_id>/*`, `realtime-gateway` ([proxy.mjs](../core/realtime-gateway/src/proxy.mjs)) sẽ tự động:
1. **Xóa sạch** mọi header giả mạo bắt đầu bằng `x-modular-user-*` do client gửi lên.
2. Trích xuất token từ `Authorization: Bearer ...` hoặc cookie `mos_access_token`.
3. Kiểm tra CSRF (`X-Requested-With: XMLHttpRequest`) đối với request mutation qua cookie.
4. Xác minh chữ ký HS256, `iss`, `exp` và kiểm tra thu hồi trên Redis (`cams:revoked:<jti>`, `cams:revoked_before:<user_id>`).
5. Nếu không hợp lệ → trả thẳng `401` (hoặc `403` nếu lỗi CSRF).
6. Nếu hợp lệ → bơm 2 header tin cậy xuống BFF của bạn:
   - `x-modular-user-id`: ID người dùng (`sub` / `user_id`)
   - `x-modular-user-role`: vai trò toàn cục (`user` | `admin` | `super_admin`)

### Ví dụ xử lý danh tính & RBAC trong Node.js BFF
```js
import http from 'node:http';

function sendJson(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(data));
}

const server = http.createServer(async (req, res) => {
  // Đã được realtime-gateway xác thực và strip spoofed headers khi module.requires_auth = true
  const userId = req.headers['x-modular-user-id'];
  const userRole = req.headers['x-modular-user-role'];

  if (req.url === '/health' && req.method === 'GET') {
    return sendJson(res, 200, { status: 'ok' });
  }

  if (!userId) {
    return sendJson(res, 401, { success: false, message: 'Authentication required' });
  }

  // Kiểm tra RBAC cục bộ trong module
  if (req.url === '/admin/reports' && !['admin', 'super_admin'].includes(userRole)) {
    return sendJson(res, 403, { success: false, message: 'Admin role required' });
  }

  return sendJson(res, 200, { success: true, user_id: userId, role: userRole });
});

server.listen(4102, '0.0.0.0');
```

> **Cảnh báo bảo mật:** Không bao giờ mở port của `<module>-api` ra host/Internet. Chỉ nhận traffic đi qua `realtime-gateway` trong mạng Docker `modular-net`. Nếu module có `requires_auth = false`, `proxy.mjs` sẽ vẫn xóa `x-modular-user-*` giả nhưng **không** bơm danh tính.

### Khi BFF publish sự kiện cho module `requires_auth = true`
`GatekeeperMiddleware` yêu cầu thêm header `Authorization: Bearer <user_jwt>` khi `module.requires_auth = true`. Truyền nó vào `publishEvent()`:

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

## 3. Tích hợp ở Module Frontend

### Trường hợp 1: `web-component` hoặc `federation` (cùng origin với Host Shell)
Có thể dùng trực tiếp `CoreAuth` từ `@modular-os/bridge` và gọi BFF bằng `credentials: 'include'`:

```js
import { CoreAuth } from '@modular-os/bridge';

// Đọc user hiện tại trong bộ nhớ (không có localStorage)
const user = CoreAuth.getUser();

// Lắng nghe khi đăng nhập / đăng xuất / cập nhật hồ sơ
window.addEventListener('MODULAR_OS_AUTH_CHANGED', (e) => {
  const nextUser = e.detail?.user || CoreAuth.getUser();
  console.log('Auth changed:', nextUser);
});

// Gọi API BFF có bảo vệ CSRF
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
    // refreshSession() tự deduplicate để tránh kích hoạt nhầm reuse detection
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

### Trường hợp 2: Sandboxed `iframe`
`UniversalModuleLoader` gắn iframe với `sandbox="allow-scripts allow-forms allow-popups"` (không có `allow-same-origin`). Hệ quả kỹ thuật quan trọng:
- Origin bên trong iframe là **`null` (opaque origin)** — trình duyệt sẽ **không** tự đính kèm cookie `SameSite=Lax`/`Strict` khi fetch từ bên trong iframe.
- Vì vậy, `iframe` phù hợp cho module **public** hoặc module giao tiếp qua BFF không cần cookie phiên của Host Shell. Nếu cần gọi API có xác thực cookie người dùng, hãy dùng kiểu mount **`federation`** hoặc **`web-component`**.
- Để mở hộp thoại đăng nhập CAMS của Host Shell từ bên trong iframe:

```js
window.parent.postMessage({ type: 'MODULAR_OS_REQUIRE_LOGIN' }, '*');
```

> Lưu ý: `UniversalModuleLoader` kiểm tra chặt `event.source === iframeRef.current?.contentWindow` trước khi chuyển tiếp yêu cầu mở modal đăng nhập.

---

## 4. API & CustomEvent tham chiếu của CAMS

### HTTP Endpoints (prefix `/api/core/extensions/cams`)

| Method | Path | Auth | Rate limit bucket | Mô tả |
| :--- | :--- | :---: | :--- | :--- |
| `POST` | `/login` | Không | `cams-login` (`10/phút`, Nginx `20/phút`) | Đăng nhập, trả JSON `{ success, token, expires_in, user }` và gắn 2 HttpOnly cookie |
| `POST` | `/refresh` | Refresh cookie + CSRF | `cams-refresh` (`30/phút`, Nginx `20/phút`) | Xoay vòng refresh token + cấp access cookie mới; reuse → thu hồi cả family + user |
| `GET` | `/me` | `cams.auth` | `api_limit` | Lấy thông tin user đang đăng nhập (kèm `status`) |
| `POST` | `/logout` | `cams.auth` | `api_limit` | Thu hồi `jti` + family refresh token, đá SSE stream, xóa cookie |
| `POST` | `/profile/update` | `cams.auth` + CSRF | `api_limit` | Cập nhật `displayName` (`max:100`) và `avatar` (`url:http,https` hoặc `null` để xóa), phát `USER_PROFILE_UPDATED` |
| `POST` | `/password` | `cams.auth` + CSRF | `cams-password` (`10/phút`) | Kiểm tra `current_password`, đổi `new_password` (`min:10, confirmed`), thu hồi toàn bộ phiên cũ và cấp lại cookie mới |

### Browser CustomEvents (`window`)

| Tên event | Payload `detail` | Ý nghĩa |
| :--- | :--- | :--- |
| `MODULAR_OS_AUTH_CHANGED` | `{ user: UserProfile \| null }` | Phát mỗi khi đăng nhập, đăng xuất, refresh hoặc cập nhật hồ sơ |
| `MODULAR_OS_REQUIRE_LOGIN` | `{ action, redirectUrl, timestamp }` | Mở `GlobalLoginModal` |
| `MODULAR_OS_OPEN_PROFILE` | — | Mở `ProfileModal` (đổi tên, avatar URL, mật khẩu) |

## 5. Tài liệu liên quan

- [Phát triển Module](module-development.md)
- [Bảo mật & API Reference](security-and-api.md)
- [Vận hành & Triển khai Production](operations-and-deployment.md)
