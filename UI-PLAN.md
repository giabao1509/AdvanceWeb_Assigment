# Kế hoạch refactor Block-5 thành ứng dụng đặt chuyến Taxi

Ngày: 29/10/2026. Trạng thái: **đã triển khai và kiểm tra API/browser local; evidence TTL và chi tiết kết quả tại PROGRESS.md**. Chưa nghiệm thu trực tiếp với người dùng/giảng viên.

Tài liệu này thay định hướng UI trong `Plan.md` tại những điểm khác biệt. Các yêu cầu OAuth, baseline/full security và kiểm chứng của bài vẫn được giữ; thay đổi về consent được mô tả rõ bên dưới. Người dùng đã yêu cầu triển khai sau khi lập kế hoạch.

## 1. Mục tiêu và các quyết định đã chốt

Hoàn thiện một luồng sản phẩm: **chọn điểm đón/đến và giờ hẹn → nhận giá → xác nhận → thanh toán bằng Wallet → xem chuyến đã đặt**. Áp dụng cách tổ chức sản phẩm của Block-6: thao tác nghiệp vụ là nội dung chính, thông tin kỹ thuật chỉ mở khi cần.

| Nội dung | Quyết định của người dùng |
| --- | --- |
| Sản phẩm | Đặt chuyến Taxi theo điểm đón, điểm đến và giờ hẹn |
| API thật | API nghiệp vụ tự xây, đọc/ghi DB và thực thi kiểm tra thực; cho phép seed dữ liệu ban đầu |
| Hành khách | Một người, một vé mỗi lần; chưa chọn ghế |
| Giá | Giá cơ bản theo tuyến cộng phụ phí theo khung giờ; server tính và trả chi tiết |
| Hiệu lực báo giá | Giữ giá trong 10 phút |
| Ví | Liên kết một lần, chuyến sau dùng quyền còn hiệu lực; chỉ xin lại khi cần |
| Case mẫu | Preset điền dữ liệu/điều hướng; người dùng thực hiện thao tác thật. Case protocol khó thao tác có nút chạy HTTP thật ở tab kiểm thử |
| Quan sát kỹ thuật | Request, response, log và sequence diagram trong tab riêng |

Các giá trị mặc định đề xuất cho implementation, có thể chỉnh mà không đổi kiến trúc:

- UI tiếng Việt, giữ HTML/CSS/JavaScript và Fastify/SQLite hiện có.
- Chọn điểm từ danh mục có trong DB; API chỉ trả tuyến đang phục vụ giữa hai điểm. Chưa tích hợp bản đồ, geocoding hoặc địa chỉ tự do.
- Giờ hẹn là ngày + giờ xuất phát tại Việt Nam, hiển thị rõ múi giờ. Dùng slot 30 phút, trước giờ đón ít nhất 30 phút và đặt trong 7 ngày tới; server là nơi kiểm tra giới hạn.
- Seed đề xuất: ít nhất 4 điểm, 6 tuyến có hướng, đủ giờ thường/cao điểm/ban đêm để thử chênh lệch giá. Không tự suy ra tuyến ngược được phục vụ.
- Chưa thêm điều phối tài xế, trạng thái xe đang đến, hủy/hoàn tiền hoặc thay đổi chuyến đã thanh toán. “Đã xác nhận” nghĩa là hệ thống đã lưu chuyến và thanh toán thành công.
- Giữ baseline/full security; mặc định giới thiệu full security. Đổi mode điều hướng sang hệ thống riêng và tải lại dữ liệu đúng mode, không tự gửi lại thao tác ghi.

## 2. Hiện trạng đã kiểm tra

