# Báo cáo Kiến trúc – ShopLite Micro Frontend

## Danh sách thành viên nhóm

| Nhóm | MSSV | Họ và tên |
| :---: | :---: | --- |
| 5 | 23127271 | Võ Ngọc Bích Trâm |
| 5 | 23127158 | Nguyễn Thanh Gia Bảo |
| 5 | 23127207 | Đặng Đăng Khoa |
| 5 | 23127006 | Trần Nguyễn Khải Luân |
| 5 | 23127179 | Nguyễn Bảo Duy |

---

## 1. Kiến trúc tổng quan

**ShopLite** được thiết kế theo mô hình **Micro Frontend tích hợp tại runtime (Runtime Composition)**. Thay vì xây dựng một ứng dụng frontend đơn khối nơi mọi team cùng sửa và cùng phát hành chung một mã nguồn, hệ thống được tách thành một **Shell** đóng vai trò khung điều phối và **3 ứng dụng độc lập (Remote)** đại diện cho 3 miền nghiệp vụ khác nhau (Sản phẩm, Giỏ hàng, Thanh toán).

Điểm mấu chốt của kiến trúc này là **tách biệt lúc phát triển và phát hành, nhưng thống nhất lúc người dùng sử dụng**: mỗi team có thể chọn framework riêng (React, Vue, Angular) và triển khai theo nhịp độ riêng, còn người dùng chỉ nhìn thấy một website liền mạch duy nhất.

### Sơ đồ kiến trúc tổng quan

```mermaid
flowchart TD
    User["Người dùng (Trình duyệt)"] --> Host["Static Host / Reverse Proxy"]
    Host --> Shell["Shell Application<br/>Điều hướng · Bố cục chung · Bộ nạp Remote · Ranh giới lỗi"]
    Host --> Manifest["Runtime Manifest<br/>(Ánh xạ Remote → Phiên bản đang kích hoạt)"]

    Shell -- "Đọc cấu hình phiên bản lúc chạy" --> Manifest
    Shell -- "Tải & gắn module tại runtime" --> Product["Product Remote<br/>(React · Team A)"]
    Shell -- "Tải & gắn module tại runtime" --> Cart["Cart Remote<br/>(Vue · Team B)"]
    Shell -- "Tải & gắn module tại runtime" --> Order["Order Remote<br/>(Angular · Team C)"]

    Product -. "Trao đổi trạng thái giỏ hàng" .-> Storage[("Browser Storage<br/>(Shared Data Contract)")]
    Cart -. "Đọc & tính tổng" .-> Storage
    Order -. "Đọc & hoàn tất đơn" .-> Storage
```

### Giải thích sơ đồ

- **Lớp phục vụ tĩnh (Static Host):** Đóng vai trò một điểm truy cập duy nhất cho cả Shell lẫn các Remote. Nhờ cùng một địa chỉ gốc (same-origin), các ứng dụng con có thể chia sẻ dữ liệu cục bộ của trình duyệt mà không gặp rào cản CORS, đồng thời vẫn phân biệt rạch ròi giữa điều hướng trang (SPA fallback) và lỗi thiếu tài nguyên của Remote (trả `404`).
- **Shell và Runtime Manifest:** Shell không biết trước phiên bản cụ thể nào của Remote sẽ chạy. Mỗi khi cần hiển thị một phân hệ, Shell đọc **Runtime Manifest** để lấy địa chỉ bản phát hành hiện tại rồi mới nạp mã nguồn của phân hệ đó vào trang.
- **Ba Remote độc lập:** Mỗi Remote tự quản lý giao diện, logic và framework của mình, chỉ giao tiếp với Shell qua một hợp đồng tối giản và chia sẻ dữ liệu giỏ hàng gián tiếp qua bộ nhớ trình duyệt thay vì gọi trực tiếp sang nhau.

---

## 2. Cơ chế hoạt động tại Runtime

