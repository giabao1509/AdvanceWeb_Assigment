# briefly. — Báo cáo Block-09

Web tóm tắt YouTube, xử lý nền qua RabbitMQ và giao kết quả sang Thư viện bằng outbox, webhook, inbox. Cập nhật ngày 19/11/2026.

## 1. Bài toán và phạm vi

Người dùng gửi link YouTube để đọc bản tóm tắt bằng tiếng Việt hoặc English, với độ dài Ngắn gọn hoặc Chi tiết. Ứng dụng lấy phụ đề rồi gọi LLM thật. Nếu video không có phụ đề hoặc YouTube từ chối truy cập, ứng dụng báo lỗi; chưa có chức năng nhận dạng giọng nói từ audio.

Bản nâng cấp giải quyết hai việc: không bỏ quên yêu cầu khi API chưa kịp gửi vào RabbitMQ, và giao kết quả sang Thư viện dù một dịch vụ bị tắt giữa chừng. Mỗi video trong Thư viện chỉ giữ phiên bản mới nhất đã được xử lý.

### Đọc báo cáo này như thế nào?

Mục 2–3 giải thích cơ chế. Mục 4–5 hướng dẫn thao tác và xem kết quả trên UI. Mục 6 liệt kê các API chính; mục 7 nêu các lựa chọn thiết kế và đánh đổi.

| Thuật ngữ | Nghĩa trong ứng dụng |
| --- | --- |
| Job | Một yêu cầu tóm tắt được lưu trong DB ứng dụng. |
| Dispatch outbox | Bản ghi việc cần gửi job vào RabbitMQ. |
| Result outbox | Bản ghi việc cần gửi kết quả sang Thư viện. |
| Webhook | HTTP request relay gửi để báo có kết quả mới. |
| Inbox | Bản ghi Thư viện đã nhận sự kiện, dùng để nhận diện bản trùng. |
| ACK | Worker xác nhận với RabbitMQ rằng message đã được xử lý hoặc bàn giao an toàn. |
| Retry / replay | Hệ thống tự thử lại / người dùng chủ động yêu cầu một vòng gửi lại. |
| Marker | Điểm mà hệ thống cố tình giữ tiến trình để người chạy thử bấm Kill. |

**Tóm tắt xong, gửi thành công và cập nhật Thư viện là ba mốc khác nhau.** HTTP 202 chỉ có nghĩa bên nhận đã tiếp nhận và lưu yêu cầu cần xử lý.

## 2. Kiến trúc và luồng xử lý

### Các thành phần chính

![Kiến trúc Block-09: hai DB và các tiến trình xử lý riêng](docs/report-assets/architecture.svg)

| Thành phần | Công việc |
| --- | --- |
| Operator / giao diện | Phục vụ web, đọc lịch sử, hướng dẫn demo và điều khiển các dịch vụ được phép. |
| API ứng dụng | Kiểm tra link, lưu job và dispatch outbox trong cùng transaction, trả 202. |
| Job dispatcher | Đọc dispatch outbox, gửi RabbitMQ, chờ xác nhận rồi đánh dấu SENT. |
| RabbitMQ, worker 1 và 2 | Giao job, lấy phụ đề, gọi AI và lưu kết quả. Mỗi worker nhận tối đa một message chưa ACK. |
| Webhook relay | Đọc result outbox, ký và gửi HTTP; lưu từng lần gửi, retry và replay. |
| Library API | Kiểm chữ ký, kiểm dữ liệu, lưu inbox trước khi trả 202. |
| Library worker | Cập nhật bản mới trong Thư viện và đánh inbox PROCESSED trong cùng transaction. |

DB ứng dụng và DB Thư viện độc lập về mặt logic, dùng tài khoản riêng trên cùng PostgreSQL. Không có transaction xuyên hai DB. Dữ liệu đi từ bên gửi sang bên nhận bằng HTTP.

### Một lượt tóm tắt đi qua đâu?

1. Người dùng gửi link và cấu hình. API lưu job cùng dispatch outbox.
2. Dispatcher đưa message vào RabbitMQ. Worker nhận job, lấy phụ đề và gọi LLM.
3. Worker lưu bản tóm tắt, đổi job thành DONE và tạo sự kiện kết quả trong cùng transaction.
4. Relay gửi sự kiện sang Library API. API này lưu inbox rồi trả 202.
5. Library worker cập nhật phiên bản mới và đánh dấu inbox đã xử lý. Tab Thư viện đọc từ DB này.

