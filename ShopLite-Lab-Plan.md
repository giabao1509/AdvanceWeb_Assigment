# ShopLite – Kế hoạch Lab Micro Frontend

> **Nguyên tắc:** Ưu tiên đơn giản, chỉ làm những gì cần thiết để chứng minh kiến trúc Micro Frontend, khả năng tích hợp đa framework, triển khai độc lập và rollback độc lập.

## 1. Mục tiêu và phạm vi

Xây dựng một website ShopLite gồm 1 Shell và 3 Remote do 3 team giả lập phụ trách. Mỗi Remote sử dụng một framework khác nhau nhưng người dùng chỉ truy cập một website thống nhất trên localhost.

Bài lab cần chứng minh:

- **Composition:** Shell ghép và điều hướng giữa 3 Remote tại runtime.
- **Technology Agnostic:** Tích hợp React, Vue và Angular trong cùng website.
- **Team Autonomy:** Mỗi Remote có source code và quy trình build riêng.
- **Independent Deployment:** Cập nhật một Remote mà không build/deploy lại Shell hoặc Remote khác.
- **Independent Rollback:** Khôi phục artifact cũ của một Remote mà không build lại ứng dụng nào.
- **Integration Contract:** Shell và Remote có giao diện tích hợp rõ ràng, ổn định.
- **Shared Dependencies:** Shell và Product dùng chung React/ReactDOM qua Module Federation.
- **Error Isolation:** Lỗi tải, mount hoặc render của Remote được xử lý tại vùng nội dung; Shell vẫn điều hướng được.

**Chỉ làm frontend.** Không backend nghiệp vụ, database, dashboard triển khai, đăng nhập, thanh toán thật, Docker, Kubernetes, cloud hay CI/CD tự động. Deploy và rollback bằng Terminal.

## 2. Kiến trúc và công nghệ

```text
Browser: http://localhost:8080
              |
        Shell (React)
   Navbar + Layout + Routing
              |
   Runtime manifest + Remote loader
              |
     +--------+--------+
     |        |        |
  Product    Cart     Order
   React      Vue     Angular
   Team A    Team B    Team C
 /products   /cart   /checkout
     |        |        |
     +--------+--------+
              |
      localStorage (cart)
```

| Thành phần | Công nghệ / trách nhiệm |
| --- | --- |
| Shell | React, React Router; layout, điều hướng, tải Remote |
| Product Remote – Team A | React |
| Cart Remote – Team B | Vue |
| Order Remote – Team C | Angular |
| Tích hợp | Runtime Integration via JavaScript, Webpack 5 Module Federation |
| Giao tiếp | localStorage, callback điều hướng nếu cần |
| Giao diện | CSS đơn giản, giới hạn style trong từng Remote |
| Hosting | Một Nginx server phục vụ file tĩnh trên localhost:8080 |
| Deploy / rollback | Node.js script + JSON manifest |
| Source code | Một Git repository (monorepo), 4 ứng dụng build riêng |

Angular dùng cấu hình build tương thích Webpack Module Federation (không dùng mặc định một builder esbuild rồi giả định plugin Webpack sẽ hoạt động). Chọn bộ phiên bản tương thích khi khởi tạo và khóa dependencies bằng lockfile. Chỉ chia sẻ React và ReactDOM giữa Shell và Product; Vue và Angular giữ runtime riêng để tránh cấu hình dư thừa.

Node.js chỉ dùng để build và chạy script. Nginx chỉ phục vụ file tĩnh, không phải backend nghiệp vụ.

## 3. Chức năng tối thiểu

| Ứng dụng | Route | Chức năng duy nhất cần xây dựng |
| --- | --- | --- |
| Shell | `/` chuyển đến `/products` | Header ShopLite, menu Sản phẩm / Giỏ hàng / Thanh toán, vùng nội dung, footer, xử lý lỗi tải Remote |
| Product – React | `/products` | Hiển thị 3–4 sản phẩm mẫu, nút thêm vào giỏ |
| Cart – Vue | `/cart` | Hiển thị sản phẩm đã chọn, số lượng, tổng tiền; nút chuyển sang thanh toán |
| Order – Angular | `/checkout` | Hiển thị tổng tiền, form tên và địa chỉ, xác nhận đơn hàng giả lập và xóa giỏ khi thành công |

Luồng demo: chọn sản phẩm → xem giỏ hàng → thanh toán COD giả lập → thông báo đặt hàng thành công.