- `public/index.html` đặt các thẻ Taxi/AS/API, case, phản hồi server, job và log trên cùng trang với đặt vé; chọn chuyến bằng một dropdown.
- `scripts/setup.ts` seed hai tuyến có giá cố định. Catalog `trips` chưa có lịch hẹn, khung phụ phí hoặc báo giá giữ giá.
- `apps/taxi.ts` có API catalog, booking intent, booking, retry và Wallet. Booking đọc giá từ DB phía server; mỗi intent hiện đều bắt đầu OAuth và booking chỉ chấp nhận intent đã được cấp quyền.
- `shared/cases.ts` và `shared/fixtures.ts` đã gửi HTTP đến API OAuth/Wallet thực. Route `/testing/cases/:id/runs` là bộ điều khiển kiểm thử, không phải implementation thanh toán riêng. Cần giữ nguyên nguyên tắc này khi đổi UI.
- `/api/state` hiện gom cả dữ liệu sản phẩm và log/health từ ba service; chỉ ẩn phần log bằng CSS chưa tách được việc thu thập kỹ thuật khỏi luồng chính.
- Block-6 tham chiếu từ `UI-PLAN.md` và `public/index.html`: luồng project/task, form nghiệp vụ, preset hỗ trợ thao tác, chi tiết kỹ thuật mở riêng. Không sao chép cơ chế đăng nhập demo không mật khẩu của Block-6 sang Block-5.

Giới hạn khảo sát: graph Block-5 có metadata đã thay đổi và không index `public/`, `scripts/`. Những kết luận trên được đối chiếu trực tiếp source/config; không suy ra tính đầy đủ từ graph. Chưa chạy app hoặc test mới trong lượt lập kế hoạch.

## 3. Cấu trúc giao diện

| Tab | Nội dung | Mặc định |
| --- | --- | --- |
| Đặt chuyến | Điểm đón/đến, ngày giờ, báo giá, xác nhận và thanh toán | Mở đầu tiên |
| Chuyến của tôi | Danh sách chuyến, chi tiết, trạng thái thanh toán, tiếp tục xử lý chuyến lỗi | Chỉ dữ liệu tài khoản hiện tại |
| Ví của tôi | Trạng thái liên kết, số dư, liên kết/gỡ quyền; thông báo cần cấp lại quyền | Không hiện token hoặc TTL kỹ thuật |
| Kiểm thử | Preset nghiệp vụ và công cụ chạy case protocol; so sánh baseline/full | Chỉ mở khi chọn |
| Chi tiết kỹ thuật | Lịch sử thao tác; Request/Response, Sequence diagram, Logs và job kỹ thuật | Đóng khi vào app |

Thanh trên cùng có tài khoản, đăng nhập/đăng xuất và lựa chọn mode gọn. Các thẻ giải thích ba service, địa chỉ server, TTL token, counter charge, refresh thủ công và offline-job demo chuyển về hai tab phụ.

Thông báo sản phẩm nằm ngay ở form hoặc chi tiết chuyến: “Đã đặt chuyến”, “Chưa thanh toán”, “Cần liên kết lại ví”. HTTP status và JSON xem ở tab kỹ thuật. Validation gắn với trường nhập và giữ dữ liệu người dùng; lỗi thanh toán giữ chuyến để có thể tiếp tục.

## 4. Luồng chính

1. Người dùng mở Đặt chuyến, chọn điểm đón/đến và ngày giờ. Có thể xem tuyến và giá trước đăng nhập.
2. Bấm Xem giá: UI gửi request thật, server kiểm tuyến, thời gian và tính giá. Hiện tuyến, giờ hẹn, giá cơ bản, phụ phí, tổng tiền và thời điểm hết hiệu lực.
3. Người dùng kiểm tra thông tin và bấm Xác nhận & thanh toán. Nếu chưa đăng nhập Taxi, chuyển đến login có mật khẩu hiện có; sau login quay lại bản nháp và kiểm tra lại báo giá, không tự thanh toán chỉ vì vừa đăng nhập xong.
4. Server tạo intent từ báo giá còn hạn, gắn user/session, snapshot giá/tuyến/giờ. Chưa tạo charge.
5. Nếu đã liên kết ví với quyền phù hợp, server dùng quyền hiện hữu; access token hết hạn thì refresh phía server. Nếu chưa liên kết hoặc refresh bị từ chối do hết quyền/revoke, yêu cầu login/consent tại AS rồi quay lại đúng intent.
6. Khi cần consent, nút ban đầu và phần xác nhận nói rõ sẽ tiếp tục thanh toán sau cấp quyền. Callback chỉ tiếp tục đúng intent đã xác nhận; tải lại callback hoặc bấm lại không tạo thêm vé/charge.
7. Trước khi tạo chuyến/thanh toán, server kiểm lại hiệu lực giá và giờ hẹn. Nếu hết hạn, trả về bước báo giá để người dùng xác nhận lại; không tự lấy giá mới rồi trừ tiền.
8. Tạo booking + job trong transaction và gửi charge bằng key ổn định. Chỉ hiện Đã xác nhận sau kết quả thanh toán thành công; lỗi/timeout hiện trạng thái thực, không suy đoán thành công.
9. Trang kết quả hiển thị mã chuyến/vé, điểm đón/đến, giờ hẹn, giá đã chốt và trạng thái. Có Xem chuyến và Đặt chuyến khác; mặc định không bung log/sơ đồ.

