# briefly. — Báo cáo hệ thống tóm tắt YouTube

Hai cách xử lý cùng một yêu cầu: Đồng bộ và Qua hàng đợi. Tài liệu mô tả bản triển khai ngày 16/11/2026; các mốc V0–V3 thuộc lịch sử trước đó.

## 1. Bài toán và phạm vi

Người dùng muốn đọc nhanh ý chính của một video. Hệ thống nhận link YouTube, lấy phụ đề, yêu cầu AI tóm tắt rồi lưu kết quả để xem lại. Ngôn ngữ đầu ra có tiếng Việt/English, độ dài có Ngắn gọn/Chi tiết.

Khó khăn nằm ở hai dịch vụ bên ngoài: YouTube có thể giới hạn truy cập phụ đề, AI có thể quá tải hoặc phản hồi chậm. Worker cũng có thể dừng sau khi gọi AI nhưng chưa kịp lưu. Vì vậy, hệ thống cần trả lời được ba câu hỏi: **yêu cầu đang ở đâu, có nên thử lại, và kết quả đã được lưu chưa?**

Ứng dụng chỉ dựa trên transcript/phụ đề. Không tải audio để nhận dạng giọng nói; không coi lỗi truy cập YouTube là bằng chứng video thiếu transcript. Bản tóm tắt phản ánh phụ đề và vẫn có giới hạn của mô hình AI, không phải dịch vụ kiểm chứng nội dung video.

## 2. Kiến trúc và luồng xử lý

![Kiến trúc tổng thể: giao diện, API, broker, hai worker và các dịch vụ phụ thuộc](docs/report-assets/architecture.svg)

| Thành phần | Vai trò |
| --- | --- |
| Giao diện và bộ điều khiển demo | Nhận thao tác, phục vụ trang, đọc lịch sử và dừng/bật service được phép. Vẫn hoạt động khi API dừng. |
| API | Kiểm tra đầu vào, lưu công việc, xử lý trực tiếp hoặc gửi message vào broker. |
| RabbitMQ | Giữ message chờ, bàn giao cho worker, giữ message chờ retry và DLQ. |
| Worker 1, Worker 2 | Mỗi worker nhận tối đa một message chưa ACK tại một thời điểm; lấy phụ đề, gọi AI và lưu kết quả. |
| PostgreSQL | Lưu công việc, phụ đề, summary, lịch sử xử lý và lời gọi AI. API, worker và bộ điều khiển đều đọc/ghi dữ liệu này. |

**Đồng bộ — SYNC:** API thực hiện toàn bộ công việc trong request. Thành công thì trả kết quả; thất bại thì lưu FAILED và trả lỗi. Luồng này không tạo message hoặc đưa lỗi vào DLQ.

**Qua hàng đợi — QUEUE:** API lưu job, gửi message và chờ RabbitMQ xác nhận đã nhận trước khi trả 202. Worker làm việc phía sau; giao diện đọc tiến độ đến khi có kết quả hoặc lỗi cần xử lý. **202 là đã tiếp nhận, chưa phải hoàn thành.**

Cả hai dùng chung cách lấy phụ đề và tóm tắt. Phụ đề thật được lưu tạm để dùng lại (cache) theo video/ngôn ngữ trong 24 giờ; các lượt lấy mới được giãn cách để giảm truy cập YouTube. Transcript dài được chia phần rồi tổng hợp, nên một job có thể gọi AI nhiều lần.

### Một lần tóm tắt đi qua hệ thống như thế nào?

![Luồng chính và các nhánh thay thế của một lần tóm tắt](docs/report-assets/summary-flow.svg)

**Luồng chính:** kiểm tra link → lưu job → lấy phụ đề → gọi AI → lưu summary và DONE → hiển thị kết quả. Với QUEUE, có thêm gửi/nhận message và ACK; với SYNC, API tự xử lý rồi trả kết quả trong request.

**Luồng thay thế:** đầu vào sai được từ chối trước khi tạo job; publish chưa được xác nhận giữ lại job để kiểm tra. Job DONE nhận lại message thì bỏ qua AI. Khi xử lý gặp lỗi, SYNC trả lỗi; QUEUE phân loại để retry hoặc DLQ. Các nhánh này giữ đúng nguyên nhân lỗi, không biến mọi thất bại thành “không có transcript”.