Mỗi trang hiển thị tên Remote, framework và phiên bản đang chạy (ví dụ `Product | React | v1`). Không cần xây dựng tìm kiếm, bộ lọc, mã giảm giá hoặc phương thức thanh toán bổ sung.

### Quản lý phiên bản tối giản

Chỉ phát triển **một bộ chức năng** cho mỗi Remote. Khi kiểm thử release, tạo artifact v2 bằng một thay đổi giao diện nhỏ so với v1, không cần phát triển thêm tính năng hay nhân đôi source code.

| Remote | Artifact v1 | Artifact v2 dùng để demo |
| --- | --- | --- |
| Product | Tiêu đề xanh dương, nhãn v1 | Tiêu đề xanh lá, nhãn v2 |
| Cart | Tiêu đề xám, nhãn v1 | Tiêu đề cam, nhãn v2 |
| Order | Tiêu đề xanh dương, nhãn v1 | Tiêu đề tím, nhãn v2 |

Các thay đổi màu chỉ mang tính minh họa; chức năng và contract giữ nguyên. Số phiên bản phải nằm trong bundle của chính Remote (hardcode lúc sửa source hoặc inject khi build), không chỉ lấy nhãn từ manifest để giả lập cập nhật.

Vẫn cần giữ hai artifact thật (v1 và v2) của Remote đã thử nghiệm để rollback. Không cần duy trì hai nhánh source hoặc hai bản ứng dụng riêng.

## 4. Tích hợp Shell và Remote

### 4.1. Contract Shell – Remote (v1)

Mỗi Remote expose module `./bootstrap` qua Module Federation, với cùng tên hàm, tham số và quy tắc lifecycle. Đây là contract phiên bản 1, không thay đổi khi release chỉ đổi màu giao diện.

```js
// Interface minh họa bằng JavaScript; không phụ thuộc framework.
export const contractVersion = 1;

export async function mount(element, { navigate, onError }) {
  // element: HTMLElement rỗng do Shell cung cấp.
  // navigate(path): Shell điều hướng đến một route hợp lệ.
  // onError(error): thông báo lỗi runtime nghiêm trọng cho Shell.
  // Render Remote vào element và trả về hàm cleanup.
  return () => {
    // Unmount ứng dụng, hủy listener/timer và giải phóng tài nguyên.
  };
}
```

| Contract | Quy định |
| --- | --- |
| Container | `product`, `cart`, `order`; tên cố định theo Remote |
| Exposed module | `./bootstrap` |
| Contract version | `contractVersion = 1`; Shell từ chối module thiếu hoặc sai version |
| Mount | `mount(element, context)` trả về `Promise<cleanup>` |
| Cleanup | Hàm không tham số, có thể trả Promise; an toàn khi gọi lại |
| Navigation | `navigate(path)` chỉ nhận `/products`, `/cart`, `/checkout`; Shell sở hữu routing |
| Error reporting | `onError(error)` báo lỗi nghiêm trọng của Remote hiện tại cho Shell |
| DOM/CSS | Remote chỉ render vào container của mình; CSS giới hạn phạm vi, không sửa layout Shell |
| Data contract | Cùng key và schema giỏ hàng ở mục 5 |

- React: dùng `createRoot()` và `root.unmount()`.
- Vue: dùng `createApp()` và `app.unmount()`.
- Angular: dùng `createApplication()` và `ApplicationRef.bootstrap(Component, hostElement)` với phần tử host do Remote tạo bên trong container, rồi destroy ứng dụng khi unmount.
- Remote phải tự dọn phần đã khởi tạo nếu mount thất bại trước khi trả cleanup.
- Shell dùng một loader chung: fetch manifest → tải `remoteEntry.js` → khởi tạo share scope → `container.init(scope)` → `container.get('./bootstrap')` → kiểm tra contract → mount.
- Khi đổi route, Shell bỏ qua callback lỗi của Remote đã rời trang, cleanup Remote cũ và xử lý mount bất đồng bộ hoàn tất muộn (cleanup ngay, không gắn lại vào trang hiện tại). Dùng container riêng cho mỗi lần mount để tránh ghi đè DOM mới.
- Mỗi Remote dùng `output.uniqueName` riêng; `publicPath: 'auto'` giúp tải chunk từ đúng thư mục release.

### 4.2. Shared Dependencies (bắt buộc)

Chỉ chia sẻ dependency thực sự dùng chung giữa hai ứng dụng React: **Shell và Product Remote**. Vue và Angular đóng gói framework của mình; không cần ép cả ba framework sử dụng chung runtime.