“Thử thanh toán lại” gắn với đúng chuyến lỗi. Gửi lại chuyến đã xác nhận để chứng minh idempotency nằm trong tab Kiểm thử và không được gọi là đặt chuyến mới.

## 5. Giá và dữ liệu

Tách rõ **tuyến phục vụ**, **báo giá**, **chuyến đã đặt**; không tiếp tục dùng một `trip_id` cho nhiều ý nghĩa.

| Dữ liệu dự kiến | Trách nhiệm |
| --- | --- |
| `locations` | ID, tên điểm, trạng thái phục vụ |
| `routes` | Điểm đi/đến có hướng, giá cơ bản theo VND |
| `fare_rules` | Khung giờ và khoản phụ phí, phiên bản quy tắc |
| `fare_quotes` | ID, tuyến, giờ hẹn, breakdown, tổng tiền, thời điểm hết hạn và liên kết intent |
| `booking_intents` mở rộng | User/session, quote, trạng thái xác nhận/cấp quyền và booking/job liên quan |
| `bookings` mở rộng | Snapshot điểm đón/đến, giờ hẹn, giá cơ bản/phụ phí/tổng, quote/route và trạng thái |

- Tiền lưu số nguyên VND. Giá cơ bản + một phụ phí của khung giờ áp dụng; quy tắc và thứ tự chọn được kiểm tra phía server.
- Cấu hình đề xuất cho seed: giờ thường phụ phí 0đ; cao điểm 07:00–09:00 và 17:00–19:00 phụ phí 15.000đ; ban đêm 22:00–06:00 phụ phí 20.000đ. Đây là giá giả định cho sản phẩm local, không phải báo giá thị trường.
- Ranh giới khung giờ dùng đầu bao gồm/cuối loại trừ; ban đêm đi qua nửa đêm được xử lý rõ. Giá theo giờ hẹn, không theo giờ bấm nút.
- Báo giá hết hạn khi thời gian server đạt `expires_at`. Đăng nhập hoặc consent không gia hạn mốc 10 phút.
- Cho phép báo giá trước login; ID khó đoán, không chứa thông tin riêng. Khi xác nhận, claim quote một lần vào intent đúng user/session. Không cho user khác claim lại quote đã gắn intent.
- Giá gửi từ browser chỉ phục vụ hiển thị; server dùng snapshot đã lưu. Thay đổi form làm bỏ chọn báo giá cũ. Khi giá/quy tắc thay đổi, quote chưa hết hạn vẫn giữ giá đã cam kết, trừ khi tuyến đã ngừng phục vụ hoặc giờ hẹn không còn hợp lệ.
- Mỗi quote dùng cho một intent/chuyến. Gửi lại cùng intent trả chuyến cũ; Đặt chuyến khác lấy quote mới.
- Migration bổ sung không reset DB; giữ vé cũ cùng giá/tuyến cũ. Dữ liệu lịch sử thiếu giờ hẹn hiển thị “Chưa ghi nhận”, không tạo giờ giả. Seed chạy lại không ghi đè cấu hình đã có.

## 6. Hợp đồng API dự kiến

Các đường dẫn dưới đây đã có trong implementation; contract cuối, bao gồm đọc lại quote sau login, tại `docs/API_FLOW.md`.