### Vì sao nhận lại message không tạo thêm kết quả?

Worker giữ quyền xử lý có thời hạn và gia hạn khi còn làm việc. Khi lưu kết quả, database kiểm tra quyền này, lưu summary và đánh dấu DONE trong cùng transaction — các thay đổi cùng được lưu hoặc cùng bị hủy. Mỗi job chỉ được có một summary cuối cùng. Sau đó worker mới ACK — báo với broker rằng message đã xử lý xong.

Nếu worker dừng trước ACK, broker có thể giao lại message. Job đã DONE sẽ ghi **DUPLICATE** và ACK, không gọi AI thêm. Nếu AI đã trả lời nhưng chưa lưu, lần giao lại có thể phải gọi AI lần nữa. F5 và F8 minh họa hai thời điểm này.

## 3. Message, retry và DLQ

Job là công việc lưu trong database. Message là thông tin gửi qua broker để worker biết cần xử lý job nào. Một lần chạy có thể chứa nhiều jobs; mỗi job có nhiều lượt xử lý nhưng tối đa một summary cuối cùng.

### Năm queue hiện có

| Queue | Dùng để làm gì? |
| --- | --- |
| `summaries` | Message sẵn sàng giao cho worker. |
| `summaries.retry` | Chờ 1 giây rồi quay lại queue chính. |
| `summaries.retry.3s` | Chờ 3 giây rồi quay lại queue chính. |
| `summaries.retry.9s` | Chờ 9 giây rồi quay lại queue chính. |
| `summaries.dlq` | Giữ message đã dừng để kiểm tra; không tự xử lý tiếp. |

Ba queue retry có thời gian chờ cố định riêng. Hết thời gian, RabbitMQ tự chuyển message về `summaries`. Không có queue chờ lâu riêng cho YouTube/LLM.

![Lịch retry tối đa bốn lượt; thành công thì dừng sớm](docs/report-assets/retry.svg)

Ví dụ, lỗi 503 kéo dài đi qua 4 lượt, với khoảng chờ **1 → 3 → 9 giây** giữa các lượt. Các mốc 0/1/4/13 giây trong sơ đồ bỏ qua thời gian xử lý; thực tế có thể lâu hơn. `Retry-After` là thời gian chờ provider đề nghị; bản lab ghi lại nhưng vẫn dùng lịch chung để demo nhất quán.

### Quyết định theo loại lỗi

| Tình huống | Hành vi của QUEUE |
| --- | --- |
| AI trả 429 vì giới hạn truy cập | Lỗi tạm thời → retry; hết lượt thì DLQ với lý do RETRIES_EXHAUSTED. |
| AI trả 503 vì quá tải | Xử lý như lỗi tạm thời ở trên. |
| Database hủy transaction vì deadlock | Hủy phần thay đổi chưa hoàn tất, chờ rồi thử lại. |
| Video không có transcript; đầu vào V9 được xác nhận không audio | Lỗi vĩnh viễn → DLQ ngay, không retry. V9 là dữ liệu kiểm thử riêng. |
| Message thiếu job_id | DLQ ngay, ghi lý do trong nhật ký message; không tạo job giả để ghi lỗi. |
| Message của job đã DONE | DUPLICATE + ACK; không retry, không DLQ, không thêm summary hoặc lời gọi AI. |

YouTube 429 và lỗi mạng tạm thời cũng theo lịch retry chung. Sai key, thiếu quyền, sai model hoặc endpoint cần sửa cấu hình, không lặp lại vô ích.

DLQ có hai lý do dừng: **lỗi vĩnh viễn** và **lỗi tạm thời đã hết lượt**. Hết lượt không làm 429/503 trở thành lỗi vĩnh viễn. Khi đã xử lý nguyên nhân, người dùng có thể gửi lại job lỗi tạm thời nếu còn ngân sách/key hợp lệ. Job ID và Message ID giữ nguyên, lịch sử nối thêm theo chu kỳ mới. Lỗi vĩnh viễn không có nút gửi lại.

## 4. Sử dụng và đọc dashboard

Khởi động theo README, mở http://127.0.0.1:3000/. Không cần mở RabbitMQ Management hay database để thực hiện các demo dưới đây.