Cấu hình `shared` trong Module Federation của Shell và Product (ví dụ, lấy phiên bản chính xác từ package.json đã khóa):

```js
const deps = require('./package.json').dependencies;

const shared = {
  react: {
    singleton: true,
    requiredVersion: deps.react,
    strictVersion: true,
  },
  'react-dom': {
    singleton: true,
    requiredVersion: deps['react-dom'],
    strictVersion: true,
  },
  'react-dom/client': {
    singleton: true,
    requiredVersion: deps['react-dom'],
    strictVersion: true,
  },
};

// new ModuleFederationPlugin({ ..., shared })
```

- Khóa cùng phiên bản React/ReactDOM ở Shell và Product; dùng cùng share scope `default`. Nếu dùng JSX runtime tự động, cấu hình chia sẻ cả `react/jsx-runtime` (và `react/jsx-dev-runtime` nếu build dev) với version React tương ứng, hoặc dùng JSX transform cổ điển cho lab.
- Shell khởi tạo share scope bằng `__webpack_init_sharing__('default')` trước khi gọi `container.init(__webpack_share_scopes__.default)`; cache quá trình load/init trong một lần mở trang.
- Dùng async bootstrap cho entry của Shell để tránh tiêu thụ dependency shared quá sớm; không cần `eager: true`.
- Kiểm chứng: khi mở Product, kiểm tra cấu hình, Network hoặc webpack stats và share scope ở chế độ debug; có thể log so sánh tham chiếu module React mà Shell và Product import (`=== true`) để chứng minh dùng chung instance, không chỉ khai báo `shared`.
- Không xây shared UI library, shared global store hay chia sẻ Angular/Vue vì không cần thiết cho mục tiêu lab.

### 4.3. Error Boundary – Ranh giới lỗi (bắt buộc)

Shell có một `RemoteSlot` quản lý trạng thái loading / ready / error. Khi lỗi, thay vùng nội dung bằng thông báo "Không thể tải [Remote]. Vui lòng thử lại hoặc chuyển trang"; Navbar và các route khác vẫn hoạt động. Không cần dashboard, giám sát hay rollback tự động.

| Loại lỗi | Cách xử lý tối thiểu |
| --- | --- |
| Manifest lỗi, script 404, chunk lỗi, shared dependency không tương thích, contract sai | Loader reject; Shell catch và hiển thị fallback |
| Mount bất đồng bộ thất bại | Shell catch Promise rejection; Remote tự dọn phần mount dở |
| React Shell / Product render lỗi | React Error Boundary cho vùng React của Shell; thêm Error Boundary trong React root riêng của Product để báo `onError` |
| Vue runtime lỗi | `app.config.errorHandler` báo `onError` |
| Angular runtime lỗi | Custom `ErrorHandler` báo `onError`; xử lý thêm rejection từ bootstrap |
| Cleanup lỗi | Shell catch, ghi console, bỏ container cũ và cho phép chuyển trang |

Khi nhận `onError` từ Remote đang hoạt động, Shell chuyển vùng nội dung sang fallback và cleanup theo lifecycle; tránh gọi unmount đồng bộ ngay bên trong render/error handler. Cho phép thử lại bằng refresh hoặc chuyển route. Các lỗi event handler/async do ứng dụng tự xử lý và báo lỗi khi cần; React Error Boundary không tự bắt tất cả các lỗi này, cũng không bắt được lỗi của Vue/Angular hay React root khác.

**Demo lỗi tối thiểu:** tạm đổi URL Product trong manifest thành đường dẫn không tồn tại → refresh `/products` → thấy fallback → chuyển sang Cart và Checkout vẫn hoạt động → khôi phục URL Product. Thử thêm lỗi render có chủ đích bằng một dòng `throw new Error('Demo remote error')` trong Product (artifact test riêng, ví dụ `v-error`) rồi rollback về bản ổn định. Kiểm tra handler Vue và Angular bằng lỗi thử có chủ đích khi phát triển nếu cần nghiệm thu đầy đủ. Không cần giữ thêm tính năng lỗi trong bản chính.

Đây là ranh giới lỗi ở mức ứng dụng, không phải sandbox bảo mật: các Remote cùng chạy trong một JavaScript context, nên không bảo đảm cách ly lỗi như vòng lặp vô hạn, sửa global hoặc lỗi làm treo toàn bộ tab.

## 5. Chia sẻ dữ liệu

Dùng `localStorage` cùng origin, key `shoplite-cart`, với cấu trúc JSON thống nhất:

