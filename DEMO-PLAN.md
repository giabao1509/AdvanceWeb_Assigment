# Kế hoạch Demo – ShopLite Micro Frontend

Tài liệu hướng dẫn trình bày demo theo từng bước để chứng minh các đặc tính cốt lõi của kiến trúc Micro Frontend: **Composition**, **Technology Agnostic (React / Vue / Angular)**, **Shared Dependencies**, **Independent Deployment**, **Independent Rollback**, và **Error Isolation**.

---

## 0. Chuẩn bị trước khi demo

1. Chạy file `start.bat` (hoặc chạy `nginx -p . -c nginx.conf`) để khởi động website tại `http://localhost:8080`.
2. Mở **3 cửa sổ** cạnh nhau để người xem dễ theo dõi:
   - **Trình duyệt:** `http://localhost:8080`
   - **DevTools:** bật tab **Network** (tích *Disable cache*) và tab **Console**
   - **Terminal (PowerShell):** tại thư mục gốc dự án
3. *(Tùy chọn)* Lưu mã SHA-256 của bundle Shell trước khi demo để cuối buổi chứng minh Shell không bị build/deploy lại:
   ```powershell
   Get-FileHash deployment\assets\main.*.js -Algorithm SHA256
   ```

---

## Bảng tổng quan kịch bản demo

| Bước | Thao tác | Shell | Product (React) | Cart (Vue) | Order (Angular) |
| --- | --- | --- | --- | --- | --- |
| 1 | Khởi chạy, kiểm tra shared React & luồng mua hàng | v1 | v1 | v1 | v1 |
| 2 | Deploy Product v2, refresh | v1 | **v2** | v1 | v1 |
| 3 | Deploy Cart v2, refresh | v1 | v2 | **v2** | v1 |
| 4 | Deploy Order v2, refresh | v1 | v2 | v2 | **v2** |
| 5 | Rollback Product v1, refresh | v1 | **v1** | v2 | v2 |
| 6 | Rollback Cart v1, refresh | v1 | v1 | **v1** | v2 |
| 7 | Rollback Order v1, refresh | v1 | v1 | v1 | **v1** |
| 8 | Giả lập lỗi tải Product, chuyển sang Cart/Order | v1 | **Lỗi / fallback** | v1 | v1 |
| 9 | Khôi phục Product v1, refresh | v1 | v1 | v1 | v1 |

---

## Chi tiết từng bước trình bày

### Bước 1: Chứng minh Composition, Đa Framework, Shared Dependencies & Luồng mua hàng

1. Mở `http://localhost:8080` (tự chuyển sang `/products`).
2. **Chỉ ra trên giao diện & DevTools:**
   - Nhãn góc phải hiển thị `Product | React | v1`, tiêu đề màu **xanh dương**.
   - Tab **Network**: thấy `manifest.json` và `/remotes/product/v1/remoteEntry.js`.
   - Tab **Console**: thấy log `[Product] Shared React singleton === true` → chứng minh Shell và Product dùng chung 1 instance React qua Module Federation.
3. Bấm **Thêm vào giỏ** cho 1–2 sản phẩm.
4. Chuyển sang **Giỏ hàng (`/cart`)**:
   - Nhãn `Cart | Vue | v1`, tiêu đề màu **xám**.
   - Tab **Network**: tải `/remotes/cart/v1/remoteEntry.js`.
   - Sản phẩm đã chọn ở React hiện đúng trong Vue (đọc từ `localStorage` key `shoplite-cart`).
5. Chuyển sang **Thanh toán (`/checkout`)**:
   - Nhãn `Order | Angular | v1`, tiêu đề màu **xanh dương**.
   - Tab **Network**: tải `/remotes/order/v1/remoteEntry.js`.
   - *(Lưu ý: chưa bấm xác nhận đặt hàng ở bước này nếu muốn giữ giỏ hàng để kiểm chứng dữ liệu còn nguyên qua các bước deploy/rollback. Có thể test đặt hàng thành công ở cuối Bước 1 rồi thêm lại 1 sản phẩm trước Bước 2.)*

---

### Bước 2: Independent Deployment – Product v2

1. Mở `apps/product/src/config.js` và đổi:
   ```js
   export const VERSION = 'v2';
   export const TITLE_COLOR = '#15803d';
   ```
2. Chạy lệnh trong Terminal:
   ```powershell
   node scripts/deploy.js product v2
   ```