![Hai tab và khu vực điều khiển trên giao diện ứng dụng](docs/report-assets/dashboard.png)

**Đọc hình:** phía trên là hai tab và **Xử lý & API**; bên trái là đầu vào, bên phải là kết quả. Trong tab Demo, **Theo dõi message** nằm trên cùng, **Dịch vụ thật** dưới form và **Lịch sử lần chạy** cuối trang. Các phần chi tiết có thể đóng/mở.

### Tóm tắt một link của bạn

1. Mở tab **Tóm tắt video**, dán link, chọn ngôn ngữ và độ dài.
2. Trong **Xử lý & API**, chọn Đồng bộ hoặc Qua hàng đợi. Dùng cấu hình website hoặc nhập key riêng cùng base URL, model và kiểu API tương ứng.
3. Bấm **Tóm tắt video** và đọc kết quả/lỗi cạnh link. Lần chạy tự lưu, kể cả thất bại; không có bước lưu thủ công.
4. Muốn xem lại, mở **Demo & messages → Lịch sử lần chạy**, chọn đúng ngày giờ và video.

Các case mẫu tự chọn chế độ và dữ liệu phù hợp; muốn tự đổi cách xử lý, chọn **Link của bạn**. Key riêng được xóa khỏi ô nhập sau khi gửi, không lưu trong browser storage. Server mã hóa key, cho phép dùng tối đa 24 giờ và xóa khi công việc hoàn thành.

### Bốn số đếm có nghĩa gì?

| Nhãn trên UI | Ý nghĩa |
| --- | --- |
| Chờ bộ xử lý | Message đang sẵn sàng trong `summaries`. |
| Bộ xử lý đang giữ | Broker đã giao message nhưng chưa nhận ACK; đây là trạng thái, không phải queue thứ sáu. |
| Chờ thử lại | Tổng message trong ba queue retry. |
| Đã dừng vì lỗi | Message hiện ở DLQ. |

Các số đếm là tình hình chung của broker, không riêng lần chạy đang xem. Bảng bên dưới là bước gần nhất được ghi trong database, có message và thời điểm cập nhật; không khẳng định message đó vẫn còn trong queue. UI chỉ đọc metrics và nhật ký, không lấy rồi trả message vào broker. Khi RabbitMQ dừng, số đếm không đọc được; không hiểu dấu “—” là 0.

### Xem dữ liệu từng lần chạy

Mở **Dữ liệu và lịch sử xử lý** bên dưới kết quả:

| Phần hiển thị | Câu hỏi được trả lời | Dữ liệu chính |
| --- | --- | --- |
| Công việc và kết quả | Đúng job/message chưa? Có summary hay dừng vì lý do gì? | jobs, summaries |
| Lịch sử xử lý | Worker nào, lúc nào, lỗi gì, tiếp theo retry hay DLQ? | processing_attempts, process_events |
| Lời gọi AI thật | Thực sự gọi provider bao nhiêu lần, nhận HTTP gì? | llm_invocations |
| Trước và sau khi xử lý lại | Có giữ cùng công việc, có kết quả mới và thêm lượt nào? | replay_events |
| Message không hợp lệ | Vì sao message không xác định được công việc bị đưa vào DLQ? | broker_events |

**Lượt xử lý không bằng số lời gọi AI.** F2 có 3 lượt nhưng chỉ 1 lời gọi thật nếu thành công ngay: hai lượt đầu bị chặn bởi lỗi kiểm thử trước provider. Snapshot trước/sau replay là dữ liệu DB được lưu tự động, không phải thao tác đọc message khỏi queue.

### Bản nào là mới nhất?

Mặc định UI chọn bản có số phiên bản cao nhất đã hoàn thành trong lần chạy, không chọn bản vừa hoàn thành cuối cùng. Mỗi bản ghi thời điểm tạo, hoàn thành và tổng thời gian. Khi chọn bản cũ, bấm **Xem bản mới nhất** để quay lại. Với link người dùng, nút này cũng có thể mở lần chạy khác của cùng video nếu có bản mới hơn; case mẫu có nhóm dữ liệu riêng để không làm sai kết quả của nhau.

## 5. Các case chạy từ UI