| API | Vai trò và điều kiện |
| --- | --- |
| GET `/api/locations` | Danh mục điểm đang phục vụ |
| GET `/api/routes?origin_id=...&destination_id=...` | Tuyến hợp lệ giữa hai điểm, không dựng tuyến ở frontend |
| POST `/api/fare-quotes` | Nhận route + giờ hẹn; trả ID, breakdown, tổng tiền và hạn 10 phút; validation và giới hạn tần suất |
| GET `/api/fare-quotes/:id` | Đọc lại quote từ server sau login/OAuth, không lấy giá từ browser storage; không trả intent/user |
| POST `/api/booking-intents` | Session + CSRF; nhận quote, xác minh/claim và snapshot; trả bước tiếp theo theo liên kết ví |
| POST `/api/bookings` | Session + CSRF + intent đã xác nhận + quyền Wallet phù hợp; kiểm giá/giờ, tạo chuyến và job một lần |
| GET `/api/bookings`, GET `/api/bookings/:id` | Danh sách/chi tiết chỉ của chủ chuyến; trả dữ liệu chuyến và trạng thái thực |
| POST `/api/bookings/:id/retry` | Chủ chuyến + CSRF; cùng snapshot/key, không tính lại giá cho chuyến đã tạo |
| POST `/oauth/start`, GET `/oauth/callback` | Liên kết/cấp lại quyền, có thể tiếp tục intent hợp lệ |
| POST `/api/wallet/balance`, POST `/api/wallet/refresh` | Giữ server-side token/guard; refresh thủ công là công cụ kỹ thuật |
| GET `/api/state` điều chỉnh | Chỉ dữ liệu bootstrap cần cho sản phẩm; không mặc định gom log/trace của mọi service |
| API diagnostics riêng, chốt path khi triển khai | Lấy lịch sử/trace/log theo phiên/quyền hiện có khi mở tab kỹ thuật; không tham gia quyết định nghiệp vụ |

Lỗi phân biệt rõ: tuyến không phục vụ, giờ không hợp lệ, quote hết hạn/đã dùng, cần liên kết ví, consent bị từ chối, số dư không đủ, thanh toán đang xử lý và kết quả thanh toán chưa xác định. Trả mã lỗi ổn định để UI dịch thành thông báo, không dò chuỗi log để xác định trạng thái.

`GET /api/trips` hiện có: rà mọi consumer trong smoke/UI/evidence trước khi đổi. Có thể giữ adapter catalog tạm trong quá trình chuyển đổi; mọi consumer hoàn tất phải dùng contract mới và không mặc định đặt tuyến Bến Thành khi thiếu input.

## 7. Liên kết ví, consent và thanh toán

- Thay điều kiện “mỗi intent đều phải có consent mới” bằng “intent đã được người dùng xác nhận và có grant Wallet hợp lệ với scope cần thiết”. Không chỉ kiểm cờ linked trong UI.
- Grant được gắn user Taxi và chủ ví thực; hiển thị ví sẽ thanh toán trong bước xác nhận. Không tự chuyển sang ví seed khi API lỗi.
- Dùng lock refresh theo user và xử lý refresh rotation/reuse hiện có; request thất bại cần liên kết lại không được lặp vô hạn.
- Gỡ quyền tại Wallet AS: refresh bị từ chối và ứng dụng yêu cầu liên kết lại. Access token còn hạn tiếp tục theo policy revocation đã công bố; không hứa revoke có hiệu lực tức thì nếu backend chưa hỗ trợ.
- Deny consent không tạo booking/charge. Intent cũ không được tự thanh toán sau logout, đổi tài khoản hoặc callback sai phiên.
- Khi Wallet đã nhận charge nhưng Taxi mất response, giữ trạng thái chờ đối soát/thử lại với cùng key. Không sinh key mới để “khắc phục” timeout.
- Chuyến đã trả tiền giữ nguyên snapshot; retry sau lỗi quyền không làm chuyến confirmed chuyển sang thất bại.
- Offline job vẫn là yêu cầu bài: chuyển sang tab Kiểm thử, có giải thích và xác nhận riêng. Tạo snapshot hợp lệ lúc lên lịch, sau đó chờ token hết hạn thật, logout và refresh/charge bằng grant đã cấp; việc quote hết hạn sau khi booking/job được tạo không đổi giá chuyến đó.