```mermaid
sequenceDiagram
    participant U as Người dùng
    participant S as Shell
    participant M as Runtime Manifest
    participant R as Remote Module

    U->>S: Chuyển tới một phân hệ
    S->>M: Lấy địa chỉ phiên bản mới nhất (không cache)
    M-->>S: Trả về URL artifact hiện hành
    S->>R: Nạp script & khởi tạo không gian chia sẻ (Share Scope)
    S->>S: Kiểm tra tính hợp lệ của Contract
    S->>R: Gắn ứng dụng vào vùng chứa DOM riêng (mount)
    R-->>S: Trả về cơ chế dọn dẹp (cleanup)
    U->>S: Chuyển sang phân hệ khác
    S->>R: Thu hồi tài nguyên & gỡ khỏi DOM (unmount)
```

**Giải thích cơ chế:**
Luồng vận hành tách làm hai giai đoạn rõ ràng: **khám phá phiên bản** (thông qua manifest) và **quản lý vòng đời** (mount/unmount). Nhờ mỗi lần chuyển trang đều dùng một vùng chứa DOM mới và kiểm soát trạng thái bất đồng bộ, hệ thống tránh được tình trạng một Remote tải chậm hoàn tất sau khi người dùng đã rời trang và ghi đè nhầm lên giao diện mới.

---

## 3. Các quyết định kiến trúc & Lý do lựa chọn

### 3.1. Cách tách ứng dụng: Tách theo miền nghiệp vụ (Vertical Slice)

- **Quyết định:** Chia hệ thống thành 1 Shell mỏng và 3 Remote tương ứng với 3 bước trong hành trình mua hàng (Sản phẩm → Giỏ hàng → Thanh toán), mỗi phần do một team chịu trách nhiệm trọn vẹn từ mã nguồn đến bản build.
- **Tại sao chọn cách này:** Nếu tách quá nhỏ (theo từng nút bấm hay từng component rời rạc), chi phí điều phối và giao tiếp sẽ lớn hơn lợi ích mang lại. Tách theo miền nghiệp vụ giúp ranh giới trách nhiệm rõ ràng, giảm tối đa việc các team phải sửa chung mã nguồn và cho phép mỗi team tự do chọn công nghệ phù hợp.
- **Cách chia sẻ dữ liệu:** Thay vì dựng một kho trạng thái toàn cục (global store) hoặc event bus phức tạp làm tăng sự phụ thuộc chéo, các Remote trao đổi dữ liệu giỏ hàng qua một cấu trúc JSON thống nhất trên `localStorage`. Cách này giữ cho các phân hệ tách rời nhau nhưng vẫn nối mạch được luồng mua hàng.

---

### 3.2. Cách ghép Frontend: Runtime Composition thay vì Build-time hay Iframe

Khi ghép nhiều ứng dụng frontend thành một website, có ba hướng phổ biến: **ghép lúc build** (đóng gói thành thư viện npm), **ghép bằng `iframe`**, hoặc **ghép bằng JavaScript tại runtime (Module Federation)**.

- **Quyết định:** Chọn **Runtime Composition qua Webpack 5 Module Federation**.
- **Lý do & Đánh đổi:**
  - *Không chọn ghép lúc build:* Vì mỗi khi một team sửa giao diện, Shell phải cài lại phiên bản mới và build/deploy lại toàn bộ hệ thống — mất đi tính triển khai độc lập.
  - *Không chọn `iframe`:* Dù `iframe` cô lập mạnh nhất, nó gây nhiều bất tiện về bố cục, chiều cao khung, đồng bộ URL và cảm giác tách rời cho người dùng.
  - *Chọn Module Federation:* Cho phép các Remote render trực tiếp vào chung một cây DOM như một SPA thống nhất, đồng thời vẫn tải độc lập theo nhu cầu lúc chạy.