**Ký hiệu thao tác:** **Chạy** = chọn mẫu và gửi, hệ thống tự xử lý các lượt sau đó. **Tự thao tác** = người dùng phải bấm nút tiếp theo. **Dừng thật** = container thực sự dừng; điểm giữ chỉ giúp chọn đúng thời điểm.

Trước khi bắt đầu, khôi phục hạ tầng của ca trước, ghi nhận số message hiện có và chỉ chạy một ca có thao tác dịch vụ tại một thời điểm. Chọn đúng lần chạy/Message ID để xem; không kết luận chỉ từ bộ đếm chung. Dữ liệu cũ không tự xóa khi chuyển case hoặc refresh.

### 5.1. Chạy rồi quan sát kết quả

Ở tab Demo, chọn mẫu rồi bấm **Chạy mẫu…**. Các mẫu dưới không tự dừng dịch vụ.

| Mẫu | Đầu vào và mục đích | Cần quan sát |
| --- | --- | --- |
| B0 | Một video có phụ đề, Đồng bộ. | Có kết quả trong request; không message broker. |
| H0 | Một video có phụ đề, Qua hàng đợi. | Job được nhận trước, sau đó DONE, có summary và ACK. |
| H1 | Cùng video có phụ đề, 20 jobs; bật cả hai worker. | Mở bảng Các yêu cầu trong lần chạy: đủ 20 jobs DONE khi thành công; ngân sách tối thiểu 20 calls. |
| F2 | Chèn 429 → 429 → cho phép gọi AI. | Hai lượt retry chờ 1 rồi 3 giây, lượt thành công gọi AI thật; không DLQ nếu provider thành công. |
| F3 | Video không có transcript tại lần kiểm tra gần nhất. | Nếu YouTube xác nhận không có phụ đề: NO_TRANSCRIPT, 1 lượt, 0 AI calls, DLQ ngay. Nếu lỗi truy cập, phải hiện đúng lỗi truy cập. |
| F7 | Hai bản cùng video; bật cả hai worker. Bản 1 chờ bản 2. | Bản 2 xong trước; bản 1 xong muộn vẫn không thay bản mặc định. Có thể chọn từng bản cùng ngày giờ. |
| V9 | Dữ liệu kiểm thử tạo sẵn (fixture), khai báo không audio. | NO_AUDIO, không gọi AI, không retry; không kết luận video YouTube mẫu thiếu âm thanh. |
| Deadlock | Tạo deadlock PostgreSQL thật trên hai dòng dữ liệu demo. | Lượt đầu DB_DEADLOCK, vào retry; lượt sau có thể hoàn thành bằng AI thật. |
| Message thiếu job_id | Gửi message cố ý thiếu định danh công việc. | DLQ ngay, có nhật ký lý do, không gọi AI hoặc tạo summary. |
| Message của job đã hoàn thành | Tạo summary thật, sau đó **tự bấm Gửi lại message đã xong**. | Thêm DUPLICATE; giữ nguyên một summary và số AI calls. |

B0/H0/H1/F2/F7 dùng video ngắn có phụ đề `JnfBXjWm7hc`; F3 dùng `aqz-KE-bpKQ`. Link được điền sẵn. F2/F4 chèn lỗi có nhãn trước lời gọi provider; không dùng Mock-LLM hoặc kết quả AI giả. Trạng thái 200 trong kịch bản chỉ cho phép đi tiếp tới provider thật, không bảo đảm provider thành công.

### 5.2. F4 — hết lượt, sửa nguyên nhân rồi gửi lại

1. Chọn **F4 · Hết lượt thử và xử lý lại**, chạy mẫu. Bốn lượt đều bị chèn lỗi 503; sau ba khoảng chờ 1/3/9 giây, message vào DLQ.
2. Mở **Lịch sử xử lý**: có 4 lượt lỗi, lượt cuối chuyển hàng đợi lỗi; **Lời gọi AI thật** vẫn là 0.
3. Bấm **Gỡ lỗi 503 của mẫu**. Message vẫn ở DLQ: gỡ lỗi chưa có nghĩa tự chạy lại.
4. Bấm **Thử xử lý lại message**. Worker xử lý chu kỳ mới; khi provider thật thành công, job DONE và có summary.
5. Mở **Trước và sau khi xử lý lại**: cùng Job ID/Message ID, từ chưa có summary sang đã có; tổng lượt tăng từ 4 lên 5, AI calls từ 0 lên 1 nếu thành công ngay.