```json
[
  {
    "id": 1,
    "name": "Laptop",
    "price": 15000000,
    "quantity": 1
  }
]
```

Product thêm hoặc tăng số lượng sản phẩm. Cart đọc dữ liệu khi mount và tính tổng. Order đọc giỏ hàng, kiểm tra giỏ không trống và xóa dữ liệu sau khi xác nhận giả lập. Không lưu thông tin khách hàng thật. Không cần global state library hoặc event bus; cũng không bắt buộc hiển thị số lượng giỏ hàng trên Navbar.

## 6. Cấu trúc thư mục

```text
shoplite/
├── apps/
│   ├── shell/             # React
│   ├── product/           # React
│   ├── cart/              # Vue
│   └── order/             # Angular
├── scripts/
│   ├── deploy.js
│   └── rollback.js
├── deployment/            # File tĩnh được Nginx phục vụ
│   ├── index.html          # Shell build output
│   ├── assets/
│   ├── manifest.json
│   └── remotes/
│       ├── product/
│       │   ├── v1/
│       │   └── v2/
│       ├── cart/
│       │   ├── v1/
│       │   └── v2/
│       └── order/
│           ├── v1/
│           └── v2/
├── nginx.conf
├── .gitignore
└── README.md
```

Các thư mục v2 chỉ xuất hiện sau khi deploy phiên bản mới. Mỗi release chứa `remoteEntry.js` và đầy đủ JS/CSS/chunk mà nó cần. Build output Shell nên được tạo ở thư mục tạm rồi publish mà không xóa `deployment/remotes/` hay `manifest.json`.

## 7. Deploy và rollback

### Runtime manifest

Sau khi triển khai lần đầu, `deployment/manifest.json` có nội dung:

```json
{
  "product": "/remotes/product/v1/remoteEntry.js",
  "cart": "/remotes/cart/v1/remoteEntry.js",
  "order": "/remotes/order/v1/remoteEntry.js"
}
```

Shell đọc manifest tại runtime (fetch với `cache: 'no-store'`); không đóng gói URL phiên bản cố định trong Shell build.

### Independent deployment

Lệnh dự kiến:

```bash
node scripts/deploy.js product v2
```

1. Sửa màu tiêu đề và nhãn version của Product thành v2.
2. Script chỉ build ứng dụng Product.
3. Copy đầy đủ artifact vào `deployment/remotes/product/v2/` (không ghi đè v1).
4. Kiểm tra build thành công và `remoteEntry.js` tồn tại trước khi kích hoạt.
5. Cập nhật duy nhất entry `product` trong manifest.
6. Refresh website và kiểm tra màu/nhãn mới.

Sau deploy, manifest trỏ Product tới `/remotes/product/v2/remoteEntry.js`; Cart và Order vẫn ở v1. Shell không build/deploy lại. Tương tự cho Cart và Order.

### Independent rollback

Lệnh dự kiến:

```bash
node scripts/rollback.js product v1
```

1. Kiểm tra artifact Product v1 đã tồn tại.
2. Chuyển duy nhất entry `product` trong manifest về v1.
3. Refresh website và kiểm tra màu/nhãn cũ.

Rollback không sửa source, không build lại, không xóa v2. Dữ liệu giỏ hàng vẫn nằm trong localStorage và không đổi schema giữa các release.

### Quy tắc triển khai tối thiểu

- Chạy các lệnh deploy/rollback tuần tự trong lab, tránh ghi đè manifest đồng thời.
- Kiểm tra tên Remote và version hợp lệ; không ghi đè thư mục release đã publish.
- Ghi manifest qua file tạm rồi rename để tránh trình duyệt đọc JSON đang ghi dở.
- Nginx phục vụ manifest với `Cache-Control: no-store`; file release có URL version riêng và không được ghi đè.
- Nginx cấu hình SPA fallback cho `/products`, `/cart`, `/checkout`; file Remote không tồn tại phải trả 404 thay vì trả `index.html`.
- Refresh toàn bộ trang sau deploy/rollback để tránh dùng lại module đã tải trong runtime cũ. Không cần hot update tức thì cho tab đang mở.

## 8. Thứ tự thực hiện