Phụ đề được cache 24 giờ theo video/ngôn ngữ. Kết quả AI đã chuẩn bị được lưu để worker có thể dùng lại sau khi bị tắt. Các demo trên web dùng link YouTube và API LLM thật; F9 tạo hai job.

### Dữ liệu được lưu ở đâu?

| DB | Các bảng phục vụ luồng chính | Vai trò |
| --- | --- | --- |
| Ứng dụng | videos, jobs, summaries | Video, yêu cầu và kết quả gốc. |
| Ứng dụng | transcripts, youtube_caption_cache, youtube_access | Phụ đề, cache và việc điều tiết truy cập YouTube. |
| Ứng dụng | processing_attempts, llm_invocations, summary_preparations | Lượt xử lý, lời gọi AI và kết quả để phục hồi. |
| Ứng dụng | summary_requests, job_dispatch_outbox | Chống tạo job trùng theo request ID và chờ gửi vào broker. |
| Ứng dụng | outbox_events, webhook_delivery_attempts, webhook_replays | Nội dung sự kiện, lần gửi và vòng replay. |
| Thư viện | inbox, video_summaries | Kết quả đã nhận và phiên bản đã cập nhật. |
| Mỗi DB | runtime_controls, runtime_markers, runtime_health | Tạo tình huống demo, ghi điểm dừng và trạng thái tiến trình. |
| Ứng dụng | block09_runs | Lịch sử case, bước đã làm và dữ liệu đối chiếu theo mốc. |

Đây là các bảng cần đọc cho Block-09, không phải danh sách mọi bảng migration để lại trong DB.

## 3. Sự kiện, retry và chống xử lý trùng

### Ba lần lưu cần đi cùng nhau

![Ba ranh giới transaction và thời điểm xác nhận](docs/report-assets/summary-flow.svg)

| Lần lưu | Các thay đổi trong cùng transaction | Nếu tiến trình bị Kill trước khi lưu xong |
| --- | --- | --- |
| Tiếp nhận job | Tạo job và dispatch outbox. | Không được coi job là đã tiếp nhận thành công. |
| Hoàn tất tóm tắt | Lưu summary, job DONE và result outbox. | Hủy các thay đổi đang làm dở; không để DONE mà thiếu sự kiện mới. |
| Xử lý inbox | Lưu bản đầu tiên hoặc thay bản cũ nếu phiên bản gửi đến cao hơn. Ghi inbox `PROCESSED` cùng kết quả `applied` trong cùng transaction. | Inbox vẫn `RECEIVED` để worker xử lý lại. Bản đang có trong Thư viện vẫn còn. |

Riêng việc nhận webhook: Library API phải lưu inbox xong mới trả 202. Có inbox chưa đồng nghĩa nội dung đã xuất hiện trong Thư viện.

### Ý nghĩa các trạng thái

Inbox `PROCESSED` nghĩa là worker Thư viện đã xử lý xong sự kiện và lưu quyết định vào DB. Xem trường `applied` để biết Thư viện có lưu bản đó hay không.

- `applied = true` nghĩa là Thư viện đã lưu bản đầu tiên hoặc thay bản cũ bằng phiên bản cao hơn.
- `applied = false` nghĩa là Thư viện đã có phiên bản bằng hoặc cao hơn, nên giữ nguyên bản đang có và số lần cập nhật.

Ví dụ ở case F9, Thư viện đã có v2 khi v1 được gửi tới. Inbox của v1 vẫn chuyển sang `PROCESSED`, với `applied = false`. Thư viện giữ v2.

