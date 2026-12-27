# Vận hành, Triển khai Production & Xử lý sự cố

## 1. Biến môi trường `.env` quan trọng

Sao chép từ [.env.example](../.env.example) trước khi chạy. **Không bao giờ commit `.env`.**

| Biến | Mặc định | Ghi chú |
| :--- | :--- | :--- |
| `MYSQL_ROOT_PASSWORD`, `MYSQL_PASSWORD`, `REDIS_PASSWORD` | *(bắt buộc)* | Mật khẩu mạnh, ngẫu nhiên |
| `APP_KEY` | *(bắt buộc)* | Định dạng `base64:...` |
| `JWT_SECRET` | *(bắt buộc)* | Tối thiểu **32 ký tự** (`realtime-gateway` sẽ thoát ngay nếu ngắn hơn) |
| `JWT_TTL_SECONDS` / `REFRESH_TTL_SECONDS` | `900` / `604800` | TTL access token (15m) và refresh token (7d) |
| `COOKIE_SECURE` | *(auto)* | Để trống ở HTTP local; `docker-compose.prod.yml` tự ép `"true"` |
| `GATEKEEPER_TIMESTAMP_SKEW` / `GATEKEEPER_NONCE_TTL` | `60` / `180` | Cửa sổ chống replay (giây) |
| `SSE_TICKET_TTL_SECONDS` | `30` | Thời hạn single-use SSE ticket |
| `CORS_ALLOWED_ORIGINS` | `http://localhost` | Danh sách origin cách nhau bằng dấu phẩy |
| `ALLOWED_MODULE_ORIGINS` | *(rỗng)* | Origin ngoài được phép load làm module/extension frontend |
| `ALLOWED_BACKEND_HOSTS` | `*-api` | Glob hostname cho `backend_url`/`health_url` (SSRF guard) |
| `CAMS_SUPERADMIN_ENABLED` | `false` | Chỉ bật lúc khởi tạo đầu nếu không dùng CLI; `prod` tự ép `"false"` |
| `STARTER_EMITTER_SECRET` | *(bắt buộc cho demo)* | Khóa HMAC cho `starter-emitter-api` |
| `SITE_DOMAIN` | *(bắt buộc ở prod)* | Domain trỏ DNS về server để Caddy tự cấp SSL |

## 2. Triển khai Production HTTPS (Caddy auto-TLS)

File [docker-compose.prod.yml](../docker-compose.prod.yml) sẽ:
- Khởi chạy `caddy` mở cổng `80` / `443` với [Caddyfile](../docker/caddy/Caddyfile) (tự cấp & gia hạn chứng chỉ Let's Encrypt, bật HSTS).
- Đóng cổng `80` trực tiếp trên `nginx-proxy` (`ports: !reset []`).
- Ép `APP_ENV=production`, `APP_DEBUG=false`, `COOKIE_SECURE=true`, `CAMS_SUPERADMIN_ENABLED=false`, và `https://${SITE_DOMAIN}` cho `APP_URL` & `CORS_ALLOWED_ORIGINS`.

Các bước triển khai:

```bash
# 1. Build toàn bộ SDK, Host Shell & staging tất cả module vào dist/modules/
npm ci
npm run build:all

# 2. Kiểm tra cấu hình compose prod
docker compose -f docker-compose.yml -f docker-compose.prod.yml config -q

# 3. Khởi động stack
docker compose -f docker-compose.yml -f docker-compose.prod.yml up -d --build

# 4. Migrate, tạo tài khoản super_admin (nhập mật khẩu ẩn) và đồng bộ Redis
docker compose exec laravel-core php artisan migrate --force
docker compose exec laravel-core php artisan cams:create-admin admin@your-domain.com
docker compose exec laravel-core php artisan modules:sync-redis
```

> Sau khi triển khai, truy cập `https://your-domain.com/admin` để đăng nhập, import module và bấm **Set Home**. Khi chưa có module nào làm trang chủ, `/` sẽ tự hiển thị màn hình bảo trì (không có nút Sign In).

## 3. Lệnh Artisan CLI vận hành

| Lệnh | Công dụng |
| :--- | :--- |
| `php artisan modular:health` | Kiểm tra nhanh trạng thái CLI Microkernel |
| `php artisan cams:create-admin {email} {--name=Super Admin} {--password=} {--reset}` | Tạo hoặc reset mật khẩu `super_admin` (khuyến nghị **không** truyền `--password` trên shell để nhập ẩn); `--reset` tự thu hồi mọi phiên cũ |
| `php artisan modules:sync-redis` | Đồng bộ lại toàn bộ `module:backend:*` và `module:access:*` từ MySQL sang Redis |

## 4. Kiểm thử & Xác minh trước khi phát hành

```bash
# Frontend / JS / Staging / Scaffold
npm run lint
npm run build:all
npm test

# Backend security audit & PHPUnit 11
docker compose run --rm --user root laravel-core sh -c "composer install --no-interaction --prefer-dist && composer audit --locked && vendor/bin/phpunit --testdox"

# Live API E2E (BFF -> Gatekeeper -> Redis -> SSE ticket -> Auth gate -> Revocation)
npm run test:e2e

# Live Browser UI E2E (Playwright: / maintenance, /admin gate, ProfileModal, cookie reload, logout)
npm run test:browser
```

*(Hai lệnh E2E yêu cầu biến môi trường `CAMS_SUPERADMIN_EMAIL` và `CAMS_SUPERADMIN_PASSWORD` trong process hiện tại.)*

## 5. Xử lý sự cố nhanh

| Triệu chứng | Nguyên nhân & Cách xử lý |
| :--- | :--- |
| `GET /modules/<id>/index.html` trả **`403`** | Module chưa được đăng ký, đang tắt, hoặc Redis mất key `module:access:<id>`. Chạy `docker compose exec laravel-core php artisan modules:sync-redis` và kiểm tra trạng thái trong Control Plane. |
| `GET /modules/<id>/index.html` trả **`404`** sau khi đã đăng nhập | Chưa stage bundle frontend. Chạy `npm run build:modules` và xác nhận file tồn tại ở `dist/modules/<id>/index.html`. |
| `POST /api/modules/<id>/*` trả **`404` (`MODULE_BACKEND_NOT_FOUND`)** | Module chưa có `backend_url` active trong Registry hoặc chưa đồng bộ Redis → chạy `modules:sync-redis`. |
| `POST /api/modules/<id>/*` trả **`403` (`CSRF_CHECK_FAILED`)** | Client gửi request mutation bằng cookie nhưng thiếu header `X-Requested-With: XMLHttpRequest` (hoặc `Origin` sai `CORS_ALLOWED_ORIGINS`). |
| `POST /api/core/extensions/cams/login` trả **`429`** | Chạm ngưỡng rate limit `cams-login` (`10/phút` ở Kernel hoặc `20/phút` ở Nginx). Đợi 1 phút rồi thử lại. |
| `realtime-gateway` crash khi khởi động | Thiếu `JWT_SECRET` hoặc độ dài `< 32` ký tự. |
| Mở `/` thấy **Hệ thống đang bảo trì** dù đã bật module | Chưa chọn module nào làm **Default Home** (hoặc `maintenance_mode` đang bật trong **Control Plane → Site**). Vào `/admin` → **Modules** → bấm **Set Home**. |
| `ProfileModal` / `NotificationBell` không xuất hiện | Kiểm tra extension `cams` / `notification-center` đang bật ở **Control Plane → Extensions**. |
