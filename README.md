# ShopLite – Micro Frontend Lab

Website thương mại điện tử tối giản minh họa kiến trúc **Micro Frontend** với 1 Shell và 3 Remote độc lập dùng 3 framework khác nhau, tích hợp tại runtime qua **Webpack 5 Module Federation** và phục vụ tĩnh qua **Nginx**.

## Kiến trúc

| Ứng dụng | Thư mục | Framework | Route | Team |
| --- | --- | --- | --- | --- |
| Shell | `apps/shell` | React 18 + React Router | Layout, điều hướng, tải Remote | Core |
| Product | `apps/product` | React 18 (dùng chung React/ReactDOM singleton với Shell) | `/products` | Team A |
| Cart | `apps/cart` | Vue 3 (runtime riêng) | `/cart` | Team B |
| Order | `apps/order` | Angular 18 + Webpack 5 (runtime riêng) | `/checkout` | Team C |

- **Integration Contract (`v1`):** Mỗi Remote expose `./bootstrap` gồm `contractVersion = 1` và `mount(element, { navigate, onError }) => Promise<cleanup>`.
- **Shared Dependencies:** Shell và Product chia sẻ `react`, `react-dom`, `react-dom/client`, `react/jsx-runtime` (`singleton: true`, `strictVersion: true`). Khi mở `/products`, xem Console sẽ thấy log `[Product] Shared React singleton === true`.
- **Error Isolation:** `RemoteSlot` trong Shell xử lý lỗi tải/mount và nhận `onError` từ React Error Boundary (Product), `app.config.errorHandler` (Cart), và custom `ErrorHandler` (Order).
- **Chia sẻ dữ liệu:** `localStorage` key `shoplite-cart` (JSON array `{ id, name, price, quantity }`).

## Cài đặt dependencies

Mỗi ứng dụng có `package.json` và lockfile riêng:

```powershell
Set-Location apps/shell; npm install
Set-Location ../product; npm install
Set-Location ../cart; npm install
Set-Location ../order; npm install
```

## Build và publish lần đầu (v1)

Chạy từ thư mục gốc dự án:

```powershell
node scripts/deploy.js shell
node scripts/deploy.js product v1
node scripts/deploy.js cart v1
node scripts/deploy.js order v1
```

Sau khi chạy xong, thư mục `deployment/` sẽ chứa `index.html`, `assets/`, `manifest.json`, và `remotes/{product,cart,order}/v1/`.

## Chạy Nginx trên localhost:8080

### Cài đặt Nginx trên Windows (nếu máy chưa có)

Nếu gặp lỗi `The term 'nginx' is not recognized...`, hãy cài Nginx theo một trong hai cách sau:

- **Cách 1 (dùng `winget`):**
  ```powershell
  winget install nginxinc.nginx
  ```
  Sau đó mở lại terminal và kiểm tra bằng `nginx -v`.
- **Cách 2 (tải file `.zip`):**
  1. Tải bản **Stable (Windows `.zip`)** tại https://nginx.org/en/download.html và giải nén (ví dụ vào `C:\nginx`).
  2. Thêm `C:\nginx` vào biến môi trường `PATH` (rồi mở lại terminal), hoặc gọi trực tiếp `C:\nginx\nginx.exe`.

### Chuẩn bị và khởi chạy (từ thư mục gốc dự án)

Lần đầu chạy trên Windows với `-p .`, tạo thư mục `logs/` và `temp/` để Nginx ghi log, PID và file tạm:

```powershell
mkdir logs, temp
```

Khởi chạy Nginx:

```powershell
nginx -p . -c nginx.conf
# Hoặc nếu chưa thêm vào PATH:
# C:\nginx\nginx.exe -p . -c nginx.conf
```

Mở trình duyệt tại: `http://localhost:8080`

Dừng Nginx:

```powershell
nginx -p . -c nginx.conf -s stop
```

## Kịch bản demo Deploy & Rollback độc lập

### 1. Deploy phiên bản v2 cho từng Remote (không build lại Shell)

1. **Product v2:** sửa `apps/product/src/config.js` thành `VERSION = 'v2'`, `TITLE_COLOR = '#15803d'` (xanh lá), rồi chạy:
   ```powershell
   node scripts/deploy.js product v2
   ```
   Refresh trình duyệt tại `/products` → tiêu đề đổi sang màu xanh lá, nhãn `Product | React | v2`.

2. **Cart v2:** sửa `apps/cart/src/config.js` thành `VERSION = 'v2'`, `TITLE_COLOR = '#ea580c'` (cam), rồi chạy:
   ```powershell
   node scripts/deploy.js cart v2
   ```
   Refresh trình duyệt tại `/cart` → tiêu đề đổi sang màu cam, nhãn `Cart | Vue | v2`.

3. **Order v2:** sửa `apps/order/src/config.ts` thành `VERSION = 'v2'`, `TITLE_COLOR = '#7c3aed'` (tím), rồi chạy:
   ```powershell
   node scripts/deploy.js order v2
   ```
   Refresh trình duyệt tại `/checkout` → tiêu đề đổi sang màu tím, nhãn `Order | Angular | v2`.

### 2. Rollback độc lập về v1 (không build lại, không xóa v2)

```powershell
node scripts/rollback.js product v1
node scripts/rollback.js cart v1
node scripts/rollback.js order v1
```

Refresh trình duyệt sau mỗi lệnh để kiểm tra giao diện quay lại v1 trong khi các Remote khác và dữ liệu giỏ hàng (`localStorage`) vẫn giữ nguyên.

### 3. Demo Error Isolation

1. Tạm sửa `deployment/manifest.json`, đổi `"product"` thành `"/remotes/product/v404/remoteEntry.js"`.
2. Refresh `/products` → thấy thông báo lỗi fallback; Navbar và `/cart`, `/checkout` vẫn hoạt động bình thường.
3. Chạy `node scripts/rollback.js product v1` để khôi phục.

### 4. Dọn dẹp các phiên bản thử nghiệm sau khi demo

Chạy lệnh sau để đưa `deployment/manifest.json` về `v1` và xóa toàn bộ thư mục phiên bản khác `v1` (như `v2/`, `v-error/`) trong `deployment/remotes/`:

```powershell
node scripts/clean-versions.js
```

*(Nếu trước đó bạn đã sửa `VERSION` / `TITLE_COLOR` trong `apps/*/src/config.*` sang `v2`, nhớ đổi lại về `v1` trước lần demo tiếp theo.)*