| Khâu | Trạng thái | Ý nghĩa |
| --- | --- | --- |
| Dispatch outbox | `PENDING` | Job đã được lưu và đang chờ xác nhận từ RabbitMQ. |
| Dispatch outbox | `SENT` | Dispatcher đã lưu xác nhận RabbitMQ nhận message. |
| Job tóm tắt | `DONE` | Đã lưu bản tóm tắt và sự kiện để gửi sang Thư viện. |
| Result outbox | `PENDING` | Sự kiện đã lưu và đang chờ gửi hoặc chờ thử lại. |
| Result outbox | `DELIVERED` | Relay đã lưu xác nhận Thư viện nhận webhook. Inbox có thể vẫn đang chờ worker. |
| Result outbox | `DEAD` | Đã dừng gửi tự động do lỗi bị từ chối hoặc hết lượt thử. |
| Lần gửi webhook | `STARTED` | Relay đã ghi nhận bắt đầu lần gửi và chưa lưu kết quả của lần đó. |
| Lần gửi webhook | `ACKNOWLEDGED` | Relay đã lưu phản hồi HTTP 2xx. |
| Lần gửi webhook | `RETRYABLE` | Gặp lỗi có thể thử lại nếu còn lượt. |
| Lần gửi webhook | `REJECTED` | Phản hồi thuộc nhóm lỗi dừng gửi tự động. |
| Lần gửi webhook | `UNKNOWN` | Relay khởi động lại và phát hiện lần gửi trước chưa có kết quả được lưu. |
| Inbox Thư viện | `RECEIVED` | Thư viện đã lưu sự kiện và đang chờ worker xử lý. |
| Inbox Thư viện | `PROCESSED` | Worker đã xử lý xong. Trường `applied` cho biết có cập nhật bản trong Thư viện hay không. |

### Phân biệt hai cơ chế retry

RabbitMQ vẫn có 5 queue: summaries, summaries.retry, summaries.retry.3s, summaries.retry.9s và summaries.dlq. Chúng xử lý lỗi của **job tóm tắt**, tối đa 4 lượt với khoảng chờ 1–3–9 giây. Lỗi vĩnh viễn vào DLQ ngay. Message của job đã xong được nhận diện là trùng, không tạo thêm summary hay sự kiện.

Webhook dùng các bảng trong DB, không đi qua retry queue hoặc DLQ của RabbitMQ.

![Vòng đời gửi webhook: thử lại, dừng và replay](docs/report-assets/retry.svg)

| Kết quả gửi webhook | Xử lý |
| --- | --- |
| HTTP 2xx | Lưu ACKNOWLEDGED và đánh result outbox DELIVERED. |
| Timeout, lỗi kết nối, 429, 5xx | Thử lại nếu còn lượt; mỗi vòng tối đa 4 lần. |
| 429 có Retry-After hợp lệ | Chờ ít nhất khoảng thời gian đó, hoặc backoff nếu dài hơn. |
| Redirect hoặc 4xx khác | Không theo redirect; đánh DEAD. |
| Relay chết khi lần gửi còn STARTED | Khi bật lại, ghi UNKNOWN rồi gửi lại nếu còn lượt. |
| Hết lượt | Đánh DEAD; người dùng có thể replay sau khi xử lý nguyên nhân. |

Replay chỉ nhận sự kiện DEAD. Vòng mới giữ nguyên event ID và raw body, đổi mã lần gửi, ký lại với thời gian mới và ghi lý do. Không gọi lại AI. Replay khi chưa DEAD trả 409.

### Chữ ký và bản trùng được kiểm tra thế nào?

Relay lưu JSON thành raw bytes một lần. Chữ ký là HMAC-SHA256 trên timestamp + dấu chấm + raw body. Ba header là X-Webhook-Timestamp, X-Webhook-Signature và X-Delivery-Attempt. Header cuối chỉ để đối chiếu lần gửi, không thay cho xác thực.

Receiver chấp nhận timestamp trong khoảng lệch 5 phút. Sai chữ ký hoặc thời gian trả 401; JSON/schema sai trả 400. Sự kiện phải có type summary.completed, schema_version 1 và version nguyên dương.

Inbox có khóa duy nhất (source, event_id); source lấy từ cấu hình gắn với secret. Cùng ID và cùng nội dung nhận 202; cùng ID nhưng khác nội dung nhận 409. Library worker chỉ thay bản hiện có khi version mới lớn hơn, và chỉ khi đó mới tăng applied_count.

Đây là cơ chế **có thể giao lại nhưng không cập nhật lặp dữ liệu nghiệp vụ**. Không cam kết mỗi job chỉ gọi AI đúng một lần trong mọi tình huống chết tiến trình.

## 4. Sử dụng và đọc dashboard

