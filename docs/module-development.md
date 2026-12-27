# Hướng dẫn phát triển Module (Plug-and-Play)

Module là các ứng dụng nghiệp vụ độc lập (Blog, Cửa hàng, CRM, Dashboard...) gắn vào ModularOS v2 qua registry và giao tiếp với phần còn lại của hệ thống bằng Event Bus.

## 1. Quy trình tạo & gắn module mới

### Bước 1: Scaffold bằng CLI
```bash
# Module tĩnh (chỉ frontend)
npm run create:module -- my-notes

# Module fullstack (frontend + backend BFF giữ secret ký HMAC)
npm run create:module -- my-billing --with-bff --port 4102

# Tùy chọn kiểu mount và tên hiển thị
npm run create:module -- my-widget --type web-component --name "My Widget"
```

Các kiểu `--type` hợp lệ:
- `iframe` *(mặc định)* — cô lập tối đa trong `<iframe sandbox="allow-scripts allow-forms allow-popups" referrerpolicy="no-referrer">`.
- `web-component` — nạp `<script>` và mount custom element `<modular-${module_id} data-module-id="${module_id}">`.
- `federation` — dynamic ESM `import(remote_entry_url)` và render default export React component với props `{ bridge: CoreBridge, auth: CoreAuth }`.

### Bước 2: Stage frontend bundle (0-config)
```bash
npm run build:modules
```
[build-modules.mjs](../scripts/build-modules.mjs) tự động quét mọi thư mục con hợp lệ (`/^[a-z0-9][a-z0-9\-_]*$/`) trong `modules/`:
- Nếu có `modules/<dir>/frontend/package.json`: chạy `npm run build` trong `frontend/` và copy `frontend/dist` → `dist/modules/<module_id>`.
- Nếu không có `frontend/package.json` nhưng có `modules/<dir>/public`: copy thẳng `public/` → `dist/modules/<module_id>`.
- `docker-compose.yml` mount sẵn `./dist/modules:/usr/share/nginx/html/modules:ro`, vì vậy **không cần sửa Nginx hay `docker-compose.yml`** cho phần static frontend.

### Bước 3: Thêm service BFF *(chỉ khi dùng `--with-bff`)*
Thêm service `<module_id>-api` vào `docker-compose.yml` (hoặc file override riêng):

```yaml
my-billing-api:
  build:
    context: .
    dockerfile: modules/my-billing/server/Dockerfile
  container_name: modular-my-billing-api
  restart: unless-stopped
  environment:
    PORT: 4102
    MODULE_ID: my-billing
    MODULE_SECRET: ${MY_BILLING_SECRET:?Set MY_BILLING_SECRET in .env}
    GATEWAY_URL: http://laravel-core:8000/api
  depends_on:
    - laravel-core
  networks:
    - modular-net
```

> Lưu ý: Tên hostname service nên kết thúc bằng `-api` để khớp mẫu mặc định `ALLOWED_BACKEND_HOSTS=*-api` (chống SSRF). Không cần thêm route vào `nginx.conf`.

### Bước 4: Đăng ký bằng `Import Manifest`
1. Mở `/admin/registry?tab=modules` → **Import Manifest**.
2. Dán hoặc tải file `modules/<id>/manifest.json`.
3. Lưu **`issued_secret`** (chỉ hiển thị duy nhất 1 lần khi tạo mới) vào `.env` của BFF. Re-import cùng `module_id` sẽ cập nhật metadata mà **không** xoay/lộ secret cũ.
4. Nếu muốn làm trang chủ `/`, bấm **Set Home** trên dòng module đó. Nếu muốn gắn lên thanh điều hướng public của module khác, cấu hình trong **Control Plane → Site**.

## 2. Schema `manifest.json`

Ví dụ thực tế từ [modules/starter-emitter/manifest.json](../modules/starter-emitter/manifest.json):

```json
{
  "module_id": "starter-emitter",
  "name": "Starter Emitter (BFF + HMAC)",
  "version": "2.0.0",
  "frontend_type": "iframe",
  "remote_entry_url": "/modules/starter-emitter/index.html",
  "backend_url": "http://starter-emitter-api:4101",
  "health_url": "http://starter-emitter-api:4101/health",
  "api_prefix": "/api/modules/starter-emitter",
  "requires_auth": false,
  "events": {
    "emits": ["STARTER_MESSAGE_SENT"],
    "subscribes": []
  },
  "description": "Demo emitter module"
}
```