3. **Chỉ ra:** chỉ có `product` được build; `deployment/remotes/product/v1/` vẫn giữ nguyên; `manifest.json` chỉ đổi dòng `"product"`.
4. **Refresh** trang `/products`:
   - Tiêu đề đổi sang **xanh lá**, nhãn `Product | React | v2`.
   - Network tải `/remotes/product/v2/remoteEntry.js`.
   - Chuyển sang `/cart` và `/checkout` → vẫn ở **v1**, giỏ hàng không bị mất.

---

### Bước 3: Independent Deployment – Cart v2

1. Mở `apps/cart/src/config.js` và đổi:
   ```js
   export const VERSION = 'v2';
   export const TITLE_COLOR = '#ea580c';
   ```
2. Chạy lệnh:
   ```powershell
   node scripts/deploy.js cart v2
   ```
3. **Refresh** trang `/cart`:
   - Tiêu đề đổi sang **cam**, nhãn `Cart | Vue | v2`.
   - Network tải `/remotes/cart/v2/remoteEntry.js`.
   - Product vẫn ở **v2**, Order vẫn ở **v1**.

---

### Bước 4: Independent Deployment – Order v2

1. Mở `apps/order/src/config.ts` và đổi:
   ```ts
   export const VERSION = 'v2';
   export const TITLE_COLOR = '#7c3aed';
   ```
2. Chạy lệnh:
   ```powershell
   node scripts/deploy.js order v2
   ```
3. **Refresh** trang `/checkout`:
   - Tiêu đề đổi sang **tím**, nhãn `Order | Angular | v2`.
   - Network tải `/remotes/order/v2/remoteEntry.js`.

---

### Bước 5–7: Independent Rollback về v1 (không build lại)

Chạy lần lượt từng lệnh và **Refresh** trình duyệt sau mỗi lệnh:

```powershell
node scripts/rollback.js product v1
```
→ `/products` quay lại tiêu đề **xanh dương**, nhãn `v1` (Cart, Order vẫn ở `v2`).

```powershell
node scripts/rollback.js cart v1
```
→ `/cart` quay lại tiêu đề **xám**, nhãn `v1` (Order vẫn ở `v2`).

```powershell
node scripts/rollback.js order v1
```
→ `/checkout` quay lại tiêu đề **xanh dương**, nhãn `v1`.

**Điểm nhấn khi trình bày:**
- Rollback diễn ra tức thì, **không build lại bất kỳ ứng dụng nào**, **không xóa thư mục `v2/`**.
- Dữ liệu giỏ hàng trong `localStorage` vẫn còn nguyên.

---

### Bước 8: Chứng minh Error Isolation (Ranh giới lỗi)

1. Mở `deployment/manifest.json` và tạm đổi dòng `"product"` thành đường dẫn không tồn tại:
   ```json
   "product": "/remotes/product/v404/remoteEntry.js"
   ```
2. **Refresh** trang `/products`:
   - Vùng nội dung hiển thị thông báo fallback: *"Không thể tải Product. Vui lòng thử lại hoặc chuyển trang"*.
   - Tab Network: `/remotes/product/v404/remoteEntry.js` trả về **404** (không trả nhầm `index.html`).
3. Bấm **Giỏ hàng** và **Thanh toán** trên Navbar:
   - Shell và hai Remote còn lại vẫn hoạt động bình thường.

---

### Bước 9: Khôi phục và kiểm chứng Shell không thay đổi

1. Khôi phục Product về `v1`:
   ```powershell
   node scripts/rollback.js product v1
   ```
2. **Refresh** `/products` → hoạt động bình thường trở lại.
3. Kiểm tra lại luồng đặt hàng hoàn chỉnh: vào `/checkout` → nhập họ tên, địa chỉ → bấm **Xác nhận đặt hàng (COD)** → hiện thông báo thành công và giỏ hàng được xóa.
4. *(Tùy chọn)* So sánh lại mã SHA-256 của Shell:
   ```powershell
   Get-FileHash deployment\assets\main.*.js -Algorithm SHA256
   ```
   → Hash giống hệt bước 0, chứng minh artifact Shell không hề thay đổi trong suốt quá trình deploy và rollback.

---

## Dọn dẹp sau khi demo

Dừng Nginx:
```powershell
nginx -p . -c nginx.conf -s stop
```