Chạy start.bat rồi mở http://127.0.0.1:3000/. Script cài dependencies, chuẩn bị cấu hình và chờ các dịch vụ sẵn sàng. Lần đầu cần cấu hình API LLM trong .env hoặc mục Cấu hình AI trên web. Không đưa .env vào bài nộp.

![Giao diện hiện tại: tóm tắt video và cấu hình AI](docs/report-assets/dashboard-block09.png)

### Tóm tắt một link của bạn

1. Mở Tóm tắt video, dán link, chọn ngôn ngữ và độ dài rồi gửi.
2. Theo dõi yêu cầu đang xử lý; đọc kết quả ngay khi summary được lưu.
3. Mở Thư viện để xem kết quả đã được receiver cập nhật.

Nếu Thư viện chưa đổi bản, xem trạng thái đồng bộ. Không bấm tóm tắt lại chỉ để gửi lại webhook: tóm tắt lại tạo job mới và có thể tốn thêm phí AI.

### Chọn và tiếp tục một case

Trong Demo Block-09, mỗi lần chọn case là chuẩn bị **lượt mới**. Mở Link YouTube & cấu hình lượt chạy mới để đổi đầu vào nếu cần; nút Chạy nằm bên ngoài nên vẫn thấy khi đóng cấu hình.

Lịch sử lượt chạy ở cuối trang. Mở một lượt để xem lại hoặc tiếp tục lượt đang dở. Chuyển case không hủy lượt đó. Vì các điểm tạo lỗi dùng chung dịch vụ, chỉ một tình huống lỗi được chạy tại một thời điểm; UI nhắc quay lại lượt chưa xong.

### Đọc Diễn biến và Đối chiếu dữ liệu

Diễn biến ghi thứ tự xử lý, lý do chủ động giữ tiến trình, thao tác Kill và việc bật lại. Chọn một mốc rồi mở Xem dữ liệu để đọc thông tin của mốc đó.

![Bảng đối chiếu của lượt F1 đã lưu; cột Hiện tại được đọc lại](docs/report-assets/comparison-block09.png)

Đối chiếu dữ liệu có hàng riêng cho Dispatch outbox, bản tóm tắt, Result outbox, webhook, inbox và bản trong Thư viện. Các cột là mốc đã lưu; cột cuối là Hiện tại. Mỗi cột có thời gian, ô thay đổi được tô nền nhẹ. Bấm Xem chi tiết trên một hàng để mở payload, trạng thái hoặc lần gửi hiện tại ngay bên dưới.

| Chỗ đang xem | Cách hiểu |
| --- | --- |
| Khi chờ Kill / Sau Kill | Dữ liệu đọc được ở thời điểm hệ thống giữ tiến trình hoặc đã tắt tiến trình. |
| Worker phục hồi | Worker đã hoàn tất phần bị gián đoạn; kết quả có thể vẫn đang chờ giao. |
| Thư viện cập nhật | Receiver đã xử lý và cập nhật bản mới. |
| Hiện tại | Đọc lại dữ liệu bây giờ; Thư viện có thể đã nhận phiên bản từ lượt chạy sau. |
| Chưa kiểm tra được | Chưa có đủ dữ liệu ở ô đó, không có nghĩa trạng thái bằng 0 hoặc chưa từng xảy ra. |

Ví dụ lượt F1 v28: lúc 21:40:33 ngày 19/11, worker đã lưu v28 nhưng sự kiện còn chờ gửi, Thư viện vẫn v27. Đến 21:40:35, dữ liệu đã ghi nhận Thư viện cập nhật v28. Hai mốc này đều đúng. Bảng giữ nguyên dữ liệu quá khứ; không thay v27 bằng phiên bản hiện tại.

Lượt cũ có thể thiếu dữ liệu từng khâu vì được tạo trước khi bổ sung bảng đối chiếu. UI ghi rõ phần thiếu; không điền trạng thái hiện tại vào mốc cũ.

## 5. Các case chạy từ UI

### Chọn case theo điều muốn chứng minh

Bảng sau mô tả kết quả cần thấy, không phải tuyên bố mọi case đã được kiểm tra lại trên UI mới.