| Trường | Bắt buộc | Ghi chú |
| :--- | :---: | :--- |
| `module_id` | Có | Pattern `/^[a-z0-9][a-z0-9\-_]*$/`, duy nhất |
| `name` | Có | Tên hiển thị |
| `frontend_type` | Không | `iframe` (mặc định), `web-component`, `federation` |
| `remote_entry_url` | Có | Đường dẫn cục bộ (`/modules/...`) hoặc origin nằm trong `ALLOWED_MODULE_ORIGINS` (chặn `javascript:`, traversal) |
| `backend_url` | Không | URL nội bộ HTTP/HTTPS cho dynamic proxy `/api/modules/<id>/*`. Phải qua guard SSRF (`ALLOWED_BACKEND_HOSTS`, chặn `localhost`, `mysql`, `redis-broker`, `laravel-core`, `realtime-gateway`, `nginx-proxy` và IP private/metadata) |
| `health_url` | Không | Endpoint cho Control Plane đo sức khỏe & latency (`GET /api/core/admin/modules/health`), phải trả `2xx` |
| `requires_auth` | Không | `true` = ẩn khỏi khách ở `/api/bootstrap`, chặn static bundle (`auth_request`), chặn BFF proxy (`proxy.mjs`), yêu cầu JWT ở Gatekeeper |
| `events.emits` | Không | Được map sang `allowed_events` (whitelist). Bỏ trống = không hạn chế namespace ngoài reserved; `[]` = cấm publish |

## 3. Phát sự kiện từ BFF bằng `@modular-os/bridge/server`

Không bao giờ để `MODULE_SECRET` ở frontend. Hãy gọi `publishEvent()` từ server/BFF:

```js
import { publishEvent } from '@modular-os/bridge/server';

const result = await publishEvent({
  gatewayUrl: process.env.GATEWAY_URL || 'http://laravel-core:8000/api',
  moduleId: process.env.MODULE_ID,
  moduleSecret: process.env.MODULE_SECRET,
  event: 'MY_BILLING_INVOICE_PAID',
  payload: { invoice_id: 1024, amount: 500000 },
  scope: 'public', // 'public' | 'user' | 'admin'
  // targetUserId: 42, // chỉ dùng khi scope = 'user'
  // bearerToken: userJwt, // bắt buộc nếu module có requires_auth = true
});
```

Nếu gọi endpoint khác cần tự ký HMAC, dùng `signGatewayRequest()` từ `@modular-os/bridge/server`:

```js
import { signGatewayRequest } from '@modular-os/bridge/server';

const { timestamp, nonce, signature } = signGatewayRequest({
  method: 'POST',
  path: '/api/event-bus/publish',
  body: rawJsonBody,
  secret: process.env.MODULE_SECRET,
});
```

### Quy tắc Event ACL & Reserved Namespace
- Các tiền tố sau bị **cấm** tuyệt đối đối với module (chỉ Kernel/Extension nội bộ được phép dùng): `MODULE_`, `EXTENSION_`, `USER_`, `CORE_`, `SYSTEM_`.
- `allowed_events`: hỗ trợ khớp chính xác (`DEMO_PING`), wildcard cuối (`DEMO_*`), hoặc `*`.
- `allowed_scopes`: mặc định chỉ cho phép `['public']`. Nếu cần phát `user` hoặc `admin`, cập nhật `allowed_scopes` trong Registry qua API quản trị (`PUT /api/core/admin/modules/{id}`).

## 4. Nhận sự kiện ở Frontend

### Trong `web-component` hoặc `federation`
Dùng trực tiếp `CoreBridge.on()`:

```js
import { CoreBridge } from '@modular-os/bridge';

const unsubscribe = CoreBridge.on('STARTER_MESSAGE_SENT', (payload) => {
  console.log('Nhận event:', payload);
});

// Khi unmount
unsubscribe();
```

### Trong sandboxed `iframe`
Host Shell chỉ forward các event có `scope === 'public'` vào `iframe` qua `postMessage`:

```js
window.addEventListener('message', (event) => {
  if (event.source !== window.parent) return;
  if (event.data?.type !== 'MODULAR_OS_EVENT') return;
  const { id, eventName, payload } = event.data;
  console.log('Nhận event public:', id, eventName, payload);
});
```

> Bảo mật: Khi hiển thị dữ liệu từ event trong iframe, luôn dùng `textContent` hoặc escape đúng cách, không dùng `innerHTML` với dữ liệu động.

## 5. Tài liệu liên quan

- [Tích hợp CAMS vào Module](cams-integration.md)
- [Kiến trúc hệ thống](architecture.md)
- [Bảo mật & API Reference](security-and-api.md)