- **Chiến lược chia sẻ thư viện (Shared Dependencies):**
  - Chỉ chia sẻ thư viện lõi khi **thực sự có điểm chung** — cụ thể là chia sẻ một thực thể (singleton) React duy nhất giữa Shell và Product để tránh nạp trùng thư viện và tránh lỗi xung đột hooks/context.
  - Không ép Vue hay Angular dùng chung runtime với phần còn lại; mỗi framework đóng gói độc lập để giữ cấu hình gọn nhẹ và tránh phụ thuộc chéo khi nâng cấp.

---

### 3.3. Contract giữa Shell và Remote: Trung lập công nghệ

- **Vấn đề:** Shell được viết bằng React, nhưng phải điều khiển được cả ứng dụng viết bằng Vue và Angular mà không được chứa logic riêng cho từng framework.
- **Quyết định:** Thiết lập một **hợp đồng JavaScript thuần** gồm 4 quy ước rõ ràng:
  1. **Điểm vào thống nhất & Kiểm tra tương thích:** Mỗi Remote phải cung cấp cùng một điểm vào chuẩn kèm mã phiên bản hợp đồng. Shell kiểm tra mã này trước khi chạy và từ chối nạp nếu không tương thích. *(Khi một team nâng cấp giao diện hay tính năng từ `v1` lên `v2`, phiên bản hợp đồng vẫn giữ nguyên để Shell không cần build lại; chỉ khi thay đổi chính cách Shell và Remote gọi nhau thì phiên bản hợp đồng mới tăng.)*
  2. **Vòng đời khởi chạy và thu hồi đối xứng (`mount` và `cleanup`):** Shell không gọi trực tiếp API của React, Vue hay Angular, mà chỉ làm việc với hai hàm đối xứng:
     - **Hàm khởi chạy (`mount`):** Khi người dùng mở một phân hệ, Shell gọi hàm này để trao cho Remote một vùng chứa DOM rỗng, kèm kênh yêu cầu chuyển trang và kênh báo lỗi. Bên trong `mount`, Remote tự khởi tạo framework của mình và vẽ giao diện vào đúng vùng chứa đó.
     - **Hàm dọn dẹp (`cleanup`):** Sau khi khởi tạo xong, `mount` trả lại cho Shell một hàm dọn dẹp. Khi người dùng rời trang, Shell gọi hàm này để Remote tự hủy ứng dụng, gỡ sự kiện và giải phóng bộ nhớ.
  3. **Phân quyền điều hướng, cô lập CSS/DOM bằng Shadow DOM và đồng bộ theme:** Shell giữ toàn quyền điều hướng chính (Remote muốn chuyển trang phải gửi yêu cầu qua kênh của Shell). Mỗi Remote được Shell gắn vào một **Shadow DOM (`attachShadow({ mode: 'open' })`)** riêng biệt: Product (React) và Cart (Vue) cấu hình `style-loader` bơm thẻ `<style>` trực tiếp vào `shadowRoot` khi `mount` (không ghi vào `document.head`), còn Order (Angular) bật `ViewEncapsulation.ShadowDom`. Nhờ đó, CSS và cây DOM của từng Remote được trình duyệt **cô lập hai chiều tự động tại runtime** — lập trình viên không cần ghi nhớ quy ước tiền tố thủ công và CSS global trong một Remote không thể làm vỡ bố cục Shell hay Remote khác. Đồng thời, Shell quản lý giao diện chung qua **CSS Variables (Design Tokens `--sl-*`)** tại `:root` (tự động kế thừa xuyên qua ranh giới Shadow DOM) để đồng bộ theme toàn trang mà vẫn giữ trọn tính triển khai độc lập.
  4. **Hợp đồng dữ liệu dùng chung:** Các Remote không gọi trực tiếp sang nhau mà trao đổi trạng thái giỏ hàng gián tiếp thông qua một cấu trúc dữ liệu thống nhất trên bộ nhớ trình duyệt (`localStorage`).