![Lịch sử F4 và dữ liệu trước sau replay của một lần kiểm chứng thật](docs/report-assets/replay.png)

Ảnh ghi lại lượt kiểm chứng ngày 16/11/2026. Dữ liệu đó đã được dọn khỏi DB sau kiểm thử; app sẽ hiển thị lịch sử mới của bạn, không tự xuất hiện lại lần chạy trong ảnh.

### 5.3. F1, F5, F8 — tự dừng worker ở ba thời điểm

Cả ba dùng cùng cách thao tác, nhưng điểm dừng và kết quả cần chứng minh khác nhau:

1. Bấm **Khôi phục tất cả**, đợi dịch vụ hoạt động. Chọn F1, F5 hoặc F8; **Dừng Worker 2** trước để Worker 1 nhận việc.
2. Bấm chạy mẫu. Chờ vùng kết quả báo đang giữ tại Worker 1; xem message và AI calls ở đúng điểm giữ trong bảng dưới.
3. Bấm **Dừng** tại Worker 1. Cả hai worker hiện dừng; message chưa ACK có thể quay về trạng thái chờ. Không bấm **Tiếp tục xử lý**, vì nút đó chỉ bỏ điểm giữ, không mô phỏng crash.
4. Bấm **Khởi động Worker 2**. Đợi giao lại message và kết quả; có thể cần vài giây để quyền xử lý cũ hết hạn.
5. Đối chiếu lịch sử xử lý, summary và AI calls. Kết thúc bằng **Khôi phục tất cả** để bật lại dịch vụ và bỏ điểm giữ còn lại.

| Mẫu | Trước khi tự dừng Worker 1 | Sau khi Worker 2 nhận lại |
| --- | --- | --- |
| F1 — trước gọi AI | Chưa summary, 0 AI calls. | Xử lý lại và gọi AI; thường 1 call cho video ngắn thành công ngay, một summary. |
| F5 — sau lưu, trước ACK | Job DONE, có summary, thường 1 AI call; message còn đang giữ. | Ghi DUPLICATE và ACK; không tăng AI calls hoặc summary. |
| F8 — sau AI trả lời, trước lưu | Thường 1 AI call, chưa summary. | Có thể gọi AI lần nữa; lượt mẫu đã kiểm chứng là 2 calls, cuối cùng chỉ một summary. |

Nút **Dừng** của API/worker gửi lệnh kill thật. Dừng RabbitMQ là stop thật. Không service nào tự bật lại chỉ vì refresh. “Thường 1 call” giả định video ngắn, provider thành công ngay; lỗi thật hoặc transcript dài có thể làm số calls khác đi.

### 5.4. F6 — message còn sau restart và khoảng trống gửi message

**A. RabbitMQ dừng rồi bật lại**

1. Khôi phục tất cả, chọn **F6**, giữ **Không giữ**, số yêu cầu **5**. Tự dừng cả hai worker, sau đó gửi 5 yêu cầu.
2. Mở **Theo dõi message**. Nếu broker ban đầu trống, có 5 message chờ; các job chưa có summary và chưa gọi AI.
3. Tự **Dừng RabbitMQ**. UI báo không đọc được số message, không coi là đã mất message. Tự **Khởi động RabbitMQ**, đợi broker sẵn sàng.
4. Kiểm tra 5 message vẫn còn so với trước lúc dừng. Bật hai worker; đợi đủ 5 jobs DONE và 5 summaries nếu provider thành công.

**B. API dừng sau khi lưu job nhưng trước khi gửi message**

1. Khôi phục hạ tầng; vẫn chọn F6, đặt **số yêu cầu 1** và **Điểm giữ → Trước khi API gửi message**. Gửi yêu cầu.
2. Đợi kết quả báo giữ tại API, chưa gửi; tự bấm **Dừng API**. Trang và lịch sử vẫn đọc được vì do bộ điều khiển phục vụ.
3. Bấm **Khởi động API**. Job cũ vẫn đã lưu nhưng chưa xác nhận gửi, không có summary và không tự gọi AI.
4. Giữ lần chạy làm bằng chứng; **Khôi phục tất cả** kết thúc demo nhưng không tự gửi job đó. Có thể tạo yêu cầu mới để tiếp tục dùng app.

