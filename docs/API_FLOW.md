# API đặt chuyến Taxi và OAuth2

Cập nhật 29/10/2026. Taxi, Wallet AS và Wallet API là ba process độc lập cho mỗi mode. API tự xây xử lý và lưu dữ liệu thật trong SQLite; tuyến/giá/ví seed là dữ liệu local. UI, smoke và evidence dùng chung API nghiệp vụ. Không có route tạo response thành công/thất bại theo preset.

## Luồng sản phẩm

1. Browser đọc `GET /api/locations` và `GET /api/routes`; chọn điểm đi/đến, ngày và giờ đón theo Việt Nam (UTC+7).
2. `POST /api/fare-quotes` nhận `{route_id,pickup_at}` với thời gian dạng `YYYY-MM-DDTHH:mm:00+07:00`. Server kiểm tuyến đang phục vụ, mốc 30 phút, đặt trước ít nhất 30 phút và trong 7 ngày; tính giá từ DB, lưu snapshot và hạn 10 phút. Không đăng nhập vẫn được xem giá; có rate limit.
3. Sau `GET/POST /login` Taxi xác minh mật khẩu, rotate session. Browser chỉ khôi phục form và đọc lại quote bằng `GET /api/fare-quotes/:id`; người dùng phải xác nhận lại sau login. Không tự thanh toán khi vừa đăng nhập.
4. `POST /api/booking-intents` nhận `{csrf,quote_id,payment_mode}`. Server kiểm quote và claim vào intent đúng user/session. Cùng quote không tạo intent thứ hai. `payment_mode` là `immediate` hoặc `offline`.
5. Taxi kiểm token/scope/principal và chủ ví của liên kết hiện có; token hết hạn được refresh dưới lock theo user. Quyền hợp lệ trả `{intent_id,next:'booking'}`. Chưa có hoặc cần cấp lại quyền trả redirect Wallet AS. **Chuyến mới không mặc định hỏi consent mới**.
6. Khi cần quyền, browser qua `/authorize` → login Wallet nếu cần → `/consent`. Deny không tạo booking hoặc charge. Allow trả callback; Taxi kiểm state/session/attempt một lần, đổi code bằng Basic client auth + PKCE qua `openid-client`, mã hóa token phía server. Callback quay lại đúng intent đã xác nhận.
7. `POST /api/bookings` nhận `{csrf,intent_id}`. Chỉ intent authorized đúng user/session được tạo chuyến. Trước khi tạo, server kiểm lại quote, giờ đón và tuyến. Quote hết hạn trong lúc login/consent trả `quote_expired`, phải lấy giá mới và xác nhận lại; không tự gia hạn hoặc tự đổi giá.
8. Booking + job tạo trong transaction, lưu giá/giờ/tuyến từ snapshot. Wallet charge dùng key cố định theo chuyến. Thành công chuyển booking sang `confirmed`; lỗi xác định là `payment_failed`; lỗi mạng là `payment_unknown`, chưa biết Wallet đã commit hay chưa. Chỉ confirmed được hiển thị đặt chuyến thành công.
9. `GET /api/bookings`, `GET /api/bookings/:id` và `POST /api/bookings/:id/retry` kiểm chủ chuyến. Retry giữ ticket/trip/key và snapshot cũ. Cùng intent trả booking cũ, kể cả quote đã hết hạn sau khi chuyến được tạo. Retry lỗi không hạ trạng thái chuyến đã confirmed.

**Chống đặt trùng nghiệp vụ:** cùng tài khoản Taxi + ID điểm đón + ID điểm đến + thời điểm đón (ngày và giờ chuẩn hóa) chỉ có một chuyến chính, kể cả gửi quote/intent mới. `POST /api/booking-intents` có thể trả ngay HTTP 200 với `existing_booking:true`, booking/job/trạng thái cũ, không xin quyền hay gọi charge cho chuyến trùng. UI hiển thị “Chuyến này đã được đặt trước đó”. Chuyến pending/failed cũng được trả lại để xem hoặc retry rõ ràng, không tự thanh toán lại khi bấm đặt trùng.

`booking_slots` có primary key trên bộ tài khoản/điểm đón/điểm đến/giờ đón; kiểm trùng và tạo booking/job/slot nằm trong cùng SQLite transaction. Hai intent khác nhau chạy đồng thời vẫn có một booking/job/key và một charge. Đổi ngày, giờ, điểm đón/đến hoặc tài khoản tạo chuyến khác. Giá mới không thay snapshot/giá đã trả của chuyến cũ.