| Case | Tình huống | Kết quả đúng trên UI |
| --- | --- | --- |
| H0 | Giao bình thường. | Result outbox đã giao, inbox đã xử lý, Thư viện có bản mới. |
| F1 | Kill worker khi đang lưu kết quả. | Sau Kill chưa có summary/event mới; bật lại thì lưu xong và giao tiếp. |
| F2 | Kill sau khi lưu xong, trước ACK RabbitMQ. | Summary/event vẫn còn; nhận lại job không tạo event thứ hai. |
| F3 | Thư viện đã nhận, relay chưa lưu xác nhận thì bị Kill. | Lần gửi cũ thành UNKNOWN; gửi lại cùng sự kiện, inbox nhận thêm bản sao. |
| F4 | Receiver lưu inbox rồi cố tình ngắt phản hồi. | Có lần gửi lỗi kết nối và lần gửi lại thành công; vẫn một inbox. |
| F5 | Sửa nội dung, chữ ký hoặc thời gian gửi. | Phép thử trả 401; inbox không nhận sự kiện sai. |
| F6 | Gửi trùng rồi gửi nội dung khác cùng ID. | Năm bản sao nhận 202; nội dung khác nhận 409; không thêm bản ghi inbox mới. |
| F7 | Kill worker thư viện khi đang cập nhật. | Sau Kill inbox vẫn chờ xử lý, bản cũ còn nguyên; bật lại thì cập nhật. |
| F8 | Receiver cố tình trả 503 đến hết lượt. | Bốn lần gửi lỗi, outbox DEAD; gỡ lỗi và gửi lại thì đã giao, không gọi lại AI. |
| F9 | Gửi bản mới trước bản cũ. | Hai job; bản cũ không ghi đè và không tăng thêm số lần cập nhật. |
| F10 | Chủ động tắt worker thư viện. | Outbox đã giao nhưng inbox mới RECEIVED; bật worker mới cập nhật Thư viện. |

### 5.1. Chạy rồi quan sát kết quả

Chọn H0 để xem đường đi bình thường. F4 tự ngắt phản hồi một lần; bạn xem lỗi và lần retry trên Diễn biến hoặc chi tiết webhook. Với F9, bấm gửi bản mới, chờ xử lý xong rồi cho bản cũ đi tiếp. Hướng dẫn trên UI chỉ bật thao tác khi đã đến đúng bước.

### 5.2. F8 — hết lượt, gỡ lỗi rồi gửi lại

1. Chọn F8 và bấm Chạy. Case chủ động bật lỗi HTTP 503 ở receiver.
2. Chờ đủ bốn lần gửi và Result outbox chuyển DEAD. Mở chi tiết webhook để xem từng lần.

**Gỡ nguyên nhân**

3. Bấm gỡ lỗi HTTP theo hướng dẫn.
4. Bấm Gửi lại kết quả; theo dõi vòng replay mới, rồi xem inbox và Thư viện.

**Đối chiếu**

5. Event ID và nội dung vẫn giữ nguyên; vòng gửi và mã attempt thay đổi.
6. Không có job tóm tắt mới hoặc lời gọi AI mới do thao tác replay.

### 5.3. F1, F2, F3, F7 — thử Kill tại điểm đã chọn

Chờ UI báo hệ thống chủ động giữ worker/relay, rồi bấm Kill. Đọc cột Sau Kill trước khi bật lại. Không có nút chạy qua marker vì thao tác đó sẽ bỏ qua việc thử tắt đột ngột.

F1/F2 chủ động tắt worker 2 để worker 1 xử lý một mình. F2 còn giữ relay để bạn xem được kết quả đã lưu trước khi cho gửi tiếp. F7 giữ worker thư viện trong lúc cập nhật dở. Việc giữ tiến trình là thiết lập của case, không phải lỗi tự phát.

Sau khi bật lại, xem cột Worker phục hồi và tiếp tục chờ đến mốc Thư viện cập nhật. Riêng F3 cần kiểm tra cả UNKNOWN của lần gửi cũ và bản sao trong inbox.

### 5.4. F5, F6, F9, F10 — kiểm tra bên nhận

F5 giữ relay để các phép thử sai chữ ký/thời gian diễn ra trước lần giao hợp lệ. F6 dùng sự kiện đã nhận để thử gửi trùng và xung đột. F9 kiểm tra thứ tự phiên bản; F10 tách việc tiếp nhận HTTP khỏi việc xử lý inbox.