Job trong phần B là công việc đã lưu nhưng chưa có message được xác nhận, thường gọi là *orphan*. Đây là giới hạn cố ý được phơi bày: database và broker không có transaction chung. Khôi phục service không có nghĩa tất cả công việc dang dở đã hoàn thành.

## 6. Các API chính

Các đường dẫn dưới dùng chung gốc **http://127.0.0.1:3000**. Bộ phục vụ giao diện trả trực tiếp API đọc lịch sử/điều khiển, chuyển request nghiệp vụ còn lại tới API xử lý.

### API giao diện đang sử dụng

| Phương thức và đường dẫn | Mục đích |
| --- | --- |
| POST `/api/workspace/runs` | Tạo lần chạy từ link/case, lưu lịch sử trước khi xử lý. Dùng request_id để nhận diện lần gửi. |
| GET `/api/workspace/catalog` | Danh sách case cùng đầu vào, chế độ và gợi ý thao tác. |
| GET `/api/workspace/runs/:id` | Kết quả, link, jobs, từng lượt xử lý, AI calls và trước/sau replay. |
| GET `/api/workspace/history` | Lần chạy tự lưu, gồm cả thất bại. |
| GET `/api/workspace/messages` | Bước gần nhất đã ghi nhận; không lấy delivery khỏi broker. |
| GET `/api/workspace/state` | Trạng thái service và số message hiện tại. |
| GET `/api/workspace/requests/:id` | Tìm lại lần chạy khi mất phản hồi hoặc refresh. |
| POST `/api/workspace/runs/:id/clear-fault` | Gỡ lỗi chèn của F4, không tự replay. |
| POST `/api/workspace/jobs/:id/retry` | Gửi lại job lỗi tạm thời đủ điều kiện từ DLQ. |
| POST `/api/workspace/jobs/:id/redeliver` | Gửi lại message job DONE trong mẫu Duplicate. |
| POST `/api/services/:service/:operation` | Dừng/bật API, RabbitMQ, worker; `all/restore` khôi phục hạ tầng. |
| POST `/api/services/jobs/:id/release` | Bỏ điểm giữ để công việc đi tiếp, không dừng service. |

### API nghiệp vụ và kiểm tra

| Phương thức và đường dẫn | Mục đích |
| --- | --- |
| POST `/youtube/summaries` | Tóm tắt link với SYNC/QUEUE. SYNC trả kết quả, QUEUE trả 202 cùng Job ID. |
| GET `/summaries/:job_id` | Trạng thái công việc và summary đã lưu. |
| GET `/summaries/:job_id/attempts` | Các lượt xử lý của job. |
| GET `/videos/:video_id/summary` | Bản có số phiên bản cao nhất đã DONE của video. |
| GET `/api/providers` | Provider/model và lựa chọn API, không trả API key. |
| GET `/health` | Tình trạng kết nối của API với các thành phần. |

Đây là danh sách phục vụ luồng chính, không phải toàn bộ endpoint hồi quy của lab. Thao tác quản trị yêu cầu quyền local của giao diện hoặc lab token; không phải API quản trị công khai. Nhận 202 cần đọc tiếp trạng thái job; nhận 503 khi mất kết nối cần kiểm tra lịch sử/Job ID trước khi gửi mới.

## 7. Quyết định kỹ thuật và đánh đổi