---

### 3.4. Cơ chế Deploy và Rollback độc lập

- **Vấn đề:** Làm thế nào để cập nhật hoặc khôi phục một phân hệ mà không làm gián đoạn các phân hệ khác và không phải build lại ứng dụng?
- **Quyết định:** Kết hợp hai nguyên tắc: **Artifact bất biến theo phiên bản (Immutable Versioned Artifacts)** và **Điều phối bằng Runtime Manifest**.
- **Cơ chế hoạt động:**
  - **Không bao giờ ghi đè bản cũ:** Mỗi lần phát hành tạo ra một thư mục phiên bản mới độc lập chứa đầy đủ các gói tài nguyên của bản đó. Bản cũ vẫn được giữ nguyên.
  - **Kích hoạt qua con trỏ cấu hình:** Manifest chỉ lưu ánh xạ từ tên Remote sang đường dẫn phiên bản đang hoạt động và được cấu hình không lưu cache phía trình duyệt. Việc cập nhật manifest dùng cơ chế ghi file tạm rồi đổi tên (atomic write) để tránh tình trạng trình duyệt đọc phải dữ liệu đang ghi dở.
  - **Deploy độc lập:** Chỉ build đúng Remote có thay đổi, kiểm tra đầu ra hợp lệ, lưu vào thư mục phiên bản mới rồi đổi đúng một dòng tương ứng trong manifest. Shell và các Remote khác không hề bị chạm tới.
  - **Rollback tức thì:** Vì artifact cũ vẫn còn nguyên vẹn, rollback chỉ đơn giản là trỏ manifest quay lại phiên bản trước đó — không cần sửa mã nguồn, không cần build lại, và không xóa mất bản mới để còn phục vụ điều tra lỗi.

---

### 3.5. Xử lý lỗi và Ranh giới lỗi (Error Isolation)

- **Vấn đề:** Trong một hệ thống ghép nhiều ứng dụng con vào cùng một trang web, lỗi tải mạng hoặc lỗi chạy từ một team không được phép làm trắng toàn bộ trang hay làm liệt thanh điều hướng của Shell.
- **Quyết định:** Shell bọc vùng hiển thị mỗi Remote trong một khung quản lý trạng thái (`loading` / `ready` / `error`) và áp dụng cơ chế bắt lỗi ở cả **hai tầng**:
  1. **Tầng nạp và điều phối (do Shell xử lý):** Shell trực tiếp chặn mọi sự cố xảy ra trước và trong lúc tích hợp: không tải được `manifest.json`, thiếu file tài nguyên từ server (`404`), sai mã phiên bản hợp đồng, lệch phiên bản thư viện dùng chung (như React singleton), hoặc lỗi phát sinh ngay trong quá trình khởi chạy (`mount`) hay thu hồi (`cleanup`).
  2. **Tầng thực thi nội bộ (do từng Remote tự bắt và báo lên):** Khi Remote đã chạy ổn định trên màn hình, cơ chế bắt lỗi mặc định của Shell (React Error Boundary) **không thể tự bắt được lỗi xảy ra bên trong Vue, Angular, hay một cây React độc lập khác**. Do đó, mỗi Remote phải tự gắn bộ bắt lỗi chuẩn của chính framework mình (Error Boundary riêng cho React, bộ xử lý lỗi toàn cục cho Vue và Angular) rồi chuyển tiếp thông báo lỗi về cho Shell thông qua kênh báo lỗi của hợp đồng.