Nếu muốn dừng một lượt, dùng Kết thúc lượt & khôi phục dịch vụ trong Điều khiển thêm. Khi có bước bị chặn, UI cũng đưa thao tác khôi phục lên phần hướng dẫn. Việc kết thúc sớm được lưu trong lịch sử.

## 6. Các API chính

Các đường dẫn dưới đây là đường dẫn UI dùng qua operator, trừ webhook nội bộ.

### Tạo và đọc yêu cầu

| API | Công dụng |
| --- | --- |
| POST /youtube/summaries | Nhận link, options, request_id và cấu hình AI; lưu job/dispatch outbox, trả 202. |
| GET /api/requests/:id | Tra lại job theo request ID nếu phản hồi tạo yêu cầu bị mất. |
| GET /summaries/:id | Đọc job, kết quả, dispatch và tiến độ. |
| GET /api/dispatch-outbox | Xem các yêu cầu đang chờ gửi hoặc đã gửi broker. |
| GET /api/providers | Đọc cấu hình provider có thể chọn, không trả API key. |

### Giao kết quả và Thư viện

| API | Công dụng |
| --- | --- |
| GET /api/events/:id | Result outbox, raw body/hash, các lần gửi và vòng replay. |
| POST /api/events/:id/replay | Gửi lại sự kiện DEAD; trạng thái khác trả 409. |
| POST /webhooks/summaries | Library API nội bộ: kiểm chữ ký/schema, lưu inbox trước 202. |
| GET /api/inbox/:id | Đọc bản ghi inbox tương ứng event ID. |
| GET /api/library/videos | Danh sách video trong Thư viện. |
| GET /api/library/videos/:id/summary | Bản đã cập nhật; chưa có trả 404. |

### Case demo và lịch sử

| API | Công dụng |
| --- | --- |
| GET /api/demo/catalog | H0–F10, link mẫu và hướng dẫn. |
| POST /api/demo/runs | Chuẩn bị tình huống, tạo job thật và bắt đầu lượt chạy. |
| GET /api/demo/runs/:id | Dữ liệu lượt chạy, job và lời gọi AI. |
| GET /api/demo/runs/:id/guide | Bước đang chạy, timeline, dữ liệu theo mốc và cột Hiện tại. |
| POST /api/demo/runs/:id/guide/action | Kill, bật lại, gỡ lỗi, gửi lại hoặc thực hiện phép thử đúng bước. |
| GET /api/demo/history | Lịch sử có phân trang, lọc theo case và trạng thái. |

## 7. Quyết định kỹ thuật và đánh đổi

### 7.1. Chỉ xử lý nền qua broker

**Quyết định:** API chỉ tiếp nhận; worker thực hiện việc tóm tắt.

**Cách hoạt động:** tạo job cùng dispatch outbox, trả 202 rồi đọc kết quả về sau.

**Phương án thay thế:** chờ AI ngay trong HTTP request.

**Đánh đổi:** không giữ request trong lúc AI xử lý, nhưng phải vận hành broker và theo dõi trạng thái nền.

### 7.2. Tách dispatch outbox và result outbox

**Quyết định:** dùng hai bảng, hai tiến trình gửi riêng.

**Cách hoạt động:** dispatcher gửi job vào RabbitMQ; relay gửi kết quả sang Thư viện.

**Phương án thay thế:** gọi publish hoặc HTTP trực tiếp sau khi lưu DB.

**Đánh đổi:** thêm bảng và tiến trình, nhưng việc cần gửi vẫn còn khi bên gửi bị tắt. Publish đã thành công mà chưa đánh SENT vẫn có thể tạo bản sao.

### 7.3. Lưu kết quả và sự kiện trong cùng transaction

**Quyết định:** summary, DONE và result outbox phải cùng được lưu hoặc cùng bị hủy.

**Cách hoạt động:** khóa job; dùng summary đã lưu nếu có; mỗi job chỉ có một result event.

**Phương án thay thế:** tạo sự kiện sau khi đã đổi DONE.

**Đánh đổi:** transaction cần ngắn; gọi AI ở ngoài transaction. Một sự kiện duy nhất không bảo đảm AI chỉ được gọi đúng một lần trước khi lưu.