| Quyết định | Cơ chế và lợi ích | Đánh đổi hoặc giới hạn |
| --- | --- | --- |
| Hai chế độ cùng luồng xử lý | So sánh chờ trong request với nhận trước, xử lý nền; cùng đầu vào và LLM. | Queue giúp API không phải chờ LLM, không làm LLM tự chạy nhanh hơn; thêm broker, worker và theo dõi trạng thái. |
| ACK sau lưu hoặc xác nhận chuyển tiếp | Trước ACK lỗi, bản retry/DLQ phải được broker xác nhận. Quyết định chuyển đang dở được lưu để tiếp tục khi nhận lại. | Lưu DB và gửi broker chưa có cam kết chung; message có thể được giao nhiều lần. Chưa có cơ chế outbox ghi nhận và tự gửi các job orphan. |
| Quyền xử lý có hạn + một summary/job | Khóa DB, kiểm tra chủ xử lý khi commit; nhận lại job DONE thì bỏ qua AI. | Không bảo đảm một lần gọi AI duy nhất khi crash trước commit; F8 có thể tốn phí lần nữa. |
| Retry chung 1/3/9, tối đa 4 lượt | Dễ quan sát, có giới hạn; thư viện gọi AI không retry ngầm ngoài chính sách. | Có thể quá ngắn cho giới hạn truy cập thật. Retry-After chỉ dùng chẩn đoán; hết lượt cần người xử lý. |
| Phụ đề và cache thật | Không cần tải audio; giảm thời gian/truy cập YouTube. Chỉ lấy dữ liệu cần thay vì toàn bộ metadata. | Không phục vụ video thiếu transcript; cache tối đa 24 giờ có thể chưa phản ánh phụ đề vừa sửa. |
| Adapter Responses/Chat Completions | Dùng provider tương thích và key riêng; chốt cấu hình theo job. | Không có “key nào cũng dùng được”; endpoint/model/protocol phải khớp. Host tùy chỉnh phải được cho phép. |
| Mã hóa key riêng, giới hạn lượt gọi | Key không nằm trong message/browser storage; ngân sách chặn chi phí vượt mức đã đặt. | Key hết hạn/mất khóa mã hóa cần yêu cầu mới. Lab local chưa có phân quyền nhiều người dùng. |
| Giao diện/điều khiển tách khỏi API | API chết vẫn xem lịch sử, bật lại được. Chỉ điều khiển bốn service cố định, thao tác có mã chống lặp. | Bộ điều khiển có quyền Docker, chỉ phù hợp lab cục bộ; chưa phải thiết kế triển khai công khai. |
| Hiện bản cao nhất đã hoàn thành | Tránh bản cũ xong chậm thay bản mới; ngày giờ giúp chọn đúng kết quả. | Bản cao hơn còn chạy chưa có kết quả để hiện; mở lịch sử cũ vẫn giữ ngữ cảnh lần chạy đó. |

## 8. Cách kiểm chứng và phạm vi đã xác nhận

**Bộ mặc định:** khi app sẵn sàng, chạy `pnpm.cmd test:all`. Bộ này kiểm tra unit, API, browser, PostgreSQL/RabbitMQ thật và dừng/bật API thật. Fixture có nhãn; không tạo summary bằng API AI trong bộ mặc định. Chạy tuần tự với demo hạ tầng.

**UI với API thật:** `pnpm.cmd test:workspace:real --allow-paid H0 F2 F4 F7` chạy các mẫu được chỉ định. Thêm H1 để kiểm tra 20 jobs. `pnpm.cmd demo:verify-ui --allow-paid` dùng browser bấm UI để kiểm chứng F1/F5/F8/F6. Đây là harness của người phát triển; demo thuyết trình bằng tay theo mục 5, không cần gọi script.

Đợt kiểm chứng 16/11/2026 có 18 lần chạy, 41 jobs, 37 summaries và 38 lời gọi AI thành công. F8 gọi lại AI trước commit; hai job F6 là orphan; F3/V9 dừng vì lỗi vĩnh viễn. Lượt đầu có lỗi chờ DOM lịch sử trong harness H0; artifact được giữ, sau đó sửa harness và kiểm tra lại UI. Bộ mặc định có 54 unit, 7 Python cùng các kiểm tra DB/broker/API/UI đạt; các chỉnh sửa cuối được kiểm tra bổ sung theo phần bị ảnh hưởng.

Bằng chứng và ảnh lưu ở `docs/evidence/two-modes/`. Lịch sử kiểm thử trong DB và message cũ đã được dọn sau khi lưu bằng chứng, giữ nguyên cấu hình bí mật. Kết quả này mô tả lần kiểm chứng đã thực hiện, không bảo đảm YouTube/provider luôn sẵn sàng trong lần chạy sau. River Responses đã được gọi thật; adapter/provider khác không được xem là đã kiểm chứng có phí chỉ vì có trong danh sách cấu hình.
