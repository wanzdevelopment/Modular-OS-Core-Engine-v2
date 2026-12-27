# ModularOS v2 — System Wiki

Chào mừng đến với Wiki kỹ thuật của **Modular-OS Core Engine v2**. Toàn bộ tài liệu dưới đây được đối chiếu trực tiếp với mã nguồn thực tế (`v2.0.0+`).

## Mục lục theo vai trò

| Tài liệu | Đối tượng | Nội dung chính |
| :--- | :--- | :--- |
| [Kiến trúc hệ thống](architecture.md) | Kiến trúc sư, DevOps | Sơ đồ service, Anti-Mesh, Zero-Trust, luồng `/bootstrap`, định tuyến Public/Admin/Maintenance, schema Redis |
| [Phát triển Module](module-development.md) | Module Developer | Scaffold CLI, 3 kiểu mount (`iframe`, `web-component`, `federation`), `manifest.json`, staging 0-config, BFF & HMAC, Event ACL |
| [Phát triển Extension](extension-development.md) | Core / UI Developer | Phân biệt Module vs Extension, Core Kernel Extension (`core/extensions/`), Runtime UI Extension Slot, ví dụ hoàn chỉnh |
| [Tích hợp CAMS vào Module](cams-integration.md) | Fullstack Developer | HttpOnly cookie + rotating refresh, tích hợp BFF (`x-modular-user-*`), khác biệt giữa `web-component`/`federation` và sandboxed `iframe`, CustomEvents |
| [Bảo mật & API Reference](security-and-api.md) | Security, Integrator | Ma trận phòng thủ nhiều lớp, chuẩn ký HMAC-SHA256, SSE ticket, bảng đầy đủ REST API & mã lỗi |
| [Vận hành & Triển khai Production](operations-and-deployment.md) | DevOps, Admin | Biến môi trường `.env`, deploy HTTPS với Caddy, Artisan CLI (`cams:create-admin`, `modules:sync-redis`), kiểm thử & xử lý sự cố |

## Tổng quan nhanh

```text
Internet / Browser
  │
  ▼
Caddy (:80/:443, chỉ ở production — auto-TLS, HSTS)
  │
  ▼
Nginx Gateway (:80 — gzip, CSP, rate limit, auth_request fail-closed cho /modules/*)
  ├── /                       → React 18 Host Shell (Delegated Home / Maintenance / Control Plane)
  ├── /modules/<id>/*         → Static bundle từ dist/modules/<id> (0-config, fail-closed auth_request)
  ├── /api/core/events/stream → realtime-gateway (:8081, SSE single-use ticket qua Redis GETDEL)
  ├── /api/modules/<id>/*     → Dynamic BFF Proxy (tra Redis module:backend:<id>, kiểm tra requires_auth)
  └── /api/core/*             → Laravel 12 Octane Microkernel (:8000, PHP 8.4, RoadRunner, phpredis)
```

## Quy ước bắt buộc khi phát triển trên v2

1. **Không gọi API chéo trực tiếp giữa các module (Anti-Mesh).** Mọi giao tiếp liên module đi qua `POST /api/core/event-bus/publish` → Redis Pub/Sub → SSE.
2. **Không lưu JWT trong `localStorage` hay gửi trên URL query.** Trình duyệt dùng HttpOnly cookie (`mos_access_token`, `mos_refresh_token`); SSE dùng single-use ticket (`POST /api/core/events/ticket`).
3. **Không hardcode tên module trong Nginx hoặc `docker-compose.yml`.** Bundle frontend stage vào `dist/modules/<id>` bằng `npm run build:modules`; backend BFF định tuyến động qua Redis `module:backend:<id>`.
4. **Mọi dữ liệu nhạy cảm đều fail-closed.** Module `requires_auth = true` bị ẩn khỏi `/api/bootstrap` của khách, bị chặn ở `proxy.mjs` và Nginx `auth_request`.