### 7.4. Lưu từng lần gửi và cho phép replay

**Quyết định:** phân biệt lần gửi chưa rõ kết quả với lần gửi thất bại đã xác nhận.

**Cách hoạt động:** ghi STARTED trước HTTP; khởi động lại đổi lần dang dở thành UNKNOWN. Replay giữ event/body, tạo vòng mới tối đa bốn lần.

**Phương án thay thế:** gửi lại vô hạn mà không giữ lịch sử.

**Đánh đổi:** cần thao tác xử lý DEAD, đổi lại dễ giải thích lần gửi nào đã xảy ra và vì sao hệ thống gửi lại.

### 7.5. Ký raw body và kiểm thời gian

**Quyết định:** ký đúng bytes đã lưu; receiver không serialize lại trước khi kiểm chữ ký.

**Cách hoạt động:** HMAC-SHA256 với secret cấu hình và timestamp trong khoảng 5 phút; so chữ ký theo thời gian cố định.

**Phương án thay thế:** chỉ dựa vào URL bí mật hoặc ký JSON sau khi parse.

**Đánh đổi:** cần giữ đồng hồ và secret nhất quán. Replay dùng thời gian/chữ ký mới nhưng giữ nguyên nội dung sự kiện.

### 7.6. Inbox nhận trước, worker xử lý sau

**Quyết định:** API nhận webhook chỉ xác minh và lưu inbox trước 202.

**Cách hoạt động:** khóa duy nhất nhận diện bản trùng; worker lưu cập nhật Thư viện và PROCESSED cùng transaction.

**Phương án thay thế:** cập nhật Thư viện ngay trong request webhook.

**Đánh đổi:** có khoảng thời gian đã nhận nhưng chưa xử lý. UI cần thể hiện hai mốc này riêng, như F10.

### 7.7. Chỉ cập nhật khi phiên bản lớn hơn

**Quyết định:** bản đến muộn không được ghi đè bản mới.

**Cách hoạt động:** điều kiện cập nhật yêu cầu incoming version lớn hơn bản hiện có; applied_count chỉ tăng khi thay bản.

**Phương án thay thế:** lấy bản nhận sau cùng theo thời gian HTTP.

**Đánh đổi:** thứ tự giao không còn quyết định phiên bản, nhưng bên gửi phải cấp version nhất quán theo video.

### 7.8. Giữ cache, kết quả AI phục hồi và ngân sách gọi

**Quyết định:** dùng lại phụ đề và kết quả đã chuẩn bị khi có thể.

**Cách hoạt động:** cache phụ đề 24 giờ; lưu summary_preparations; ghi từng lời gọi AI và giới hạn số calls của job. Key riêng được mã hóa, có hạn dùng và xóa khi hoàn tất.

**Phương án thay thế:** lấy lại phụ đề và gọi AI sau mỗi lần nhận message.

**Đánh đổi:** giảm công việc lặp nhưng thêm dữ liệu cần quản lý; vẫn có khoảng trống nếu chết sau phản hồi AI và trước khi lưu kết quả chuẩn bị.

### 7.9. Lưu mốc đối chiếu và đọc riêng trạng thái hiện tại

**Quyết định:** giữ timeline và bảng đối chiếu trong cùng lượt chạy.

**Cách hoạt động:** snapshot được lưu một lần cho từng mốc; cột Hiện tại được đọc lại. Operator còn hoạt động khi một worker bị Kill.

**Phương án thay thế:** chỉ hiện log thô hoặc một bảng trạng thái chung cho toàn hệ thống.

**Đánh đổi:** phải giữ thêm dữ liệu quan sát. Việc đọc hai DB không diễn ra trong một transaction chung; thời gian hiển thị là lúc quan sát, không phải cam kết mọi bảng đổi cùng lúc.

## Danh sách thành viên nhóm

| **Nhóm** | **MSSV** | **Họ và tên** |
| --- | --- | --- |
| **5** | 23127271 | Võ Ngọc Bích Trâm |
| **5** | 23127158 | Nguyễn Thanh Gia Bảo |
| **5** | 23127207 | Đặng Đăng Khoa |
| **5** | 23127006 | Trần Nguyễn Khải Luân |
| **5** | 23127179 | Nguyễn Bảo Duy |