## 8. Case mẫu và thông tin kỹ thuật

- Preset nghiệp vụ chỉ điền form/mở tài nguyên: cùng tuyến giờ thường/cao điểm, tuyến khác, ví chưa liên kết, xem một chuyến đã có. Preset không tự tạo vé hoặc trừ tiền.
- Các điều kiện như số dư không đủ chỉ được giới thiệu khi dữ liệu hiện tại đáp ứng; không sửa số dư lén để tạo kết quả. Nếu cần reset, dùng công cụ riêng có xác nhận và hướng dẫn dừng app theo cơ chế hiện có.
- Case protocol như sai verifier, replay code/refresh và M2M tiếp tục gửi request tới `/authorize`, `/login`, `/consent`, `/token`, Wallet API thật. Mỗi case mô tả request sẽ gửi và tác động có thể xảy ra trước khi chạy.
- Có thể giữ `/testing/cases/:id/runs` làm orchestrator; không thêm route nghiệp vụ “luôn trả lỗi/thành công” theo case. Expected behavior chỉ là đối chiếu sau response thực, không điều khiển response.
- Fixture xin grant qua login/consent HTTP thật; tách grant khỏi chuyến của người dùng. Những case có thể charge ở baseline cần thông báo rõ và dùng dữ liệu test riêng khi chạy bộ kiểm chứng tự động.
- Mỗi thao tác có correlation ID xuyên Taxi/AS/API; lịch sử kỹ thuật chọn theo thao tác/chuyến/case. Polling và đọc nền không ghi đè kết quả người dùng đang xem.
- Sơ đồ sinh từ sự kiện/request thực đã ghi nhận. Bước chưa capture không được vẽ như đã quan sát; đánh dấu trace thiếu nếu thu thập thất bại. Lỗi thu thập trace không đổi kết quả đặt chuyến.
- Request/response/log được che token, secret, cookie, password, code, verifier và dữ liệu nhạy cảm phía server. Không gửi raw token về browser để vẽ sơ đồ.
- Chỉ tải diagnostics đầy đủ khi mở tab hoặc chọn thao tác; có thể tiếp tục ghi trace phía server để xem lại. Rà endpoint log hiện có và giới hạn theo quyền, không trả log của người khác do chỉ lọc ở frontend.
- Khi đổi tài khoản/mode, xóa dữ liệu riêng, bản nháp xác nhận và lịch sử kỹ thuật cũ; hủy/bỏ response đến muộn từ ngữ cảnh trước. Bản nháp công khai để tiếp tục login chỉ là dữ liệu điền form, không có quyền đặt chuyến.

## 9. Thứ tự triển khai

| Bước | Công việc / file dự kiến | Điều kiện hoàn tất |
| --- | --- | --- |
| 1 | Chốt contract và migration; `scripts/setup.ts`, `docs/API_FLOW.md`, module pricing mới trong `shared/` | Có tuyến/giờ/quote rõ ràng, nâng cấp DB cũ an toàn, kiểm giá và thời gian phía server |
| 2 | API giá/intent/booking; `apps/taxi.ts`, module booking tách khi cần, `shared/oauth-client.ts` nếu cần | Đặt qua API mới, dùng lại grant, giá không bị sửa phía client; retry không charge thêm |
| 3 | Luồng Đặt chuyến và Chuyến của tôi; `public/index.html`, `public/style.css`, `public/dashboard.js` hoặc các module tách từ nó | Người dùng đi hết luồng bằng form/nút, dữ liệu từ API thật, phục hồi login/OAuth đúng ngữ cảnh |
| 4 | Ví, Kiểm thử và Chi tiết kỹ thuật; `public/`, `shared/cases.ts`, `shared/fixtures.ts`, diagnostics Taxi | Preset dùng API chung; log/sequence tách tab, không ghi đè kết quả; offline demo giữ đúng semantics |
| 5 | Kiểm chứng và tài liệu; `scripts/smoke.ts`, `scripts/ui.ts`, `scripts/attacks.ts`, `scripts/evidence.ts`, README/DEMO/PROGRESS/Report | Có evidence mới cho thay đổi backend và UI, ghi rõ test thực sự đã chạy |

