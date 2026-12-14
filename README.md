# Đi Cùng — Taxi / Wallet · Block 5

Ứng dụng đặt chuyến Taxi theo điểm đón/đến và giờ hẹn, báo giá từ server và thanh toán bằng Wallet qua OAuth2. Có hai mode **Baseline / Full security** chạy song song để đối chiếu cách bảo vệ cùng API. Chạy HTTP localhost theo yêu cầu; không cần chứng chỉ hay Docker.

## Chạy ứng dụng

Cần Node.js **22.17+** và npm. Đã kiểm chứng trên Windows với Node **22.17.1**, npm **10.9.2**. Từ PowerShell:

```powershell
Set-Location E:\AdvanceWeb\Block-5\AdvanceWeb_Assigment
npm.cmd ci --include=dev
npm.cmd run dev
```

`dev` tự setup lần đầu, sinh khóa/secret, seed Alice/Bob và mở **6 process**. Khi thấy đủ 6 dòng địa chỉ, mở:

- **Full security:** [http://localhost:5103](http://localhost:5103)
- **Baseline:** [http://localhost:4103](http://localhost:4103)

Giữ terminal chạy, dừng bằng **Ctrl+C**. Luôn dùng hostname `localhost` đúng như callback đăng ký, tránh đổi sang `127.0.0.1` trong browser.

Cài đầy đủ devDependencies bằng `--include=dev` để có TypeScript (`tsc`) và `tsx`. Khi clone về, chưa cần có sẵn database: lệnh `dev` tự tạo thư mục `.local/`, các database SQLite và dữ liệu mẫu trong lần chạy đầu.

## Dùng ứng dụng đặt chuyến

1. Tab **Đặt chuyến**: chọn điểm đón/đến, ngày và giờ Việt Nam rồi **Xem giá**. Giá do server tính từ tuyến và khung giờ, giữ 10 phút. Chọn giờ theo mốc 30 phút, trước ít nhất 30 phút, tối đa 7 ngày.
2. **Xác nhận & thanh toán**: đăng nhập Taxi `alice / Taxi-alice-2026!` nếu cần, kiểm tra lại báo giá và xác nhận. Lần đầu cần quyền, đăng nhập Wallet `alice / Alice-demo-2026!` rồi consent. Chuyến sau dùng quyền còn hiệu lực; server refresh khi cần, chỉ yêu cầu liên kết lại nếu thiếu/hết quyền.
3. Chỉ sau charge thành công mới hiện **Đã xác nhận**. **Chuyến của tôi** đọc chuyến đã lưu từ API, có giờ đón/giá/trạng thái và nút tiếp tục thanh toán cho chuyến lỗi. Retry giữ nguyên chuyến/key, không tự tạo vé mới.
   Đặt lại cùng điểm đón/đến và ngày giờ trong cùng tài khoản, kể cả lấy báo giá mới, sẽ trả chuyến đã có và không trừ thêm tiền. Chuyến cũ chưa thanh toán cần xử lý/retry tại chi tiết chuyến. Khác ngày/giờ/điểm hoặc tài khoản vẫn là chuyến riêng; các khoản trừ từ booking trùng trong lịch sử không tự hoàn lại.
4. **Ví của tôi**: xem số dư, liên kết/cấp lại quyền hoặc mở quản lý quyền tại Wallet AS. Gỡ quyền chặn refresh ở secure; access token còn hạn theo policy đã công bố.
   Khi quay lại Taxi, trạng thái quyền được kiểm tại AS và tự cập nhật khi trang hiển thị. Quyền đã gỡ/hết hạn yêu cầu liên kết lại; mất kết nối AS hiển thị chưa xác minh và chặn thanh toán mới, không tự xóa liên kết. Việc kiểm tra trạng thái không refresh token.
5. **Kiểm thử**: preset chỉ điền form để bạn thao tác qua API sản phẩm thật. Case protocol khó thao tác có nút gửi HTTP tới AS/Wallet thật; không có API dựng response theo case. M2M baseline có thể trừ 1.000đ từ ví Alice, UI có giải thích trước khi chạy.
6. **Chi tiết kỹ thuật**: chỉ mở khi cần xem Request / Response, sequence diagram, job và nhật ký thao tác của tài khoản hiện tại. Bấm mũi tên để mở payload đã che; Escape đóng. Trang chính không gom diagnostics/log toàn cục.
7. Job sau logout nằm trong Kiểm thử: lấy báo giá → xác nhận lên lịch → cấp quyền nếu cần → đăng xuất Taxi. Job chờ token hết hạn thật rồi refresh/charge. Đăng nhập lại để xem chuyến; không trả dữ liệu riêng cho browser đã logout.

Giá seed: tuyến Bến Thành → sân bay 45.000đ; cao điểm 07:00–09:00 / 17:00–19:00 thêm 15.000đ; ban đêm 22:00–06:00 thêm 20.000đ. Đây là dữ liệu local, không phải giá thị trường. Một người mỗi chuyến; chưa tích hợp bản đồ, tài xế, hủy/hoàn tiền hoặc nhà cung cấp ngoài.

Kế hoạch và quyết định: [UI-PLAN.md](UI-PLAN.md). Contract mới: [API_FLOW.md](docs/API_FLOW.md). Kịch bản thao tác: [DEMO.md](docs/DEMO.md).

## Các server

| Thành phần | Baseline | Full security | Vai trò |
|---|---|---|---|
| Wallet AS | `http://localhost:4101` | `http://localhost:5101` | Login, consent, `/authorize`, `/token`, JWKS, gỡ quyền |
| Wallet API | `http://localhost:4102` | `http://localhost:5102` | Balance, charges, rates; verify JWT và quyền |
| Taxi/dashboard | `http://localhost:4103` | `http://localhost:5103` | OAuth client library, session, vault, job và UI |

Cả sáu process chỉ bind `127.0.0.1`. Baseline và secure có issuer, key, secret, database và cookie name riêng. Có thể chạy từng mode bằng `npm.cmd run dev:baseline` / `npm.cmd run dev:secure`; tab mode còn lại chỉ hoạt động khi mode đó cũng đang chạy.

## Kiểm tra vừa đủ và tạo evidence

`test` và `test:e2e` tự khởi động hai mode trên DB/cổng riêng, không cần dev chạy và không tiêu số dư dữ liệu tương tác. Chạy:

```powershell
npm.cmd run build
npm.cmd test
npm.cmd run test:e2e
```

`test` kiểm giá/giờ, migration, hết báo giá sau consent, thiếu số dư và luồng đặt chuyến/idempotency/ownership trên hai mode. Nếu muốn chạy `attacks` riêng, cần giữ `npm.cmd run dev` ở terminal khác. Lệnh này chạy 8 tình huống nhanh; thêm `--all` để có tình huống thứ 9 chờ code hết hạn **61 giây thật**.

```powershell
npm.cmd run attacks -- --target baseline
npm.cmd run attacks -- --target secure --all
npm.cmd run evidence:submission
```

- `test:e2e`: Edge headless đi qua báo giá → login Taxi có mật khẩu → xác nhận → consent → thanh toán, chuyến sau dùng lại quyền, sáu case HTTP, retry, tab kỹ thuật, mobile và response đến muộn sau logout. Ảnh/kết quả tại `evidence/ui-product/`. Nếu thiếu Edge: `npx.cmd playwright install msedge`.
- `evidence:submission`: tự khởi động lab riêng ở cổng **6101–6103 / 7101–7103**, data `.local/evidence/<run-id>/`; không cần dev đang chạy và không sửa dữ liệu demo. Chạy khoảng 2–3 phút vì giữ TTL thật. Xuất `REPORT.html`, JSON trước/sau, redirect trace, log offline job, grant table, source hashes và manifest vào `evidence/<run-id>/`.
- `build` chỉ typecheck TypeScript; app chạy bằng `tsx`, không có bundle frontend.

Không cần thêm hàng loạt unit test để sử dụng dashboard. Các script tập trung vào luồng demo và những kiểm tra đề yêu cầu. Kết quả chạy và giới hạn được ghi tại [PROGRESS.md](PROGRESS.md).

## Dữ liệu và reset

Trong UI, đăng nhập Taxi → **Kiểm thử → Reset dữ liệu mode này**. Hộp thoại ghi rõ tác động lên mọi tài khoản trong mode đang mở. Bấm Hủy không đổi dữ liệu; Xác nhận sẽ dừng ba service của mode đó, xóa dữ liệu thực hành, seed lại và khởi động lại tự động. Ví về 1.000.000đ, chuyến/job/grant/phiên cũ bị xóa; khóa/cấu hình và mode còn lại được giữ. Sau reset cần đăng nhập lại. Chạy app bằng `npm.cmd run dev` hoặc `dev:baseline` / `dev:secure` để supervisor điều phối; nút từ chối khi đang xử lý thanh toán/case.

`npm.cmd run setup:local` chạy lại an toàn, không đổi key, secret, số dư hay job đang có. `.local/` chứa private key, client secret, AES vault key và SQLite; đã gitignore. Runner nạp config nhạy cảm qua biến môi trường `LAB_CONFIG` cho từng process. Không commit hoặc gửi thư mục này.

Để trở về số dư mẫu 1.000.000đ và xóa job/session/consent thử nghiệm, **dừng dev bằng Ctrl+C**, rồi:

```powershell
npm.cmd run reset:demo
npm.cmd run dev
```

Reset giữ key/client secrets, chỉ xóa bốn database của mỗi mode và seed lại dữ liệu giả. Evidence đã xuất không bị xóa.

## Stack và bảo mật

| Thư viện | Phiên bản đã dùng |
|---|---|
| Fastify | 5.12.7 |
| `openid-client` | 6.8.8 |
| `jose` | 6.2.13 |
| Argon2 | 0.44.0 |
| `better-sqlite3` | 12.11.1 |
| TypeScript / tsx | 5.9.3 / 4.23.15 |
| Playwright | 1.64.1 |

Full: exact redirect match, scope/grant allowlist, PKCE S256, Basic client auth, hashed one-time code, ES256/JWKS, token TTL, refresh rotation/reuse detection, consent checks, principal guard, transactional idempotency, CSRF, opaque server session và AES-GCM token vault. Chi tiết tại [AS_CHECKLIST](docs/AS_CHECKLIST.md), [TOKEN_CONTRACT](docs/TOKEN_CONTRACT.md), [REVOCATION_POLICY](docs/REVOCATION_POLICY.md), [TRADEOFFS](docs/TRADEOFFS.md).

HTTP là lựa chọn chủ động cho bài local theo yêu cầu. Cookie dùng HttpOnly + SameSite=Lax, không có Secure; library OAuth chỉ cho phép HTTP trong cấu hình loopback này. “Full security” mô tả kiểm tra OAuth của bài, không có nghĩa đã đạt tiêu chuẩn hệ thống tiền thật.

## Cấu trúc

```text
apps/       wallet-as.ts, wallet-api.ts, taxi.ts — ba entrypoint/process
shared/     config, SQL, pricing/migration, crypto, HTTP/session, OAuth library, fixtures và cases
public/     dashboard HTML/CSS/JS; không phụ thuộc CDN
scripts/    setup, supervisor, smoke, UI, attacks, evidence, reset
docs/       contract, checklist, policy, demo và trade-offs
evidence/   kết quả đã che và ảnh browser
Plan.md     thiết kế trước implementation + điều chỉnh theo yêu cầu mới
```

Nguồn đề: [Block 5 — Ủy quyền OAuth2 Taxi / Wallet](https://pub.nndkhoa9.win/webadv/w3/block-05-assignment.html), có snapshot tại `assignment-block-05.html`.