- **Cách phục hồi khi có sự cố:** Ngay khi phát hiện lỗi ở một tầng bất kỳ, Shell giữ nguyên Header, thanh điều hướng và chuyển riêng vùng nội dung sang thông báo thay thế (fallback) thân thiện để người dùng có thể thử tải lại hoặc chuyển sang phân hệ khác. Đồng thời, việc gọi hàm dọn dẹp (`cleanup`) được trì hoãn sang chu kỳ tiếp theo thay vì thực thi ngay lập tức, giúp tránh xung đột tháo DOM giữa lúc framework đang render dở.
- **Những lỗi không cô lập được (Giới hạn):** Vì dùng Module Federation, Shell và các Remote vẫn chạy chung trên **cùng một tab trình duyệt và cùng một luồng JavaScript** (không tách phòng riêng như `iframe`). Do đó, cơ chế này chỉ cô lập lỗi ở mức ứng dụng (lỗi tải file, lỗi render/runtime); các sự cố làm treo luồng chính (như vòng lặp vô hạn làm đơ cả tab) hoặc hành vi sửa đổi trực tiếp biến toàn cục dùng chung (`window`, `localStorage`) vẫn có thể ảnh hưởng đến toàn bộ trang web.

---

## 4. Tóm tắt giá trị kiến trúc

| Mục tiêu | Cơ chế giải quyết trong ShopLite |
| --- | --- |
| **Độc lập công nghệ** | Hợp đồng JavaScript thuần trung lập framework; React, Vue, Angular cùng chạy trên một trang |
| **Tự chủ theo team** | Tách ứng dụng theo miền nghiệp vụ, quy trình build và phụ thuộc riêng biệt |
| **Tối ưu tài nguyên đúng chỗ** | Chia sẻ singleton React giữa Shell và Product; giữ runtime Vue/Angular độc lập |
| **Deploy & Rollback an toàn** | Lưu artifact bất biến theo phiên bản + chuyển đổi tức thì qua Runtime Manifest |
| **Chịu lỗi cục bộ** | Ranh giới lỗi hai tầng (Shell + từng framework) giữ cho điều hướng và các phân hệ khác luôn sống |

---

## 5. Hướng dẫn Demo nhanh

1. **Khởi chạy hệ thống:**
   Chạy lệnh sau để bật Nginx và mở trang web tại `http://localhost:8080` (mở thêm DevTools tab **Network** và **Console**):
   ```powershell
   .\start.bat
   ```
2. **Kiểm tra đa framework & Shared React:**
   - Mở `/products` (React `v1`): Console hiện `[Product] Shared React singleton === true`. Thêm 1–2 sản phẩm vào giỏ.
   - Chuyển sang `/cart` (Vue `v1`) và `/checkout` (Angular `v1`): giỏ hàng đồng bộ xuyên suốt qua `localStorage`.
3. **Deploy độc lập lên `v2`:**
   Đổi `VERSION` và màu tiêu đề trong file cấu hình của một Remote (ví dụ `apps/product/src/config.js`), rồi chạy lệnh:
   ```powershell
   node scripts/deploy.js product v2
   ```
   Refresh trang: chỉ Product đổi sang `v2` (màu xanh lá), còn Shell, Cart, Order và giỏ hàng giữ nguyên. *(Tương tự cho `cart` và `order`.)*
4. **Rollback tức thì về `v1`:**
   Chạy lệnh sau rồi Refresh trang (giao diện quay về `v1` ngay lập tức mà không cần build lại):
   ```powershell
   node scripts/rollback.js product v1
   ```
5. **Kiểm chứng cô lập lỗi (Error Isolation):**
   Tạm sửa đường dẫn `"product"` trong `deployment/manifest.json` sang một URL không tồn tại rồi Refresh `/products`: vùng nội dung báo lỗi fallback, nhưng Navbar và `/cart`, `/checkout` vẫn hoạt động bình thường. Khôi phục lại bằng lệnh:
   ```powershell
   node scripts/rollback.js product v1
   ```
6. **Dọn dẹp sau demo:**
   Chạy lần lượt hai lệnh sau để xóa các bản thử nghiệm về `v1` và tắt Nginx:
   ```powershell
   node scripts/clean-versions.js
   nginx -p . -c nginx.conf -s stop
   ```