Giữ thay đổi cục bộ, ưu tiên tách pricing/booking/state/API/render theo trách nhiệm khi cần; không thêm framework chỉ để đổi giao diện. Không commit/push trong phạm vi kế hoạch này.

## 10. Kiểm chứng và tiêu chí nghiệm thu

**API và dữ liệu**

- Cùng tuyến, hai giờ hẹn khác khung trả breakdown/tổng khác đúng quy tắc DB; kiểm các ranh giới giờ cao điểm, ban đêm qua ngày, thời gian quá khứ và mốc hết quote.
- Giá do client sửa không ảnh hưởng số tiền charge. Quote hết hạn lúc consent quay lại yêu cầu xác nhận giá mới; không trừ tiền.
- Phiên mới → đăng nhập Taxi → consent Wallet → booking confirmed. Chuyến thứ hai dùng grant còn hiệu lực mà không hỏi consent lại.
- Access token hết hạn refresh thật; grant bị revoke/refresh từ chối yêu cầu cấp lại quyền. Deny không tạo booking hoặc charge.
- Hai request đồng thời/click hai lần cùng intent tạo một booking/job; retry/timeout giữ key và một charge. Kiểm quote không được dùng cho intent thứ hai.
- Người khác không đọc/retry chuyến hoặc xem diagnostics riêng; đổi session không dùng được intent cũ.
- Migration giữ vé và giá lịch sử, không giả dữ liệu giờ hẹn; restart giữ dữ liệu; seed không reset ví/chuyến.

**Browser**

- Màn hình đầu tiên tập trung vào đặt chuyến; điểm/ngày/giờ/giá đều thao tác bằng UI, không cần nhập ID/JSON.
- Kiểm end-to-end từ chọn tuyến đến xem chi tiết chuyến; quay lại login/OAuth không mất ngữ cảnh hoặc tự đặt thêm chuyến.
- Không có tuyến, giờ không hợp lệ, quote hết hạn, thiếu quyền, số dư không đủ và lỗi mạng đều có hướng xử lý; chưa confirmed thì không hiện thành công.
- Log/request/response/sequence chỉ hiện khi mở tab kỹ thuật; kiểm Network để xác nhận trang chính không gọi diagnostics đầy đủ.
- Preset chỉ chuẩn bị form; bấm xác nhận mới gọi mutation thật. Case protocol hiển thị status/body thực và dùng cùng API như luồng sản phẩm.
- Chuyển tài khoản/mode khi request đang chạy không hiện dữ liệu cũ. Polling không ghi đè form/báo giá hoặc thao tác đang chọn xem.
- Desktop/mobile không tràn ngang, label và lỗi form rõ ràng, tab dùng bàn phím, focus được khôi phục; không JS/CSP error hoặc credential leak.

**Bảo toàn bài Block-5**

- Chạy typecheck, API smoke và browser E2E phù hợp thay đổi trên cả baseline/full security.
- Chạy lại attack suite và evidence có TTL thật trên data/cổng riêng vì consent/token/booking thay đổi; kiểm offline job sau logout, rotation/replay, revocation và idempotency.
- Không dùng evidence cũ để khẳng định refactor đã PASS; cập nhật manifest/source hash và ghi hạn chế còn lại trong PROGRESS.

Các lệnh kiểm chứng: `npm.cmd run build`, `npm.cmd test`, `npm.cmd run test:e2e`, attacks theo từng mode và `npm.cmd run evidence:submission`. Kết quả thực tế, snapshot và giới hạn tại `PROGRESS.md`; nghiệm thu UI trực tiếp của người dùng là bước riêng sau local verification.

## 11. Điều chỉnh khi triển khai