- [ ] **Bước 1:** Tạo 4 ứng dụng; chuẩn bị build riêng, contract mount/unmount và khóa phiên bản shared React/ReactDOM.
- [ ] **Bước 2:** Xây dựng Shell với 3 route và kiểm thử tích hợp tối thiểu cả React, Vue, Angular (đặc biệt Angular), share scope và RemoteSlot xử lý lỗi trước khi làm nghiệp vụ.
- [ ] **Bước 3:** Hoàn thiện chức năng cơ bản của Product, Cart và Order; kiểm thử luồng mua hàng bằng localStorage.
- [ ] **Bước 4:** Tạo runtime manifest, script deploy/rollback và Nginx; build Shell một lần, publish cả 3 Remote v1.
- [ ] **Bước 5:** Sửa màu/nhãn trên từng Remote để build và deploy v2; rollback từng Remote về v1.
- [ ] **Bước 6:** Kiểm tra Network, shared dependency, lỗi tải/render, artifact Shell không đổi, dữ liệu giỏ hàng còn nguyên; viết README chứa lệnh chạy và kịch bản demo.

Không mở rộng tính năng nếu các tiêu chí cốt lõi đã đạt.

## 9. Kịch bản demo cuối cùng

| Bước | Thao tác | Shell | Product | Cart | Order |
| --- | --- | --- | --- | --- | --- |
| 1 | Khởi chạy, thử luồng mua hàng | v1 | v1 | v1 | v1 |
| 2 | Deploy Product v2, refresh | v1 | **v2** | v1 | v1 |
| 3 | Deploy Cart v2, refresh | v1 | v2 | **v2** | v1 |
| 4 | Deploy Order v2, refresh | v1 | v2 | v2 | **v2** |
| 5 | Rollback Product v1, refresh | v1 | **v1** | v2 | v2 |
| 6 | Rollback Cart v1, refresh | v1 | v1 | **v1** | v2 |
| 7 | Rollback Order v1, refresh | v1 | v1 | v1 | **v1** |
| 8 | Giả lập lỗi tải Product, chuyển sang Cart/Order | v1 | Lỗi / fallback | v1 | v1 |
| 9 | Khôi phục manifest Product v1, refresh | v1 | v1 | v1 | v1 |

Khi demo, mở website, Terminal và DevTools Network. Kiểm tra đường dẫn `remoteEntry.js` theo version, màu sắc/nhãn thật trên giao diện và log build. Có thể so sánh checksum SHA-256 của file JS Shell trước và sau toàn bộ thao tác để chứng minh artifact Shell không thay đổi. Giỏ hàng cần được kiểm tra qua deploy/rollback khi chưa thực hiện đặt hàng (vì đặt hàng thành công sẽ xóa giỏ).

## 10. Tiêu chí nghiệm thu

- [ ] Một website, 1 Shell React, 3 Remote React/Vue/Angular, 3 route.
- [ ] Các Remote được tải và mount tại runtime qua Module Federation.
- [ ] Contract v1 rõ ràng, Shell kiểm tra version, mount/unmount đúng khi chuyển route.
- [ ] Shell và Product thực sự dùng chung React/ReactDOM qua Module Federation singleton; Vue/Angular giữ runtime riêng.
- [ ] RemoteSlot xử lý lỗi load/mount, các adapter báo lỗi runtime; thử lỗi Product mà Navbar và route khác vẫn hoạt động.
- [ ] Điều hướng giữa các Remote hoạt động; luồng mua hàng giả lập dùng localStorage.
- [ ] Mỗi Remote build và deploy riêng; phiên bản mới thực sự có artifact mới và thay đổi hiển thị.
- [ ] Rollback sử dụng artifact cũ, không build lại.
- [ ] Phiên bản của các Remote khác và artifact Shell giữ nguyên khi deploy/rollback một Remote.
- [ ] Không phát triển backend, dashboard hay tính năng vượt phạm vi.

## Tài liệu tham khảo

- Micro Frontends – Cam Jackson: https://martinfowler.com/articles/micro-frontends.html
- Webpack Module Federation: https://webpack.js.org/concepts/module-federation/
- Webpack ModuleFederationPlugin (shared / singleton): https://webpack.js.org/plugins/module-federation-plugin/
- React Error Boundary: https://react.dev/reference/react/Component#catching-rendering-errors-with-an-error-boundary
- Vue Application API: https://vuejs.org/api/application.html
- Angular ErrorHandler: https://angular.dev/api/core/ErrorHandler
- Angular createApplication: https://angular.dev/api/platform-browser/createApplication

---

**Kết luận:** Một bộ chức năng cho mỗi Remote, thay đổi giao diện nhỏ để tạo release mới, lưu artifact theo version và cập nhật runtime manifest để deploy/rollback. Đây là kế hoạch triển khai, chưa phải source code đã build hoặc kiểm thử.
