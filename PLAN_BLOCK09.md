# Kế hoạch Block-09: nâng cấp web tóm tắt YouTube bằng outbox, webhook và inbox

Ngày cập nhật: 19/11/2026. Branch: `Block-09`, tạo từ `Block-08` tại `fbe677e`.

**Mục tiêu:** nâng cấp chính ứng dụng đang có: dán link YouTube, lấy transcript, gọi LLM, xem summary và lịch sử. Outbox, webhook và inbox phải phục vụ đường đi của kết quả thật trong sản phẩm. Bản kế hoạch này thay thế hướng dựng một lab fixture riêng ở phiên bản trước.

**Trạng thái:** đang ở bước thiết kế, chưa triển khai runtime. `Report.md` và `Report.html` có chỉnh sửa từ trước và được giữ nguyên trong đợt cập nhật kế hoạch này.

Nguồn tham khảo: [slide 22–27](https://pub.nndkhoa9.win/webadv/w8/block-09-reliable-events-interactive.html#22). Các contract và ca lỗi dùng để kiểm chứng thiết kế. Người dùng đã xác định ưu tiên là nâng cấp web hiện tại; fixture chỉ phục vụ kiểm thử, không thay luồng sản phẩm bằng dữ liệu giả.

**Phạm vi test/demo đã chốt:** thay bộ case Block-08 bằng bộ Block-09. Không yêu cầu giữ nguyên test runner, catalog demo, mã case hoặc expected của Block-08. Giữ những tính năng sản phẩm còn cần và kiểm chứng chúng bằng bộ mới.

## 1. Sản phẩm sau nâng cấp

Người dùng tiếp tục dán link, chọn ngôn ngữ/độ dài và provider, bấm Tóm tắt video. Mọi yêu cầu mới đều đi qua RabbitMQ; bỏ lựa chọn chế độ xử lý đồng bộ khỏi giao diện và API. Transcript cache, summary thật và lịch sử phiên bản vẫn là nền của ứng dụng.

Bổ sung **Thư viện tóm tắt** trong cùng website: nơi xem lại kết quả mới nhất của mỗi video, có tiêu đề, thumbnail, link gốc, nội dung, version và thời điểm đồng bộ. Dịch vụ thư viện nhận kết quả qua webhook, có DB riêng; đây là receiver có chức năng thực tế và có thể tái sử dụng làm mô hình tích hợp một ứng dụng khách hàng.

Chọn receiver là thư viện thuộc cùng sản phẩm để người dùng nhìn thấy lợi ích trực tiếp. Ban đầu cấu hình một endpoint cố định; chưa cần quản lý nhiều URL webhook, tài khoản, workspace hoặc hệ thống notification riêng.

Luồng bình thường:

1. Web tiếp nhận link, lưu job cùng dispatch outbox, trả 202 với job ID và URL theo dõi; dispatcher đưa message vào RabbitMQ.
2. Worker lấy transcript (hoặc cache), gọi LLM thật.
3. Cùng một transaction: lưu summary, đánh job DONE và lưu event `summary.completed` vào outbox.
4. Relay đọc outbox và gửi webhook đã ký sang dịch vụ thư viện.
5. Receiver lưu inbox trước khi trả 202.
6. Library worker cập nhật thư viện và đánh inbox PROCESSED trong cùng transaction.
7. Web cho xem summary vừa tạo và tình trạng đồng bộ; mục Thư viện đọc dữ liệu đã thực sự được áp dụng ở receiver.

Nếu thư viện hoặc relay tạm dừng, summary đã tạo vẫn xem được ở màn hình kết quả và lịch sử hiện tại. Khi phục hồi, kết quả được đồng bộ tiếp từ outbox/inbox đã lưu. Gửi lại webhook không gọi lại LLM.

## 2. Kiến trúc tích hợp vào ứng dụng hiện có

```mermaid
flowchart LR
  U[Web tóm tắt YouTube] --> API[API hiện tại]
  API -->|lưu job và dispatch outbox, trả 202| SDB[(DB ứng dụng hiện tại)]
  SDB -->|dispatch outbox| D[Job dispatcher]
  D --> MQ[RabbitMQ hiện tại]
  MQ --> P[Summary workers hiện tại]
  P --> T[Transcript/cache và LLM thật]
  P -->|TX: summary + DONE + result outbox| SDB
  SDB --> R[Webhook relay]
  R -->|HTTP + HMAC| L[Library API / receiver]
  L -->|commit inbox trước 202| LDB[(DB thư viện)]
  LDB --> LW[Library worker]
  LW -->|TX: library + PROCESSED| LDB
  U -->|qua gateway cùng website| L
```

Giữ DB hiện tại làm **sender DB**. Tạo một DB logic mới cho thư viện, ví dụ `summary_library`, trên cùng server PostgreSQL nếu thuận tiện. Service thư viện không truy cập trực tiếp bảng summaries của sender. Không có transaction xuyên hai DB.

Bổ sung các process `webhook-relay`, `library-api`, `library-worker`, `job-dispatcher` vào cách chạy hiện tại. Các process phải dừng/khởi động riêng để quan sát được phục hồi. Giữ Compose, start.bat và gateway/operator hiện tại, cập nhật chúng để khởi động toàn bộ web nâng cấp. Không dựng bộ sender fixture làm ứng dụng chính thứ hai.

Gateway của web proxy các API thư viện bằng HTTP tới endpoint nội bộ cố định; browser vẫn dùng cùng origin. Các route quản trị/replay/fault đi qua cơ chế bảo vệ thao tác hiện có và chỉ công bố cho môi trường local. Webhook không đi qua đoạn proxy parse rồi stringify JSON hiện tại vì sẽ thay đổi raw bytes được ký.

## 3. Hai chỗ cần outbox, với hai trách nhiệm khác nhau

### 3.1. Outbox kết quả: tính năng chính của nâng cấp

Thêm `outbox_events`, `webhook_delivery_attempts`, `webhook_replays` vào chính DB ứng dụng hiện tại.

Refactor phần commit trong `apps/worker/src/processor.ts` thành service `commitSummaryResult()`. Service được gọi sau khi đã có kết quả LLM; nhận transaction client hoặc quản lý một transaction duy nhất để thực hiện:

```text
BEGIN
  khóa job và kiểm lease owner
  INSERT summaries
  UPDATE jobs SET status = DONE
  INSERT outbox_events(summary.completed, raw_body bất biến)
  UPDATE processing_attempts thành SUCCEEDED
  xóa credential của job đã xong
COMMIT
```

Đây là ranh giới nguyên tử quan trọng nhất: job DONE mới phải có summary và event đã commit. Event lưu trong DB hiện tại ngay lúc hoàn tất, không phải một HTTP request nối thêm sau commit.

Nếu summary/event đã có thì trả bản đã lưu, không tạo event mới. Unique theo job và event type ngăn phát hai sự kiện hoàn tất cho cùng job. Nếu INSERT summary gặp conflict, event phải lấy nội dung canonical đã lưu, không lấy một kết quả LLM khác trong RAM.

Worker RabbitMQ gọi `processJob()` và service commit này; ACK sau commit như hiện tại. API chỉ tiếp nhận yêu cầu, không gọi pipeline tóm tắt trực tiếp trong HTTP request. Relay đảm nhận chặng giao kết quả sang thư viện ở phía sau.

### 3.2. Outbox đưa job vào RabbitMQ: khép khoảng trống đầu vào

Hiện `createJob()` commit trước, sau đó `enqueue()` mới publish. Nếu API chết ở giữa, job có thể tồn tại nhưng không có message. Outbox kết quả không tự sửa khoảng trống này.

Thêm `job_dispatch_outbox` cho mọi job mới, ghi trong cùng transaction tạo job. Job dispatcher đọc bản ghi chưa gửi, publish bằng message_id cũ với publisher confirm rồi đánh SENT. API trả 202 sau khi commit yêu cầu và ý định gửi; 202 vẫn chỉ có nghĩa đã tiếp nhận.

Nếu dispatcher chết sau confirm nhưng trước đánh SENT, publish lại có thể tạo bản sao. Giữ claim/lease và chống lặp job hiện tại để xử lý tình huống đó. Không tuyên bố đã ngăn tuyệt đối mọi lời gọi LLM trùng trước commit.

Retry/DLQ xử lý job đang có vẫn thuộc pipeline RabbitMQ; retry webhook có bảng attempt, budget và replay riêng. UI phải phân biệt hai nhóm.

Hai outbox có thể dùng chung một process relay về sau, nhưng đề xuất hai bảng và hai loop/process riêng trước để phân biệt rõ publish confirm của RabbitMQ với phản hồi HTTP.

## 4. Thay đổi code cụ thể

Các nhận xét dựa trên source hiện tại. Graph đã được tra cứu và kiểm coverage; kết quả có metadata_changed/not_tracked và còn tham chiếu code cũ, nên các điểm tích hợp dưới đây được xác nhận bằng đọc source trực tiếp.

| Khu vực | Thay đổi đề xuất |
| --- | --- |
| `packages/database/src/db.ts` | Thêm factory pool/helper transaction nhận pool; giữ wrapper hiện tại cho sender, thư viện dùng pool riêng và credentials riêng |
| `packages/database/src/jobs.ts` | Mọi job mới dùng broker; tạo job và dispatch outbox chung transaction; public job bổ sung trạng thái dispatch và event_id khi đã có |
| `apps/api/src/main.ts` | Bỏ inline processing và route baseline; enqueue chuyển sang tiếp nhận bền vững trả 202; thêm event lookup/replay |
| `apps/worker/src/processor.ts` | Tách commitSummaryResult và ghi result outbox cùng summary/DONE; giữ kiểm lease và ACK sau commit |
| `packages/shared/src/retry-policy.ts` | Tách tính backoff thuần khỏi tên queue; webhook có phân loại HTTP và Retry-After riêng |
| `apps/api/src/workspace.ts` | Bổ sung delivery info vào chi tiết run, phân biệt job replay và event replay |
| `apps/operator/src/main.ts` | Proxy route thư viện qua HTTP; điều khiển/health các service mới; tránh parse lại webhook có chữ ký |
| `apps/api/public/index.html`, JS/CSS hiện tại | Bỏ picker SYNC/QUEUE và nhánh render tương ứng; thêm mục Thư viện, nhãn đồng bộ, timeline và thao tác demo |
| `packages/shared/src/types.ts`, validation/config/cases | Bỏ cấu hình chọn mode cho yêu cầu mới và case B0 so sánh đồng bộ; giữ type lịch sử khi cần đọc job cũ |
| Test runner, scripts và catalog demo | Thay case Block-08 bằng H0–F10 Block-09 và các kiểm tra sản phẩm/dispatcher mới; bỏ script/helper cũ khi không còn dùng |
| `packages/messaging/src/replay.ts` | Giữ trách nhiệm replay DLQ; webhook replay làm module riêng, không scan queue và không reset job DONE |
| `infra/docker-compose.yml`, scripts/start.bat | Tạo DB thư viện, chạy/migrate các service mới, env example không chứa secret thật |
| Report/README/evidence | Cập nhật theo luồng sản phẩm thật sau khi implement và kiểm chứng |

Đường dẫn mới dự kiến:

```text
apps/webhook-relay/src/main.ts
apps/job-dispatcher/src/main.ts
apps/library-api/src/main.ts
apps/library-worker/src/main.ts
packages/events/src/contract.ts
packages/events/src/signature.ts
packages/events/src/delivery-policy.ts
packages/database/src/summary-result.ts
packages/database/src/outbox.ts
packages/database/migrations/013_reliable_events.sql
packages/library-database/src/db.ts
packages/library-database/src/inbox.ts
packages/library-database/src/projection.ts
packages/library-database/migrations/001_initial.sql
tests/reliable-events/
docs/evidence/block09/
```

Tên migration/route sẽ chốt theo checkout lúc implement. Không sao chép toàn bộ 22 bảng sender sang receiver.

## 5. Dữ liệu mới và hợp đồng event

| DB | Bảng | Vai trò và invariant |
| --- | --- | --- |
| Sender hiện tại | `job_dispatch_outbox` | Một lệnh dispatch cho mỗi job mới; lưu message_id/body, PENDING/SENT và thông tin gửi |
| Sender hiện tại | `outbox_events` | event_id PK, job_id FK, type, raw_body bytea, PENDING/DELIVERED/DEAD, next_attempt_at, replay_round; UNIQUE(job_id,type) |
| Sender hiện tại | `webhook_delivery_attempts` | attempt_id, event_id, round, attempt_no, timestamps, HTTP status, STARTED/ACKNOWLEDGED/RETRYABLE/REJECTED/UNKNOWN |
| Sender hiện tại | `webhook_replays` | Audit từng lần yêu cầu gửi lại, vòng trước/sau, lý do, thời điểm |
| Thư viện | `inbox` | UNIQUE(source,event_id), raw bytes/hash và payload hợp lệ, RECEIVED/PROCESSED, received_at/processed_at |
| Thư viện | `video_summaries` | video_id PK, job_id, version, summary, metadata hiển thị, applied_count, updated_at |

Ví dụ envelope thực tế lấy từ dữ liệu của job, không dùng E42/J42 cố định trong sản phẩm:

```json
{
  "event_id": "<UUID tạo một lần khi commit>",
  "type": "summary.completed",
  "schema_version": 1,
  "occurred_at": "<thời điểm hoàn tất>",
  "data": {
    "job_id": "<job hiện tại>",
    "video_id": "<video hiện tại>",
    "version": 3,
    "summary": "<nội dung LLM đã được lưu>",
    "language": "vi",
    "video_url": "<canonical URL>",
    "title": "<tiêu đề video>"
  }
}
```

Payload có thể thêm metadata phục vụ thư viện, với contract/schema rõ ràng. Không đưa API key, credential mã hóa, signed caption URL hoặc test config vào event.

Serialize raw body một lần và lưu bytea. Giữ nguyên event_id, occurred_at và raw bytes khi retry/replay. Mỗi attempt có attempt ID, timestamp ký và chữ ký mới. Bảo vệ cột bất biến bằng constraint/trigger hoặc quyền ghi thích hợp.

Trong phiên bản đầu, version và video_id giữ cùng ý nghĩa với ứng dụng hiện tại; thư viện có một bản hiện tại cho mỗi video. Không tự chuyển thành nhiều thư viện theo tài khoản hoặc ngôn ngữ khi chưa có model đó.

## 6. Relay, receiver và worker

### 6.1. Webhook relay

Một relay giữ session advisory lock để từ chối instance thứ hai. Khi khởi động, đóng STARTED còn dang dở thành UNKNOWN, tính vào quota của vòng và cập nhật lịch gửi/DEAD trong transaction. Không dùng cờ SENDING bị kẹt sau crash.

Mỗi lần gửi có ba đoạn: transaction lưu STARTED và commit; HTTP ngoài transaction; transaction đóng attempt cùng trạng thái/lịch outbox. Timeout 2 giây, không follow redirect. Backoff 1/3/9 giây, tối đa 4 lượt mỗi vòng; lịch next_attempt_at lưu DB.

2xx chuyển DELIVERED. Timeout/lỗi kết nối/429/5xx retry khi còn lượt; hết lượt chuyển DEAD. 3xx và các 4xx khác chuyển DEAD ngay. Với 429 có Retry-After hợp lệ, chờ ít nhất cả backoff và Retry-After; hỗ trợ số giây/HTTP-date và không gửi sớm sau restart.

UNKNOWN vẫn tiêu tốn một lượt; lập lịch an toàn từ thời điểm phục hồi, không phát dồn ngay khi restart. Ghi kết quả attempt và cập nhật outbox cùng một transaction.

Replay chỉ cho event DEAD: tăng vòng, cấp lại tối đa 4 lượt, ghi audit, giữ ID/body. Các trạng thái khác trả 409. Thao tác này chỉ gửi lại summary đã có, không gọi provider, tạo version mới hoặc reset job về QUEUED.

### 6.2. Library API nhận webhook

Nhận Buffer raw body, giới hạn kích thước, kiểm timestamp Unix giây và độ lệch tuyệt đối không quá 300 giây. HMAC-SHA256 ký `UTF8(timestamp + '.') || raw_body_bytes`; kiểm signature 64 hex và constant-time trước khi parse JSON.

Source gắn với secret server đã cấu hình, không lấy từ header người gọi. X-Delivery-Attempt chỉ để đối chiếu log. Sau xác thực, validate schema/type/version và dữ liệu bắt buộc.

INSERT inbox theo unique constraint. Cùng source/event_id và body giống nhau trả 202 sau khi dòng đã commit; cùng ID/body khác được ký hợp lệ trả 409. Không dùng SELECT-trước-INSERT làm cơ chế chống trùng duy nhất dưới cạnh tranh. Chữ ký/timestamp sai trả 401; JSON/schema sai sau xác thực trả 400; không có thay đổi inbox/projection khi bị từ chối.

Receiver không trực tiếp thực hiện side effect thư viện trước 202. Worker có thể tắt mà receiver vẫn nhận bền vững.

### 6.3. Library worker

Một transaction khóa inbox RECEIVED, upsert video_summaries nếu version lớn hơn bản hiện tại, đánh PROCESSED rồi commit. Bản đầu applied_count=1; chỉ version mới thực sự thay bản hiện tại mới tăng count. Version cũ vẫn PROCESSED nhưng không làm bản hiện tại lùi hoặc tăng count.

Kill trước commit phải rollback cả projection và PROCESSED; restart đọc lại RECEIVED. Chống lặp chỉ bảo đảm thay đổi trong DB này, không bao phủ email hay lời gọi ngoài DB.

## 7. Trải nghiệm trên web và API

Giao diện chính ưu tiên link, tiến độ tạo summary, nội dung và nút sao chép/xem lại. Không có picker chế độ xử lý. Bấm Tóm tắt video nhận job ID rồi polling API trạng thái có sẵn; refresh/mở lại lịch sử tiếp tục đọc cùng job, không gửi lại generation. Bổ sung nhãn đồng bộ cạnh kết quả và mục Thư viện. Chi tiết event/attempt/signature nằm trong phần mở rộng ở tab Demo.

### Bố cục UI dự kiến

Giữ thương hiệu briefly., nền sáng, card trắng, màu xanh hiện tại. Header có ba tab: **Tóm tắt video**, **Thư viện**, **Demo Block-09**. Đổi menu “Xử lý & API” thành “Cấu hình AI”, bỏ picker mode và badge Hàng đợi. Provider/model/API key nằm trong menu này; giới hạn lời gọi của harness chuyển vào phần cấu hình demo. Header chỉ hiện trạng thái kết nối gọn, chi tiết health nằm trong Demo.

**Tab Tóm tắt video:** giữ bố cục hai cột. Cột trái chứa link, ngôn ngữ, độ dài và nút Tóm tắt video. Cột phải chứa tiến độ, video, summary và Sao chép. Khi summary đã commit, hiển thị nội dung ngay; một dòng trạng thái riêng cho biết đã cập nhật thư viện hay đang chờ. Liên kết “Xem trong thư viện” chỉ dẫn tới bản đã có ở receiver; nếu thư viện còn bản cũ thì ghi rõ version, không trình bày như bản mới đã đồng bộ. Lịch sử yêu cầu gần đây vẫn có thể mở để quay lại job đang chạy hoặc kết quả cũ.

Không có nút “Lưu vào thư viện” vì đồng bộ tự động là hành vi mặc định. Nút “Tóm tắt lại” tạo job/version mới, còn “Gửi lại kết quả” chỉ replay event DEAD đã có; hai thao tác nằm ở vị trí và nhãn riêng để tránh nhầm generation với delivery.

**Tab Thư viện:** danh sách video đã được receiver áp dụng, kèm thumbnail, tiêu đề, ngôn ngữ, version và thời gian cập nhật. Bấm một video mở nội dung ngay trong website, có Sao chép và Mở YouTube. Danh sách phân trang; trên desktop dùng danh sách bên trái và nội dung bên phải, trên mobile mở màn hình chi tiết có nút quay lại. Có trạng thái rỗng và trạng thái receiver tạm không truy cập được riêng biệt.

**Tab Demo Block-09:** chọn H0–F10 kèm diễn giải ngắn, cách gây lỗi và kết quả mong đợi. Khi chạy, hiển thị luồng Tạo summary → Outbox → Webhook → Inbox → Thư viện với trạng thái lấy từ dữ liệu thật. Panel dịch vụ cho dừng/bật đúng process của case, có điểm giữ và nút tiếp tục. Bảng expected/observed nằm cạnh timeline; bảng attempts ghi vòng, số lần, HTTP status, thời gian và outcome. Event ID, raw body, snapshot hai DB và chi tiết xác thực đặt trong phần mở rộng. Phân biệt rõ nguồn fixture với lượt dùng YouTube/LLM thật.

Demo có thao tác “Gửi lại kết quả” khi event DEAD và lịch sử replay; không đưa toàn bộ HMAC, queue và snapshot lên màn hình tóm tắt thông thường. Màn hình nhỏ xếp các panel theo thứ tự thao tác rồi quan sát, bảng rộng cuộn trong vùng riêng, trạng thái có cả chữ và màu.

### Nhận biết và đối chiếu outbox, webhook, inbox trên UI

Tab Demo có vùng **Theo dõi giao nhận** cho job/event đang chọn. Trên tab Tóm tắt chỉ cần liên kết “Xem quá trình đồng bộ” mở đúng vùng này, giữ job_id/event_id đang xem. Không bắt người dùng tạo một lượt demo mới để xem sự kiện của video thật.

Vùng theo dõi có các tab con **Tổng quan | Outbox | Webhook | Inbox**, không dồn dữ liệu vào một bảng. Header chung giữ video, job, version và event_id; chuyển tab vẫn theo cùng event, không tạo yêu cầu mới. Mỗi tab ghi nguồn dữ liệu, thời điểm đọc gần nhất và lỗi truy cập riêng. Có liên kết sang bản tương ứng trong Thư viện.

- **Tổng quan:** bốn bước ngắn Lưu sự kiện → Gửi webhook → Nhận vào inbox → Cập nhật thư viện, kèm trạng thái và số lần gửi; không hiện payload mặc định.
- **Outbox — DB ứng dụng:** danh sách sự kiện với bộ lọc Chờ gửi/Đã giao/Đã dừng. Chọn một sự kiện mở thẻ job/version, thời điểm tạo, lịch gửi tiếp và vòng replay. Nút gửi lại chỉ hiện khi đúng điều kiện; raw body nằm trong mục đóng sẵn “Dữ liệu gốc”.
- **Webhook — HTTP:** timeline hoặc danh sách card từng attempt của event đang chọn. Mỗi card có lần/vòng, thời gian, HTTP status/lỗi và lịch retry. Request headers, response và payload chỉ mở khi bấm “Chi tiết lần gửi”. Không trộn bảng attempt với các dòng inbox.
- **Inbox — DB thư viện:** danh sách sự kiện Đã nhận/Đã xử lý. Chọn bản ghi xem thời điểm nhận/xử lý, kết quả áp dụng version và liên kết bản thư viện. Hiển thị thông tin chống trùng khi có bằng chứng từ log/count thực; không suy diễn số bản sao chỉ từ số attempt sender.

Mặc định dùng nhãn dễ đọc kèm mã trạng thái khi hữu ích. JSON, hash và header là nội dung mở rộng theo từng bản ghi, không phải màn hình chính. Trên mobile, tab con cuộn ngang; danh sách và chi tiết chuyển thành hai màn hình có nút quay lại, giữ lựa chọn đang xem.

| Khối UI | Dữ liệu thực cần hiển thị | Nguồn đối chiếu |
| --- | --- | --- |
| Outbox | event_id, job_id, video_id, version, created_at, status, vòng replay, next_attempt_at, raw body/hash | SELECT outbox_events ở sender DB qua event API |
| Webhook | Method/endpoint cố định, attempt_id, vòng/lần gửi, started_at/finished_at, HTTP status hoặc lỗi kết nối/timeout, outcome, thời điểm gửi tiếp | webhook_delivery_attempts và log HTTP tại sender/receiver; request/response của harness khi kiểm chứng |
| Inbox | source, event_id, payload hash, received_at, RECEIVED/PROCESSED, processed_at; thông tin timestamp/chữ ký đã được kiểm ở ingress | SELECT inbox ở receiver DB qua receiver API; structured log xác thực, không suy ra từ HTTP 202 đơn thuần |
| Thư viện | video_id, version, job_id nguồn, applied_count và nội dung đang áp dụng | GET summary tại receiver, đọc video_summaries |

Khối Webhook có phần mở rộng xem raw payload và header timestamp/attempt để đối chiếu; không hiển thị shared secret hay API key. Lưu hash raw body tại sender/receiver để kiểm retry/replay giữ cùng nội dung. Log xác thực phải được tạo sau phép kiểm HMAC thật; UI không tự gắn “đã xác minh” chỉ vì có header signature.

Các bước ở Tổng quan chỉ đổi trạng thái khi dữ liệu tương ứng được đọc thành công. Chưa truy cập được receiver thì hiện “Chưa kiểm tra được inbox”, không đổi thành “Chưa nhận” hoặc “Đã xử lý”. Một attempt STARTED/UNKNOWN không chứng minh receiver chưa nhận; hiển thị đúng sự chưa chắc chắn đó. Một tab lỗi không che dữ liệu đã đọc được ở tab khác.

Ba thao tác minh họa trực tiếp: (1) dừng relay, tóm tắt xong vẫn thấy outbox PENDING nhưng chưa có HTTP attempt mới; bật relay thì có attempt và inbox; (2) dừng library worker, vẫn thấy DELIVERED và inbox RECEIVED, projection chưa cập nhật; bật worker mới thành PROCESSED; (3) gây retry/gửi bản sao có nhãn, thấy nhiều attempt cho cùng event nhưng một inbox và không tăng applied_count do bản sao. Nếu version cao hơn thực sự được áp dụng thì applied_count được phép tăng theo thiết kế.

Các bảng UI đọc API và DB thật, không dùng trạng thái tự chạy theo timer. Refresh chỉ đọc; thao tác replay/gây lỗi phải là nút riêng có trạng thái thực thi. Screenshot UI đi kèm snapshot hai DB và HTTP attempts trong evidence để xác nhận được cơ chế khi bàn giao.

### Trạng thái hiển thị

| Trạng thái thực | Cách trình bày |
| --- | --- |
| Job còn xử lý | Đang lấy phụ đề / Đang tóm tắt theo pipeline hiện tại |
| DONE, event PENDING | Đã tóm tắt · Đang đồng bộ thư viện |
| DELIVERED, inbox RECEIVED | Thư viện đã nhận · Đang cập nhật |
| Inbox PROCESSED | Đã cập nhật thư viện; nếu là version cũ thì ghi đã xét, bản mới hơn được giữ |
| Event DEAD | Đã tóm tắt · Đồng bộ chưa thành công; có hướng xem lỗi/gửi lại đúng quyền |
| Receiver API tạm không truy cập được | Chưa kiểm tra được tình trạng thư viện; không suy diễn PROCESSED từ DELIVERED |

Trang kết quả vẫn đọc summary gốc ở sender. Mục Thư viện đọc projection receiver qua HTTP; receiver lỗi thì báo unavailable, không âm thầm dùng sender để giả một lần đồng bộ đã thành công. Bản mới chưa đồng bộ không thay bản mới nhất đã có ở thư viện. Refresh chỉ đọc trạng thái, không tạo job/event/replay.

### API phục vụ UI

API bổ sung dự kiến:

| Route | Vai trò |
| --- | --- |
| POST /youtube/summaries, POST /api/workspace/runs | Tiếp nhận qua broker; trả 202 sau commit job và dispatch outbox, kèm định danh theo dõi |
| GET /summaries/:job_id và GET chi tiết run hiện tại | Polling tiến độ/kết quả; không tạo yêu cầu mới |
| GET /api/events/:event_id | Xem trạng thái giao nhận, vòng, attempts, event/job liên quan |
| POST /api/events/:event_id/replay | Gửi lại event DEAD, có audit/quyền thao tác |
| POST /webhooks/summaries tại library-api | Receiver dùng HMAC, commit inbox trước 202 |
| GET /inbox/:event_id tại library-api | RECEIVED/PROCESSED; gateway chỉ đọc nếu cần hiển thị |
| GET /api/library/videos | Gateway tới receiver: danh sách thư viện phân trang |
| GET /api/library/videos/:video_id/summary | Gateway tới receiver: version/summary/applied_count |

Các endpoint tóm tắt và lịch sử hiện tại được mở rộng response, không đổi ý nghĩa hoàn tất job thành hoàn tất đồng bộ. Không yêu cầu người dùng bấm complete thủ công sau khi đã tóm tắt.

Yêu cầu mới không cần trường execution_mode; nếu client cũ gửi QUEUE thì có thể chấp nhận trong giai đoạn chuyển tiếp. Nếu gửi SYNC thì trả lỗi 400 rõ ràng, không âm thầm đổi hành vi. Route /baseline/* được gỡ khỏi ứng dụng; nếu cần thông báo chuyển đổi thì chỉ trả 410, không tiếp tục chạy inline.

## 8. Kiểm chứng cơ chế và sản phẩm thật

Bộ hiện hành của branch Block-09 gồm ba nhóm: H0–F10 cho giao sự kiện, contract cho broker/dispatcher và tính năng web, smoke YouTube/LLM thật. Tab Demo dùng catalog Block-09; không cần tiếp tục đưa các case cũ vào giao diện hoặc chạy chúng trong lệnh test mặc định.

Đổi scripts test để lệnh mặc định chạy bộ mới, có thể bổ sung `test:block09` cho việc chọn nhóm/case. Unit test hoặc helper cũ chỉ được tái sử dụng khi còn đúng với thiết kế mới; không có nghĩa vụ duy trì tương thích với runner và expected Block-08. Các endpoint/fault dành riêng cho case cũ được gỡ khi hết nơi dùng, không kéo theo việc xóa dữ liệu người dùng.

H0/F1…F10 của Block-09 có nội dung khác Block-08. Catalog, run metadata và evidence phải có định danh suite `block09` để lịch sử không bị diễn giải theo nghĩa mới chỉ vì trùng mã case. Evidence cũ chỉ mang ý nghĩa lịch sử, không được tính là kết quả của bộ mới.

Bộ fixture J42/J43 dùng để chạy nhanh, lặp lại và không tốn LLM. Nó gọi cùng service commitSummaryResult, cùng relay, receiver và worker dùng trong sản phẩm. Fixture không tạo pipeline production giả, không ghi một provider invocation thành công giả hoặc tắt yêu cầu real provider của job người dùng.

Trong harness, completion driver hoặc route test-only nhận kết quả fixture có nhãn để đặt đúng marker, gọi cùng transaction service. Không công bố route hoàn tất fixture như API nghiệp vụ mặc định.

H0–F10 được ánh xạ sang nghiệp vụ hiện tại; READY của bài là job thử nghiệm đã chuẩn bị kết quả nhưng chưa commit DONE. DB sản phẩm vẫn dùng trạng thái hiện có; sau rollback F1 job chưa DONE, không summary/event mới. Nộp mapping trạng thái/route thay vì thêm READY khắp pipeline chỉ để giống tên trong đề.

| Case | Kiểm chứng trong web nâng cấp |
| --- | --- |
| H0 | Summary commit → một event → thư viện có bản tương ứng, count=1 |
| F1 | Kill process commit tại after_job_update_before_outbox: rollback summary/DONE/event cùng nhau |
| F2 | Kill sau sender commit trước response/ACK tại after_sender_commit_before_response: summary/DONE/event còn; phục hồi không tạo event thứ hai |
| F3 | Kill relay tại after_http_2xx_before_delivery_commit: UNKNOWN rồi gửi lại cùng event, thư viện không áp dụng lặp |
| F4 | Receiver đóng socket một lần tại after_inbox_commit_before_response: inbox còn, retry không nhân bản |
| F5 | Payload sửa, signature sai, timestamp quá cũ/tương lai: 401, không dữ liệu mới |
| F6 | 5 bản sao đồng thời: đều 202, một inbox; cùng ID/body khác có chữ ký hợp lệ: 409 |
| F7 | Kill library worker tại after_projection_write_before_commit: rollback projection và PROCESSED cùng nhau |
| F8 | 503 đủ 4 lượt: DEAD; gỡ lỗi rồi replay chỉ đồng bộ summary cũ, không gọi LLM |
| F9 | Version 2 vào thư viện trước version 1: giữ v2, cả inbox PROCESSED, count=1 |
| F10 | Tắt library worker: sender DELIVERED, inbox RECEIVED, chưa có projection; bật lên mới có summary |

Marker phải phát JSON và đứng chờ; harness đọc đúng marker rồi kill PID/container thật, lưu lệnh/exit code/snapshot hai DB. F1/F2/F3/F7 không thay bằng throw. Không dùng marker ghi qua pool thứ hai vào các dòng đang bị transaction kiểm thử khóa.

Kiểm thêm: signature trên raw bytes, schema sai, redirect không follow, 429/Retry-After, restart giữ lịch, UNKNOWN lượt 4 thành DEAD, replay trạng thái sai, complete/commit đồng thời, event bất biến, migration dữ liệu cũ.

Kiểm riêng dispatcher trong bộ mới: kill API sau job commit nhưng trước publish, ngắt RabbitMQ rồi bật lại, kill dispatcher sau confirm trước đánh SENT. Yêu cầu không mồ côi, xử lý duplicate đúng, không tạo thêm version từ cùng yêu cầu đã được tiếp nhận. Đây là các case kiểm chứng hành vi nâng cấp, không tiếp tục dùng expected job mồ côi của demo cũ.

Contract sản phẩm trong bộ mới bao phủ: submit chỉ qua broker và trả 202; resume cùng job sau refresh; cache transcript; lỗi không có transcript; credentials/provider configuration; lưu summary và cấp version; đồng bộ thư viện đúng nội dung; event replay không làm tăng số lời gọi LLM. Chọn kiểm tra theo hành vi cần giữ của web, không sao chép toàn bộ ma trận Block-08.

Smoke sản phẩm thật phải dán link qua UI, lấy transcript, gọi LLM thật, thấy summary rồi thấy cùng job/version/content trong Thư viện. Có lượt tắt receiver, tắt worker, replay và đảo thứ tự version; đối chiếu DB và số LLM calls. Giới hạn số generation thật; fixture PASS không thay cho bằng chứng luồng thật.

Test trạng thái dùng hai DB cô lập, chạy tuần tự các ca có kill/reset. Không reset dữ liệu người dùng đang sử dụng để chạy harness. Evidence lưu expected/observed, responses, log marker/kill, attempts, snapshot sender/receiver và ảnh UI. Sai số đo backoff được công bố, không dùng sai số để chấp nhận gửi sớm hơn Retry-After.

Contract chỉ dùng broker kiểm API trả 202 sau commit, không chạy generation trong request, SYNC bị từ chối, refresh không tạo job mới. B0 và các demo Block-08 không còn trong catalog chạy mới. Khi đo hiệu năng, tách thời gian tiếp nhận request và thời gian hoàn tất job.

## 9. Migration, lịch sử và vận hành

Thêm migration mới vào DB sender đang dùng; DB receiver có migration stream/ledger riêng. Tài khoản receiver chỉ có quyền DB thư viện. Không đổi status job hiện tại sang READY/DONE đơn giản hóa và không xóa DB để nâng cấp.

Các job SYNC đã có vẫn đọc được trong lịch sử, giữ nguyên giá trị execution_mode bất biến của chúng. Không đổi hàng loạt job cũ thành QUEUE. Có thể giữ cột execution_mode để đọc lịch sử, nhưng mọi INSERT job mới phải là QUEUE, được kiểm ở application và trigger trước INSERT; tránh CHECK toàn bảng làm dữ liệu lịch sử hợp lệ bị từ chối.

Jobs DONE trước khi bật tính năng chưa có event là lịch sử hợp lệ. Phạm vi invariant summary/DONE/outbox bắt đầu từ mốc rollout. UI ghi dữ liệu cũ chưa bật đồng bộ; nếu cần đưa lịch sử vào thư viện thì chạy backfill có lựa chọn và audit, dùng summary đã lưu, không gọi LLM lại. Không tự phát toàn bộ lịch sử ngay khi migrate.

Bổ sung env mẫu cho URL DB receiver, receiver endpoint và shared secret. Không dùng khóa AES-GCM BYOK làm secret HMAC. Cấu hình health tách summary worker, dispatcher, relay, receiver và library worker; receiver tắt không biến job đã DONE thành FAILED.

## 10. Trình tự thực hiện và điều kiện hoàn tất

| Bước | Công việc | Điều kiện xong |
| --- | --- | --- |
| P0 | Chốt luồng chỉ dùng broker, vai trò Thư viện, event schema, UX; migrations sender/receiver | Đọc được cả hai DB; dữ liệu cũ giữ nguyên |
| P1 | Bỏ inline/baseline/picker; thêm dispatch outbox và dispatcher | Mọi job mới được tiếp nhận bền vững qua 202 và tự publish sau restart |
| P2 | Refactor commitSummaryResult và result outbox ngay trên pipeline thật | Worker tạo summary/DONE/event nguyên tử; duplicate không tạo thêm event |
| P3 | Receiver HMAC/inbox và library worker/projection | Nhận bền vững, chống trùng, version không giảm; lỗi chữ ký không lưu |
| P4 | Relay HTTP, recovery UNKNOWN, retry/replay/audit | Giao và phục hồi sau crash đúng contract; replay không gọi LLM |
| P5 | Tích hợp Thư viện, trạng thái đồng bộ và catalog demo Block-09 trên web/gateway | Người dùng dán link thật và xem kết quả receiver; demo hiện hành dùng case mới |
| P6 | Thay runner/scripts test cũ bằng H0–F10 và contract mới; smoke YouTube/LLM thật, docs và evidence | Bộ test mặc định kiểm Block-09; luồng sản phẩm và cơ chế reliability đều có bằng chứng riêng |

P1–P5 tạo thành luồng sản phẩm đầy đủ, từ tiếp nhận qua broker đến đồng bộ thư viện. UI/YouTube thuộc phạm vi triển khai chính; các bước giữa chỉ hoàn tất từng phần và chưa được coi là toàn bộ nâng cấp đã xong.

Bộ test và demo Block-08 được thay thế theo thiết kế mới. Các contract sản phẩm cần thiết được kiểm trong bộ Block-09; không bắt buộc chạy lại hoặc sửa cho toàn bộ suite cũ tiếp tục pass. Những case gọi AI thật vẫn cần bằng chứng và giới hạn chi phí rõ ràng.

## 11. Phạm vi bảo đảm

Sau nâng cấp, web chịu được gián đoạn khi đưa job vào broker và khi đồng bộ kết quả sang thư viện, trong giới hạn chính sách retry/replay. Tách ba sự thật: đã tạo summary, đã giao vào inbox, đã cập nhật thư viện.

Outbox và inbox bảo vệ transaction trong từng DB; không có exactly-once đầu cuối và vẫn có thể gọi LLM trùng nếu crash ở khoảng sau provider nhưng trước commit. Không gộp event replay với chạy lại generation.

Bàn giao gồm web hoạt động, schema/migration, scripts khởi động cả stack, demo điều khiển service mới, bảng mapping slide, report theo UI thật và evidence. Không đánh dấu hoàn tất bằng fixture đơn thuần.