Migration giữ lịch sử booking trùng cũ, ưu tiên chuyến confirmed rồi bản ghi sớm nhất làm chuyến chính. Không tự xóa lịch sử hoặc hoàn tiền. Worker/retry chặn job trùng cũ trước khi gọi Wallet; bản ghi thiếu dữ liệu route/giờ không bị tự suy diễn để gộp.

Giá cơ bản theo tuyến + phụ phí giờ hẹn: mặc định giờ thường 0đ; 07:00–09:00 và 17:00–19:00 thêm 15.000đ; 22:00–06:00 thêm 20.000đ. Đầu khung bao gồm, cuối loại trừ. Đây là cấu hình seed, không phải giá Taxi thị trường. Quy tắc được lưu DB; quote còn hạn giữ snapshot giá dù bảng giá đổi. Tiền là số nguyên VND.

## Endpoint

| API Taxi | Điều kiện / kết quả |
| --- | --- |
| GET/POST `/login`, POST `/session/logout` | Mật khẩu Taxi, opaque session, CSRF cho request ghi có phiên |
| GET `/api/locations`, GET `/api/routes` | Danh mục công khai từ DB; routes lọc `origin_id`, `destination_id` |
| POST `/api/fare-quotes`, GET `/api/fare-quotes/:id` | Tính/đọc quote công khai bằng ID khó đoán, không trả intent/user; kiểm hạn và tuyến |
| POST `/api/booking-intents` | Session + CSRF + quote hợp lệ; claim một lần, trả bước tiếp theo |
| POST `/oauth/start`, GET `/oauth/callback` | Liên kết độc lập hoặc cấp quyền cho intent |
| POST `/api/bookings` | Intent đã xác nhận, quyền Wallet phù hợp; tạo booking/job hoặc trả kết quả cũ |
| GET `/api/bookings`, GET `/api/bookings/:id` | Chỉ chuyến của user hiện tại |
| POST `/api/bookings/:id/retry` | Chủ chuyến + CSRF, không cho retry khi job đang chạy/chờ |
| POST `/api/wallet/balance`, POST `/api/wallet/refresh` | Session + CSRF; token giữ phía server |
| GET `/api/state` | Bootstrap user/link/số dư/case metadata; kiểm trạng thái grant tại AS, không refresh hoặc gom log/trace/jobs |
| GET `/api/diagnostics` | Đăng nhập; chỉ jobs/trace của chủ chuyến và OAuth result của phiên hiện tại |
| POST `/testing/cases/:id/runs` | Đăng nhập + CSRF; orchestrator gửi HTTP thật đến API AS/Wallet |
| POST `/testing/reset` | Đăng nhập + CSRF + `confirmation=RESET <mode hiện tại>`; 202 nhận yêu cầu reset chỉ mode hiện tại, 409 khi đang xử lý, 503 nếu thiếu supervisor |
| GET `/api/reset-status/:id` | Theo ID ngẫu nhiên của thao tác reset, chỉ trả mode/trạng thái running/complete/failed, không trả dữ liệu riêng hoặc secret |
| GET `/api/trips` | Adapter đọc catalog routes; không hỗ trợ đặt chuyến thiếu quote |

Wallet AS và Wallet API giữ các endpoint `/authorize`, `/login`, `/consent`, `/token`, JWKS, `/account`, `/account/revoke`, `/wallet/balance`, `/wallet/charges`, `/public/rates` như [TOKEN_CONTRACT.md](TOKEN_CONTRACT.md).

AS bổ sung `POST /internal/grant-status`: client secret giữa server + refresh token và wallet sub; chỉ trả trạng thái consent/family còn hiệu lực, đã thu hồi hoặc hết hạn. Không phải endpoint dựng kết quả cho demo, không cấp/refresh token. Chưa xác minh được AS trả trạng thái unavailable cho UI và chặn mutation mới 503; không xóa grant đang lưu chỉ vì lỗi mạng.

## Diagnostics và preset