- Dùng bảng routes cho catalog có hướng; `/api/trips` chỉ còn adapter đọc, không cho phép tạo intent thiếu quote. Không tự lấy tuyến mặc định.
- Tách tính giá/migration tại `shared/pricing.ts`. Giữ renderer sequence hiện có, thay luồng điều khiển và form sản phẩm.
- Diagnostics không forward log toàn cục AS/Wallet; chỉ trả trace/job thuộc user và OAuth result của phiên. Correlation dùng nhóm intent/job cùng trace AS gắn hash state, chưa có distributed tracing riêng.
- Kiểm quote hết hạn và thiếu số dư dùng fixture trên DB riêng, không thêm endpoint chỉnh điều kiện theo case. Bộ TTL chính vẫn chờ thời gian thật.
- Chưa kiểm tải/HA, power-loss, hoặc mất response ngay sau Wallet commit bằng fault injection. Idempotency được kiểm qua request đồng thời và gửi lại thực tế; không coi đó là bằng chứng mọi dạng lỗi mạng đã được mô phỏng.

## 12. Rà soát trạng thái sau phản hồi người dùng

- Bổ sung kiểm tra grant thật tại AS, không dùng refresh để polling. UI đồng bộ khi quay lại trang, mở Ví/Đặt chuyến, sau lỗi thao tác và mỗi 5 giây khi trang hiển thị. Phân biệt revoked/expired/unavailable; chặn dùng grant đã biết revoked nhưng giữ policy access-token TTL của Wallet API.
- Chặn intent đã xác nhận trước revoke ở bước tạo booking; intent còn hạn có thể xin consent mới để tiếp tục, không tạo vòng lặp lỗi bằng trạng thái authorized cũ.
- Response báo giá không được gắn lại vào form đã thay đổi. Lỗi mạng không đánh dấu sai trường điểm đến; trạng thái sau lỗi/after retry được đọc lại từ server.
- Chi tiết chuyến đang mở cập nhật cùng dữ liệu mới; lịch sử diagnostics thay thế trace/status đã cũ theo cùng job ID. Chuyển ngữ cảnh bỏ response cũ.
- Kiểm AS outage bằng dừng/khởi động lại process thật trên DB/cổng riêng, bao gồm UI báo chưa xác minh, không tự unlink/refresh hoặc thanh toán trong lúc outage. Các kết quả và snapshot mới ghi tại `PROGRESS.md`.

## 13. Nút reset theo yêu cầu tiếp theo

- Đặt trong Kiểm thử, cần đăng nhập và hộp thoại xác nhận phạm vi mọi tài khoản trong mode đang mở. Hủy không mutation.
- Reset đưa ví về 1.000.000đ, xóa dữ liệu chuyến/job/quote/liên kết/consent/phiên và seed lại catalog/giá. Giữ config/keys và mode còn lại; không reset dữ liệu của người dùng trong lúc implement/test.
- API kiểm session/CSRF/confirmation, từ chối khi thanh toán/case đang xử lý. Supervisor dừng/chờ ba process thoát trước reset SQLite, khởi động lại và xác nhận health; không unlink DB đang mở.
- UI chờ status thật qua restart, xóa state/draft cũ và tải lại app sau complete. Không báo thành công nếu lỗi/timeout. CLI vẫn dùng chung cơ chế dữ liệu và yêu cầu dừng service trước khi reset cả hai mode.

## 14. Chống đặt trùng theo nghiệp vụ

- Theo phản hồi người dùng: một tài khoản đặt cùng điểm đón/đến và ngày giờ sẽ nhận lại chuyến cũ, không tạo booking/job/charge mới, kể cả quote hoặc intent mới.
- Dùng bảng booking_slots với primary key tài khoản + ID hai điểm + thời điểm đón; reserve và kiểm trùng nằm trong transaction tạo booking/job. Không dùng riêng random trip ID làm khóa chống trùng nghiệp vụ.
- UI phân biệt trả chuyến cũ với đặt chuyến mới; pending/failed không tự retry. Giữ giá đã chốt nếu báo giá mới khác giá. Đổi ngày/giờ/điểm/tài khoản vẫn đặt được chuyến riêng.
- Giữ lịch sử trùng cũ, chọn confirmed/earliest làm chuyến chính; không tự hoàn tiền hoặc xóa lịch sử. Worker/retry dừng job trùng cũ trước khi gọi charge.