- Năm tab: Đặt chuyến, Chuyến của tôi, Ví của tôi, Kiểm thử và Chi tiết kỹ thuật. Trang đầu không gọi `/api/diagnostics` hoặc đọc log toàn cục của AS/API.
- Preset chỉ điền form, không tạo intent, booking hoặc charge. Kết quả từ request nghiệp vụ thật sau khi người dùng bấm.
- Case protocol gửi HTTP tới endpoint thật; fixture xin grant qua login/consent thật, tách khỏi grant của chuyến đang dùng. M2M baseline có thể charge 1.000đ; UI có thông báo tác động.
- Lịch sử request/response trong browser giữ theo ngữ cảnh hiện tại; lịch sử booking/job và trace được lưu DB để đọc lại. Case protocol không được lưu như booking.
- Sequence nối trace AS bằng hash state, intent và job. Job ID là correlation của nhóm thao tác đã lưu; không có hệ thống distributed tracing riêng. Sơ đồ chỉ vẽ những bước được ghi nhận, không dựng HTTP còn thiếu.
- Diagnostics chỉ trả dữ liệu của user hiện tại; không forward global logs chứa hoạt động của người khác. Nhật ký trong tab kỹ thuật là nhật ký job/thao tác đã ghi, không phải toàn bộ stdout của ba process.
- Credential được che phía server. Browser không nhận raw token/secret/password/code/verifier/cookie để vẽ sơ đồ. Lỗi thu thập trace không cấp quyền và không thay kết quả thanh toán.
- Logout/đổi tài khoản xóa dữ liệu riêng trong UI; response polling đến muộn bị bỏ qua bằng generation của ngữ cảnh. Đổi mode tải app riêng, không tự phát lại mutation.

## Offline, revocation và migration

Offline chỉ mở từ tab Kiểm thử, sử dụng quote đã xác nhận để tạo booking/job thực trước khi quote hết hạn. Job chờ token hết hạn thật, sau logout tự refresh và charge bằng quyền đã cấp. Giá không đổi khi quote hết hạn sau khi booking đã được tạo. Bootstrap không refresh tự động.

Gỡ quyền tại AS ngăn refresh ở secure; access token còn hạn tuân theo [REVOCATION_POLICY.md](REVOCATION_POLICY.md), không hứa revoke tức thì. Khi Wallet từ chối token 401, Taxi chuyển liên kết về cần cấp lại quyền. Timeout charge giữ key; việc gửi lại đối chiếu bằng idempotency ở Wallet.

Taxi chủ động đồng bộ grant qua state/intent/booking/worker: revoke chuyển `revoked`, hết hạn chuyển `expired`, xóa vault và yêu cầu liên kết lại. UI đồng bộ khi quay lại trang, mở Ví/Đặt chuyến, sau lỗi thao tác và định kỳ 5 giây khi trang hiển thị. Kiểm trạng thái không xoay token, giữ đúng offline TTL. Intent chưa tạo chuyến bị revoke phải cấp lại quyền; intent còn hạn có thể tiếp tục cùng ID sau consent mới.

Báo giá đang tải bị bỏ khỏi form nếu điểm/ngày/giờ đã thay đổi. Chi tiết chuyến đang mở và trace/job đã lưu được cập nhật theo dữ liệu mới; response nền không được ghi đè trạng thái mới hơn hoặc dữ liệu tài khoản khác.

Setup thêm bảng/cột/index và seed bằng `INSERT OR IGNORE`, không reset DB. Vé lịch sử không có giờ hẹn hiển thị Chưa ghi nhận. Job cũ thiếu dữ liệu booking bị dừng với `booking_data_missing`; không tự gán tuyến/giá mẫu để charge.

Nút reset trong Kiểm thử yêu cầu xác nhận rõ phạm vi Alice/Bob của mode hiện tại. Supervisor nhận IPC từ Taxi của chính mode, dừng và chờ cả ba process thoát để nhả SQLite, kiểm service đã dừng, rồi dùng chung `resetData` với CLI để reset/seed mode đó và khởi động lại. Chỉ báo complete sau khi ba health endpoint sẵn sàng. Keys/config và mode khác không bị reset; phiên cũ bị vô hiệu. UI bỏ state/draft cũ, chờ kết quả thực rồi tải app mới. Lỗi/timeout không được hiển thị thành công. CLI `reset:demo` vẫn reset cả hai mode và từ chối nếu service còn chạy.

## Kiểm chứng

`npm.cmd test` và `npm.cmd run test:e2e` tự tạo data/cổng riêng. API tests gồm giá/giờ, migration, quote hết hạn sau consent, thiếu số dư, grant reuse, CSRF/session/ownership, đồng thời cùng intent, retry và revoke. Expiry/thiếu số dư dùng fixture trong DB riêng để tạo điều kiện; login/consent/charge vẫn đi qua API thật. Các fixture này không tồn tại như endpoint trong app.

`evidence:submission` vẫn chờ code 60 giây/access token 120 giây thực, kiểm offline logout/refresh/charge, revoke, concurrency và grants. Xem kết quả chạy thực tế ở `PROGRESS.md`; không dùng manifest cũ để chứng minh UI mới đã PASS.
