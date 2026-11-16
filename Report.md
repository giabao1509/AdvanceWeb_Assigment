# briefly. — Báo cáo hệ thống tóm tắt YouTube

Hai cách xử lý cùng một yêu cầu: **Đồng bộ (SYNC)** và **Qua hàng đợi (QUEUE)**. Tài liệu mô tả bản triển khai ngày 16/11/2026; các mốc V0–V3 thuộc lịch sử trước đó.

## 1. Bài toán và phạm vi

Người dùng muốn đọc nhanh ý chính của một video. Hệ thống nhận link YouTube, lấy phụ đề, yêu cầu AI tạo bản tóm tắt (summary) rồi lưu để xem lại. Đầu ra có tiếng Việt/English và độ dài Ngắn gọn/Chi tiết.

YouTube có thể giới hạn truy cập; dịch vụ AI có thể quá tải hoặc phản hồi chậm. Bộ xử lý cũng có thể dừng sau khi gọi AI nhưng chưa kịp lưu kết quả. Vì vậy, hệ thống cần trả lời được: **yêu cầu đang ở đâu, có nên thử lại, và kết quả đã được lưu chưa?**

Ứng dụng chỉ dựa trên transcript/phụ đề, không nhận dạng giọng nói từ audio. Lỗi truy cập YouTube không đồng nghĩa video thiếu transcript. Summary phản ánh phụ đề và vẫn có giới hạn của mô hình AI, không phải kết quả kiểm chứng nội dung video.

### Đọc báo cáo này như thế nào?

Đọc mục 1–3 để hiểu luồng xử lý; dùng mục 4–5 khi thao tác trên ứng dụng. Mục 6 để tra API, mục 7 giải thích lựa chọn thiết kế và mục 8 nêu bằng chứng cùng giới hạn kiểm chứng.

Một request hợp lệ được lưu thành job. Trong QUEUE, RabbitMQ giữ message để bàn giao job cho worker. Worker xử lý và chỉ ACK message gốc sau khi đã lưu kết quả hoặc bàn giao lỗi an toàn. Lỗi tạm thời có thể retry; lỗi vĩnh viễn hoặc hết lượt được đưa vào DLQ.

| Thuật ngữ | Cách hiểu trong hệ thống |
| --- | --- |
| Request | Một lần người dùng gửi yêu cầu qua giao diện/API. |
| Job | Công việc được lưu trong database, có định danh để theo dõi. |
| Message | Thông tin RabbitMQ dùng để bàn giao job cho worker. |
| Worker | Tiến trình nhận message và thực hiện công việc. |
| ACK | Xác nhận đã xử lý xong message gốc, để RabbitMQ không cần giao lại. |
| Retry | Chờ rồi thử xử lý lại khi gặp lỗi tạm thời. |
| DLQ | Queue giữ message đã dừng, không tự chạy tiếp. |
| Lượt xử lý / lời gọi AI | Một lần thử xử lý job / một yêu cầu thực sự gửi tới dịch vụ AI. Hai số này có thể khác nhau. |

Trong báo cáo, *gửi lại từ DLQ* là thao tác replay do người dùng chủ động thực hiện. Một lần chạy trên UI có thể tạo một hoặc nhiều jobs; mỗi job mang một số phiên bản kết quả. Số phiên bản này khác với hai chế độ SYNC/QUEUE.

## 2. Kiến trúc và luồng xử lý

### Hai chế độ khác nhau ở đâu?

| Câu hỏi | SYNC | QUEUE |
| --- | --- | --- |
| Ai xử lý? | API trong cùng request. | Worker sau khi nhận message. |
| API trả lúc nào? | Khi có kết quả hoặc lỗi. | Khi lưu job và RabbitMQ xác nhận nhận message: HTTP 202. |
| Theo dõi kết quả? | Nhận trong phản hồi. | UI đọc trạng thái job về sau. |
| Lỗi xử lý? | Trả lỗi, lưu FAILED; không có DLQ. | Retry hoặc DLQ tùy loại lỗi. |

**202 chỉ xác nhận tiếp nhận, không xác nhận hoàn tất.** QUEUE phản hồi tiếp nhận sớm hơn vì không chờ AI xử lý xong; nó không làm bản thân AI chạy nhanh hơn.

![Kiến trúc tổng thể: giao diện, API, RabbitMQ, hai worker và các dịch vụ phụ thuộc](docs/report-assets/architecture.svg)

Đọc hình từ **Trình duyệt → Giao diện/điều khiển → API**. Từ API, SYNC xử lý trực tiếp; QUEUE đi qua RabbitMQ và worker. Cả hai lấy phụ đề, gọi AI rồi lưu vào PostgreSQL. Nét đứt biểu thị các kết nối dữ liệu dùng chung.

| Thành phần | Vai trò |
| --- | --- |
| Giao diện và bộ điều khiển demo | Phục vụ trang, đọc lịch sử, dừng/bật dịch vụ được phép; vẫn chạy khi API dừng. |
| API | Kiểm tra đầu vào, lưu job, xử lý trực tiếp hoặc gửi message. |
| RabbitMQ | Giữ và bàn giao message; có queue chính, retry và DLQ. |
| Worker 1, Worker 2 | Mỗi worker nhận tối đa một message chưa ACK tại một thời điểm, lấy phụ đề, gọi AI và lưu kết quả. |
| PostgreSQL | Lưu jobs, phụ đề, summaries, lượt xử lý, lời gọi AI và lịch sử. |

### Một lần tóm tắt đi qua hệ thống như thế nào?

1. Người dùng gửi link, ngôn ngữ và độ dài mong muốn.
2. API kiểm tra đầu vào và cấu hình AI.
3. API lưu job cùng số phiên bản kết quả.
4. SYNC xử lý tại API; QUEUE gửi message, nhận xác nhận từ RabbitMQ rồi giao việc cho worker.
5. Thành phần xử lý lấy phụ đề và gọi AI để tạo summary.
6. Hệ thống lưu summary và DONE. SYNC trả kết quả; với QUEUE, worker ACK sau lưu và UI đọc tiến độ/kết quả.

Phụ đề thật được lưu tạm để dùng lại (cache) trong 24 giờ theo video/ngôn ngữ. Các lượt lấy mới được giãn cách để giảm truy cập YouTube. Transcript dài được chia phần rồi tổng hợp, nên một job có thể cần nhiều lời gọi AI.

### Khi không đi theo luồng chính

| Tình huống | Hệ thống làm gì? |
| --- | --- |
| Đầu vào không hợp lệ | Từ chối trước khi tạo job, báo rõ nguyên nhân. |
| Gửi message chưa được xác nhận | Giữ job và lỗi để kiểm tra; không coi là đã tóm tắt thành công. F6-B minh họa khoảng trống trước lần gửi đầu tiên. |
| Message của job đã DONE được giao lại | Ghi DUPLICATE và ACK, không gọi AI hoặc thêm summary. |
| Lỗi xử lý tạm thời | SYNC trả lỗi; QUEUE chờ rồi thử lại nếu còn lượt. |
| Lỗi vĩnh viễn hoặc đã hết lượt | SYNC lưu FAILED; QUEUE chuyển message vào DLQ với lý do dừng riêng. |

Sơ đồ sau gộp luồng chính và các nhánh thay thế để tra cứu. Dùng **Xem lớn** khi cần lần theo từng mũi tên.

![Luồng chính và các nhánh thay thế; màu xanh là xử lý thông thường, nét đứt là nhánh lỗi hoặc giao lại](docs/report-assets/summary-flow.svg)

### Một kết quả được lưu, không có nghĩa chỉ gọi AI một lần

Mỗi job chỉ có tối đa một summary cuối cùng trong database. Job đã DONE nhận lại message sẽ bỏ qua AI. Tuy nhiên, nếu AI đã trả lời mà worker dừng trước khi lưu, lần nhận lại có thể phải gọi AI lần nữa. Hai mốc này được đối chiếu bằng F5 và F8 ở mục 5.3.

## 3. Message, retry và DLQ

### Năm queue hiện có

| Queue | Dùng để làm gì? |
| --- | --- |
| `summaries` | Message sẵn sàng giao cho worker. |
| `summaries.retry` | Chờ 1 giây rồi quay lại queue chính. |
| `summaries.retry.3s` | Chờ 3 giây rồi quay lại queue chính. |
| `summaries.retry.9s` | Chờ 9 giây rồi quay lại queue chính. |
| `summaries.dlq` | Giữ message đã dừng để kiểm tra; không tự xử lý tiếp. |

RabbitMQ tự chuyển message hết thời gian chờ từ retry về `summaries`. Không có queue chờ lâu riêng cho YouTube hoặc AI. Tối đa **4 lượt xử lý = lượt đầu + 3 lần retry**, với các khoảng chờ **1 → 3 → 9 giây**. Thành công thì dừng sớm.

### Ví dụ vòng đời của job J001

J001 chỉ là mã minh họa, không phải bản ghi cần tìm trong database:

1. API đã gửi message cho J001; worker nhận và bắt đầu lượt xử lý 1.
2. Dịch vụ AI trả 503. Worker ghi quyết định thử lại, gửi sang queue chờ 1 giây và chỉ ACK message gốc khi RabbitMQ xác nhận đã nhận bản retry.
3. Hết thời gian chờ, message quay về queue chính. Worker xử lý lượt 2; nếu thành công thì lưu summary, đánh dấu DONE rồi ACK.

Nếu lỗi tiếp tục, J001 còn hai khoảng chờ 3 và 9 giây. Vẫn thất bại sau lượt 4 thì message vào DLQ với lý do RETRIES_EXHAUSTED; lỗi gốc vẫn là lỗi tạm thời.

![Lịch retry: 4 lượt xử lý và 3 khoảng chờ, không phải cam kết hoàn thành trong 13 giây](docs/report-assets/retry.svg)

Các mốc **0/1/4/13 giây chỉ minh họa phần chờ, chưa tính thời gian xử lý**. `Retry-After` là thời gian chờ provider đề nghị; bản lab lưu để chẩn đoán nhưng vẫn dùng lịch chung, không tự đổi khoảng chờ.

### Quyết định theo loại lỗi

| Tình huống | Hành vi của QUEUE |
| --- | --- |
| AI trả 429 vì giới hạn truy cập | Lỗi tạm thời → retry; hết lượt → DLQ với lý do RETRIES_EXHAUSTED. |
| AI trả 503 vì quá tải | Retry theo cùng chính sách trên. |
| Database hủy transaction vì deadlock | Hủy phần thay đổi chưa hoàn tất, chờ rồi thử lại. |
| Thiếu transcript; đầu vào V9 được xác nhận không audio | Lỗi vĩnh viễn → DLQ ngay, không retry. V9 là fixture riêng. |
| Message thiếu job_id | DLQ ngay, ghi lý do trong nhật ký message; không tạo job giả. |
| Message của job đã DONE | DUPLICATE + ACK; không retry, không DLQ, không thêm summary hoặc lời gọi AI. |

YouTube 429 và lỗi mạng tạm thời cũng dùng lịch chung. Sai key, thiếu quyền, sai model hoặc endpoint cần sửa cấu hình, không lặp lại vô ích.

DLQ chứa **lỗi vĩnh viễn** và **lỗi tạm thời đã hết lượt**. Hết lượt không biến 429/503 thành lỗi vĩnh viễn. Sau khi xử lý nguyên nhân, người dùng có thể gửi lại job lỗi tạm thời nếu còn ngân sách và key hợp lệ. Job ID/Message ID giữ nguyên, lịch sử nối thêm theo chu kỳ mới; lỗi vĩnh viễn không có nút gửi lại.

## 4. Sử dụng và đọc dashboard

Khởi động theo README, mở http://127.0.0.1:3000/. Không cần mở RabbitMQ Management hay database để thực hiện demo.

![Giao diện ứng dụng: header dùng chung, đầu vào bên trái và vùng kết quả bên phải](docs/report-assets/dashboard.png)

Header có hai tab và **Xử lý & API**. Trong tab Demo, **Theo dõi message** ở trên cùng, **Dịch vụ thật** dưới form và **Lịch sử lần chạy** cuối trang. Các phần chi tiết đóng/mở được.

### Tóm tắt một link của bạn

1. Mở **Tóm tắt video**, dán link, chọn ngôn ngữ và độ dài.
2. Trong **Xử lý & API**, chọn SYNC hoặc QUEUE. Dùng cấu hình mặc định hoặc nhập key riêng cùng base URL, model và kiểu API tương ứng.
3. Bấm **Tóm tắt video**. Kết quả/lỗi nằm cạnh link; lần chạy tự lưu kể cả thất bại, không cần bấm lưu.
4. Xem lại ở **Demo & messages → Lịch sử lần chạy**, chọn đúng ngày giờ và video.

Case mẫu tự chọn chế độ và đầu vào. Muốn tự đổi cách xử lý, chọn **Link của bạn**. Key riêng được xóa khỏi ô nhập sau khi gửi và không lưu trong browser storage. Bản mã hóa trên server dùng tối đa 24 giờ, được xóa khi công việc hoàn thành.

### Bốn số đếm có nghĩa gì?

**Bốn số đếm phản ánh toàn RabbitMQ tại thời điểm đọc, không phải số riêng của job hoặc lần chạy đang mở.**

| Nhãn trên UI | Ý nghĩa |
| --- | --- |
| Chờ bộ xử lý | Message sẵn sàng trong `summaries`. |
| Bộ xử lý đang giữ | Message đã giao nhưng chưa nhận ACK; đây là trạng thái, không phải queue thứ sáu. |
| Chờ thử lại | Tổng message trong ba queue retry. |
| Đã dừng vì lỗi | Message hiện trong DLQ. |

Ví dụ, **Chờ thử lại = 3** nhưng lần chạy đang xem chỉ có một job lỗi: không thể kết luận cả ba message thuộc lần chạy này. Muốn biết đúng job, mở lịch sử theo Job ID/Message ID.

Bảng dưới số đếm là bước gần nhất được ghi trong database, kèm thời điểm cập nhật; không khẳng định message vẫn nằm trong queue. UI chỉ đọc số liệu và nhật ký, không lấy rồi trả message vào RabbitMQ. Khi RabbitMQ dừng, dấu **“—” là chưa đọc được, không phải 0**.

### Xem dữ liệu từng lần chạy

Mở **Dữ liệu và lịch sử xử lý** bên dưới kết quả:

| Phần hiển thị | Câu hỏi được trả lời | Dữ liệu chính |
| --- | --- | --- |
| Công việc và kết quả | Đúng job/message chưa? Có summary hay dừng vì lý do gì? | jobs, summaries |
| Lịch sử xử lý | Worker nào, lúc nào, lỗi gì, tiếp theo retry hay DLQ? | processing_attempts, process_events |
| Lời gọi AI thật | Thực sự gọi provider bao nhiêu lần, nhận HTTP gì? | llm_invocations |
| Trước và sau khi xử lý lại | Gửi lại từ DLQ có giữ cùng công việc và thêm kết quả/lượt nào? | replay_events |
| Message không hợp lệ | Vì sao message không xác định được công việc vào DLQ? | broker_events |

**Lượt xử lý** là một lần thử thực hiện job, có thể dừng trước khi gọi AI. **Lời gọi AI** chỉ tăng khi thực sự gửi yêu cầu tới provider. F2 có 3 lượt nhưng chỉ 1 lời gọi AI nếu lượt cuối thành công ngay: hai lượt đầu chèn lỗi trước provider.

Dữ liệu trước/sau gửi lại từ DLQ là các mốc database được lưu tự động, không phải thao tác lấy message khỏi queue. Bảng **Các yêu cầu trong lần chạy** giúp đối chiếu từng job khi chạy nhiều yêu cầu.

### Bản nào là mới nhất?

UI mặc định chọn bản có **số phiên bản cao nhất đã hoàn thành** trong lần chạy, không chọn bản vừa hoàn thành muộn nhất. Mỗi bản có thời điểm tạo, hoàn thành và tổng thời gian. Chọn bản cũ rồi bấm **Xem bản mới nhất** để quay lại.

Với link người dùng, nút này có thể mở lần chạy khác của cùng video nếu đã có bản mới hơn. Case mẫu có nhóm dữ liệu riêng để không làm sai kết quả của nhau. Bản mới đang chạy chưa có summary để thay bản đã hoàn thành.

## 5. Các case chạy từ UI

**Chạy và quan sát:** gửi mẫu, hệ thống tự xử lý các lượt sau đó. **Tự thao tác:** phải bấm nút tiếp theo. **Dừng thật:** container thực sự dừng; điểm giữ chỉ giúp chọn đúng thời điểm.

Trước mỗi demo, khôi phục hạ tầng của ca trước và ghi nhận số message hiện có. Chỉ chạy một ca điều khiển dịch vụ tại một thời điểm. Xem đúng lần chạy/Message ID; dữ liệu cũ không tự xóa khi đổi case hoặc refresh.

### Chọn case theo điều muốn chứng minh

| Nhóm | Muốn chứng minh | Case và cách thực hiện |
| --- | --- | --- |
| Thông thường | SYNC chờ kết quả; QUEUE nhận trước, chạy nền. | B0, H0 — chạy và quan sát mục 5.1. |
| Thông thường | Hai worker xử lý 20 jobs. | H1 — bật cả hai worker, xem từng job. |
| Thông thường | Hoàn thành khác thứ tự vẫn giữ bản mới nhất. | F7 — bật cả hai worker, xem số bản/ngày giờ. |
| Lỗi có kiểm soát | Retry, hết lượt và gửi lại từ DLQ. | F2, F4 — F4 cần tự gỡ lỗi rồi gửi lại; mục 5.2. |
| Đầu vào lỗi | Phân biệt thiếu transcript thật và fixture không audio. | F3, V9 — xem đúng nguyên nhân, không tự dừng dịch vụ. |
| Lỗi có kiểm soát | Deadlock, message thiếu job_id hoặc trùng. | Deadlock/thiếu job_id: chạy; Duplicate: tự bấm gửi lại message đã xong. |
| Dừng thật | Worker dừng ở ba mốc xử lý. | F1, F5, F8 — tự dừng/bật worker; mục 5.3. |
| Dừng thật | Giữ message qua restart; job chưa được gửi. | F6-A, F6-B — tự dừng/bật RabbitMQ hoặc API; mục 5.4. |

F6-A/F6-B là hai nhánh hướng dẫn của **cùng mẫu F6 trên UI**, không phải hai case mới. F3 phụ thuộc phản hồi hiện tại của YouTube; Duplicate cần thao tác bổ sung sau khi có kết quả.

### 5.1. Chạy rồi quan sát kết quả

Chọn mẫu ở tab Demo rồi bấm **Chạy mẫu…**. Mở **Dữ liệu và lịch sử xử lý** để đối chiếu bảng sau; các mẫu này không tự dừng dịch vụ.

| Mẫu | Đầu vào và điều kiện | Kết quả cần quan sát |
| --- | --- | --- |
| B0 | Một video có phụ đề, SYNC. | Có kết quả trong request; không message RabbitMQ. |
| H0 | Một video có phụ đề, QUEUE. | Tiếp nhận trước; sau đó DONE, có summary và ACK nếu thành công. |
| H1 | Video có phụ đề, 20 jobs; bật hai worker, ngân sách tối thiểu 20 lời gọi AI. | Bảng Các yêu cầu trong lần chạy có 20 jobs DONE khi thành công. |
| F2 | Chèn 429 → 429 → cho phép gọi AI thật. | Chờ 1 rồi 3 giây; lượt cuối thành công thì có summary, không DLQ. |
| F3 | Video không có transcript tại lần kiểm tra gần nhất. | Nếu xác nhận thiếu phụ đề: NO_TRANSCRIPT, 1 lượt, 0 lời gọi AI, DLQ ngay. Nếu lỗi truy cập: hiện đúng lỗi đó. |
| F7 | Hai bản cùng video, bật hai worker; bản 1 chờ bản 2. | Bản 2 xong trước; bản 1 xong muộn không thay bản mặc định. Có thể chọn lại từng bản theo ngày giờ. |
| V9 | Fixture khai báo không audio. | NO_AUDIO, không retry/gọi AI; không kết luận video YouTube mẫu thiếu âm thanh. |
| Deadlock | Tạo deadlock PostgreSQL thật trên hai dòng demo. | Lượt đầu DB_DEADLOCK, vào retry; lượt sau có thể hoàn thành bằng AI thật. |
| Message thiếu job_id | Gửi message cố ý thiếu định danh. | DLQ ngay, có nhật ký lý do; không gọi AI/tạo summary. |
| Message của job đã hoàn thành | Tạo summary thật, tự bấm **Gửi lại message đã xong**. | Thêm DUPLICATE; giữ một summary và nguyên số lời gọi AI. |

B0/H0/H1/F2/F7 dùng video có phụ đề `JnfBXjWm7hc`; F3 dùng `aqz-KE-bpKQ`. Link được điền sẵn. Fixture là dữ liệu kiểm thử tạo sẵn, có nhãn rõ ràng.

F2/F4 chèn lỗi trước provider, không dùng Mock-LLM hay summary giả. Trạng thái 200 trong kịch bản chỉ cho phép gọi provider thật, không bảo đảm provider sẽ thành công. Lỗi thật hoặc transcript dài có thể làm tăng số lời gọi AI so với ví dụ video ngắn.

### 5.2. F4 — hết lượt, sửa nguyên nhân rồi gửi lại

**Trước khi gửi lại từ DLQ**

1. Chọn **F4 · Hết lượt thử và xử lý lại**, chạy mẫu. Bốn lượt bị chèn lỗi 503; sau ba khoảng chờ 1/3/9 giây, message vào DLQ.
2. Mở **Lịch sử xử lý** và **Lời gọi AI thật**: thấy 4 lượt lỗi, lượt cuối chuyển hàng đợi lỗi, 0 lời gọi AI.

**Hành động gỡ lỗi**

3. Bấm **Gỡ lỗi 503 của mẫu**. Message vẫn ở DLQ: gỡ lỗi không tự gửi lại.
4. Bấm **Thử xử lý lại message** để bắt đầu chu kỳ xử lý mới.

**Sau khi gửi lại từ DLQ**

5. Mở **Trước và sau khi xử lý lại**. Nếu provider thành công ngay: cùng Job ID/Message ID, từ chưa có sang đã có summary, tổng lượt từ 4 lên 5 và lời gọi AI từ 0 lên 1.

**Giới hạn:** các con số sau gửi lại giả định video ngắn và provider thành công ngay. Nút xử lý lại chỉ xuất hiện khi job lỗi tạm thời đủ điều kiện, đã gỡ lỗi mẫu và còn ngân sách/key hợp lệ.

![F4: vùng dữ liệu của lần kiểm chứng trước ngày 16/11/2026, không phải lịch sử hiện tại trong database local](docs/report-assets/replay.png)

Dữ liệu kiểm thử trong ảnh đã được dọn sau khi lưu bằng chứng. Khi mở app, bạn xem lịch sử mới của mình; lần chạy trong ảnh không tự xuất hiện lại.

### 5.3. F1, F5, F8 — tự dừng worker ở ba thời điểm

| Bước | Thao tác trên UI | Quan sát trước khi sang bước sau |
| --- | --- | --- |
| 1 | **Khôi phục tất cả**, chọn F1/F5/F8; **Dừng Worker 2**. | Worker 1 hoạt động, Worker 2 đã dừng. |
| 2 | Chạy mẫu, mở dữ liệu của lần chạy. | Có thông báo giữ tại Worker 1, đúng mốc trong bảng dưới. |
| 3 | **Dừng Worker 1**. Không bấm **Tiếp tục xử lý**. | Hai worker đã dừng; message chưa ACK có thể trở lại trạng thái chờ. |
| 4 | **Khởi động Worker 2**, đợi nhận lại. | Lịch sử có lần nhận lại; có thể phải chờ quyền xử lý cũ hết hạn. |
| 5 | Đối chiếu summary/lượt xử lý/lời gọi AI; **Khôi phục tất cả**. | Kết quả khớp mốc dừng, hạ tầng hoạt động trở lại. |

**Dừng Worker** là kill container thật. **Tiếp tục xử lý** chỉ bỏ điểm giữ để worker đang chạy đi tiếp; hai thao tác không chứng minh cùng một tình huống.

| Mốc dừng | Trước dừng | Sau khi giao lại | Lời gọi AI có tăng? |
| --- | --- | --- | --- |
| F1 — trước gọi AI | Chưa summary, 0 lời gọi AI. | Xử lý và lưu một summary nếu thành công. | Có; video ngắn thành công ngay thường từ 0 lên 1. |
| F5 — sau lưu, trước ACK | DONE, có summary; message còn đang giữ. | DUPLICATE rồi ACK, giữ nguyên summary. | Không tăng do nhận lại job DONE. |
| F8 — sau AI trả lời, trước lưu | Đã gọi AI, chưa summary. | Có thể gọi lại AI; cuối cùng một summary được lưu. | Có thể tăng; lần mẫu đã kiểm chứng là 1 lên 2. |

**Giới hạn:** F8 không cam kết luôn đúng 2 lời gọi AI. Kết quả phụ thuộc độ dài transcript, lỗi provider và khả năng hoàn thành của lượt nhận lại. Service đã dừng không tự bật khi refresh; cần chủ động khởi động hoặc khôi phục.

### 5.4. F6 — (A) message tồn tại sau khi RabbitMQ restart; (B) job đã lưu nhưng chưa được publish

**F6-A: kiểm tra message qua restart**

| Bước | Thao tác | Quan sát |
| --- | --- | --- |
| 1 | Khôi phục hạ tầng, chọn F6, **Không giữ**, số yêu cầu **5**. Dừng hai worker rồi gửi. | Đúng 5 jobs được tạo; chưa summary/chưa gọi AI. |
| 2 | Mở **Theo dõi message**, ghi nhận số đang chờ. | Nếu broker ban đầu trống: 5 message chờ. |
| 3 | **Dừng RabbitMQ**, sau đó **Khởi động RabbitMQ** và đợi sẵn sàng. | Khi dừng: chưa đọc được số đếm. Sau bật: số message vẫn bằng trước dừng. |
| 4 | Bật hai worker; xem từng job của lần chạy. | Nếu provider thành công: đủ 5 jobs DONE và 5 summaries. |

**Kết quả cần chứng minh:** message đã được RabbitMQ nhận vẫn còn sau lần dừng/bật broker. **Giới hạn:** không suy ra AI sẽ luôn thành công; số đếm broker còn có thể gồm dữ liệu ca khác.

**F6-B: kiểm tra khoảng trống trước khi gửi message đầu tiên**

| Bước | Thao tác | Quan sát |
| --- | --- | --- |
| 1 | Khôi phục hạ tầng, vẫn chọn F6, số yêu cầu **1**, điểm giữ **Trước khi API gửi message**; gửi. | Job đã lưu, có thông báo giữ tại API nhưng chưa gửi. |
| 2 | **Dừng API**. | Trang, lịch sử và nút điều khiển vẫn dùng được. |
| 3 | **Khởi động API**, mở lại đúng lần chạy. | Job cũ chưa xác nhận gửi, chưa summary và không tự gọi AI. |
| 4 | Giữ lần chạy làm bằng chứng; **Khôi phục tất cả** để kết thúc demo. | Service được khôi phục nhưng job đó không tự được gửi. Có thể tạo yêu cầu mới. |

**Kết quả cần chứng minh:** job trong database không đồng nghĩa đã có message trong RabbitMQ. Job bị kẹt ở khoảng trống này thường gọi là *orphan*. **Giới hạn:** bản hiện tại không tự gửi tiếp orphan; khởi động lại API không phải cơ chế phục hồi mọi công việc.

## 6. Các API chính

Phần này dành cho người muốn đối chiếu UI với endpoint. Tất cả dùng gốc **http://127.0.0.1:3000**. Bộ phục vụ giao diện trả trực tiếp API đọc lịch sử/điều khiển, chuyển request nghiệp vụ còn lại tới API xử lý.

### Tạo và đọc lần chạy

| Endpoint | Mục đích |
| --- | --- |
| POST `/api/workspace/runs` | Tạo lần chạy từ link/case; request_id nhận diện lần gửi. |
| GET `/api/workspace/catalog` | Danh sách case, đầu vào và hướng dẫn. |
| GET `/api/workspace/runs/:id` | Kết quả và dữ liệu chi tiết một lần chạy. |
| GET `/api/workspace/history` | Lịch sử tự lưu, gồm thất bại. |
| GET `/api/workspace/requests/:id` | Tìm lại lần chạy khi mất phản hồi hoặc refresh. |

### Theo dõi tiến độ và hạ tầng

| Endpoint | Mục đích |
| --- | --- |
| GET `/api/workspace/messages` | Bước gần nhất đã ghi nhận; không lấy delivery khỏi broker. |
| GET `/api/workspace/state` | Trạng thái dịch vụ và số message hiện tại. |

### Gửi lại từ DLQ và điều khiển demo

| Endpoint | Mục đích |
| --- | --- |
| POST `/api/workspace/runs/:id/clear-fault` | Gỡ lỗi chèn F4; không tự gửi lại. |
| POST `/api/workspace/jobs/:id/retry` | Gửi lại job lỗi tạm thời đủ điều kiện từ DLQ. |
| POST `/api/workspace/jobs/:id/redeliver` | Gửi lại message DONE trong mẫu Duplicate. |
| POST `/api/services/:service/:operation` | Dừng/bật dịch vụ; `all/restore` khôi phục hạ tầng. |
| POST `/api/services/jobs/:id/release` | Bỏ điểm giữ, không dừng dịch vụ. |

### Tạo job, đọc kết quả và cấu hình

| Nhóm | Endpoint | Mục đích |
| --- | --- | --- |
| Tạo job | POST `/youtube/summaries` | SYNC trả kết quả; QUEUE trả 202 cùng Job ID. |
| Kết quả | GET `/summaries/:job_id` | Trạng thái job và summary. |
| Kết quả | GET `/summaries/:job_id/attempts` | Các lượt xử lý. |
| Kết quả | GET `/videos/:video_id/summary` | Bản có số phiên bản cao nhất đã DONE. |
| Cấu hình | GET `/api/providers` | Provider/model và lựa chọn API, không trả key. |
| Sức khỏe | GET `/health` | Kết nối của API với các thành phần. |

Danh sách này phục vụ luồng chính, không gồm mọi endpoint hồi quy. Thao tác quản trị yêu cầu quyền local của UI hoặc lab token, không phải API quản trị công khai. Nhận 202 phải đọc tiếp trạng thái job; nhận 503 khi mất kết nối cần kiểm tra lịch sử/Job ID trước khi gửi mới.

## 7. Quyết định kỹ thuật và đánh đổi

Mục 2–3 giải thích luồng xử lý; phần này tập trung vì sao chọn thiết kế đó và chấp nhận giới hạn gì. **Các phương án thay thế chưa được triển khai.**

### 7.1. So sánh SYNC và QUEUE bằng cùng logic nghiệp vụ

**Quyết định:** giữ hai chế độ nhưng dùng chung bước lấy phụ đề và gọi AI, để so sánh cách tiếp nhận, bàn giao và phục hồi.

**Cách hoạt động:** SYNC chờ trong request; QUEUE lưu job, nhận xác nhận gửi rồi trả 202 và giao cho worker. Cùng logic nghiệp vụ giúp khác biệt kết quả không đến từ hai cách tóm tắt khác nhau.

**Phương án thay thế:** chỉ dùng SYNC nếu tác vụ ngắn, không cần xử lý nền; giảm số thành phần phải vận hành.

**Đánh đổi:** QUEUE phản hồi tiếp nhận sớm nhưng không tăng tốc AI. Đổi lại phải quản lý RabbitMQ, worker và trạng thái job; người dùng cần phân biệt tiếp nhận với hoàn thành.

### 7.2. Chỉ ACK sau khi đã lưu hoặc bàn giao message an toàn

**Quyết định:** giữ khả năng nhận lại message cho đến khi kết quả được lưu hoặc lỗi được chuyển tiếp có xác nhận.

**Cách hoạt động:** thành công thì lưu summary/DONE rồi ACK. Nếu cần retry/DLQ, worker lưu quyết định chuyển vào database, gửi tới queue tương ứng, đợi RabbitMQ xác nhận rồi mới ACK message gốc. Dừng giữa chừng thì message có thể được giao lại; worker đọc quyết định đã lưu để tiếp tục bàn giao, không tự coi job đã xong hoặc tính thêm một lượt xử lý nghiệp vụ.

Ví dụ J001: xử lý lỗi → ghi quyết định chuyển retry → worker dừng trước gửi → nhận lại message gốc → đọc quyết định và chuyển tiếp → chỉ ACK sau xác nhận. Đây là minh họa trình tự, không phải tên trạng thái database.

**Phương án thay thế:** Transactional Outbox lưu job và yêu cầu gửi message trong cùng transaction, để tiến trình riêng gửi tiếp. Phương án này giải quyết khoảng trống **API lưu job nhưng chưa publish message đầu tiên ở F6-B**, khác với bàn giao retry/DLQ khi worker đã nhận message.

**Đánh đổi:** cơ chế ACK hiện tại giảm nguy cơ mất message khi worker dừng, chưa bảo đảm database và RabbitMQ luôn cập nhật cùng nhau. Crash đúng lúc publish đã thành công nhưng chưa ghi nhận có thể gây gửi trùng. Outbox cũng cần cơ chế chống trùng và thêm tiến trình vận hành; chỉ khởi động API không tự gửi được orphan hiện tại.

### 7.3. Mỗi job chỉ có một kết quả cuối cùng trong database

**Quyết định:** bảo vệ kết quả lưu bằng quyền xử lý có thời hạn và ràng buộc một summary/job, thay vì giả định message chỉ giao một lần.

**Cách hoạt động:** worker nhận quyền và gia hạn khi làm việc. Trước khi lưu, database kiểm tra chủ xử lý, rồi ghi summary và DONE trong cùng transaction. Nhận lại job DONE thì ghi DUPLICATE và ACK, không gọi AI; F5 minh họa trình tự này.

**Phương án thay thế:** dùng idempotency key nếu provider hỗ trợ để nhận diện lời gọi gửi lại. Đây là khả năng có thể bổ sung phía AI; database vẫn cần bảo vệ việc ghi kết quả.

**Đánh đổi:** ràng buộc bảo vệ **một summary cuối cùng được lưu**, không bảo đảm **AI chỉ được gọi một lần**. F5 không tạo summary thứ hai; F8 có thể gọi AI lại vì phản hồi trước đó chưa lưu, nên có thể phát sinh thêm phí.

### 7.4. Retry tối đa 4 lượt, chờ 1–3–9 giây

**Quyết định:** dùng một lịch retry có giới hạn cho lỗi tạm thời để dễ quan sát và không lặp vô hạn.

**Cách hoạt động:** ba queue chờ thực hiện lịch ở mục 3; thư viện AI không tự retry thêm. Retry-After được lưu để chẩn đoán, không thay lịch của lab.

**Phương án thay thế:** dùng Retry-After kết hợp chờ tăng dần và độ lệch ngẫu nhiên, tránh nhiều jobs đồng thời gọi lại provider.

**Đánh đổi:** lịch ngắn thuận tiện cho demo nhưng có thể quá sớm với giới hạn truy cập thật. Job có thể hết lượt trước khi dịch vụ hồi phục; sau đó cần người kiểm tra và gửi lại từ DLQ khi đủ điều kiện.

### 7.5. Tóm tắt từ phụ đề và lưu cache 24 giờ

**Quyết định:** giới hạn đầu vào ở phụ đề và dùng lại dữ liệu đã lấy để giảm tải YouTube, thời gian và chi phí.

**Cách hoạt động:** kiểm tra cache theo video/ngôn ngữ trước khi lấy mới; giãn các lượt truy cập. Thiếu phụ đề thì dừng với NO_TRANSCRIPT, không tự đổi sang audio.

**Phương án thay thế:** tải audio và nhận dạng giọng nói thành văn bản trước khi tóm tắt.

**Đánh đổi:** không phục vụ video thiếu transcript; cache có thể chưa phản ánh phụ đề vừa sửa. Hướng audio mở rộng phạm vi nhưng cần thêm tài nguyên, thời gian và xử lý sai số nhận dạng.

### 7.6. Dùng adapter để hỗ trợ hai kiểu API AI

**Quyết định:** hỗ trợ Responses và Chat Completions, tránh gắn toàn bộ luồng job vào một provider.

**Cách hoạt động:** chốt endpoint, model, kiểu API và nguồn key khi tạo job. Adapter định dạng yêu cầu; endpoint tùy chỉnh phải thuộc host được phép và key chỉ dùng với cấu hình đã chọn.

**Phương án thay thế:** cố định một provider/model và key server để giảm cấu hình, đơn giản hóa tương thích.

**Đánh đổi:** linh hoạt hơn nhưng không có “key nào cũng dùng được”; key, endpoint, model và kiểu API phải khớp. Provider có trong danh sách cấu hình không đồng nghĩa đã được kiểm chứng gọi thật.

### 7.7. Mã hóa API key và giới hạn số lần gọi AI

**Quyết định:** giữ key riêng dưới dạng mã hóa tạm thời và giới hạn số lời gọi AI để kiểm soát mức sử dụng.

**Cách hoạt động:** key không nằm trong message/browser storage; hết hạn sau 24 giờ và xóa khi công việc hoàn thành. Mỗi lời gọi được kiểm tra, ghi nhận trong ngân sách chung trước khi gửi để hai worker không cùng vượt hạn mức.

**Phương án thay thế:** dùng kho bí mật chuyên dụng, tài khoản và hạn mức theo từng người khi phục vụ nhiều người dùng.

**Đánh đổi:** lab local chưa có đầy đủ phân quyền nhiều người dùng. Key hết hạn/mất khóa giải mã có thể cần job mới. Giới hạn số calls không phải giới hạn chính xác số tiền, vì chi phí còn theo model/token.

### 7.8. Giữ giao diện demo hoạt động khi API dừng

**Quyết định:** tách giao diện/bộ điều khiển khỏi API để quan sát và phục hồi ngay trên cùng trang trong F6.

**Cách hoạt động:** thành phần riêng đọc PostgreSQL và chỉ điều khiển API, RabbitMQ, hai worker của lab. Mã thao tác chống lặp; refresh chỉ đọc, người dùng chủ động bật lại dịch vụ.

**Phương án thay thế:** phục vụ UI cùng API và điều khiển dịch vụ bằng Docker CLI bên ngoài ứng dụng.

**Đánh đổi:** demo thuận tiện nhưng bộ điều khiển có quyền Docker và vẫn phụ thuộc database. Triển khai công khai cần thêm xác thực, phân quyền và giới hạn quyền hạ tầng; thiết kế hiện tại dành cho lab cục bộ.

### 7.9. Hiển thị phiên bản mới nhất đã hoàn thành

**Quyết định:** chọn theo số phiên bản đã DONE, tránh bản cũ xử lý chậm thay kết quả mới hơn.

**Cách hoạt động:** cấp số bản khi tạo job; UI hiển thị bản cao nhất có summary, giữ ngày giờ và cho xem lại bản cũ. F7 chứng minh bản 2 vẫn được ưu tiên khi bản 1 xong muộn.

**Phương án thay thế:** chọn kết quả có thời điểm hoàn thành mới nhất, phù hợp khi chỉ có một yêu cầu tại một thời điểm.

**Đánh đổi:** nếu bản 3 còn chạy thì vẫn hiện bản 2 đã hoàn thành. Người dùng cần xem tiến độ để biết có bản mới đang chạy; khi mở lịch sử cũ, UI giữ lựa chọn và có nút về bản mới nhất.

## 8. Cách kiểm chứng và phạm vi đã xác nhận

### 8.1. Cách chạy lại

Khi app sẵn sàng, chạy `pnpm.cmd test:all`. Bộ mặc định dùng unit, fixture có nhãn, API/browser và PostgreSQL/RabbitMQ thật; không tạo summary bằng API AI. Có thao tác dừng/bật API thật, nên chạy tuần tự với demo hạ tầng.

Để kiểm chứng UI với provider thật: `pnpm.cmd test:workspace:real --allow-paid H0 F2 F4 F7`. Thêm H1 khi cần 20 jobs. `pnpm.cmd demo:verify-ui --allow-paid` dùng browser bấm UI để kiểm chứng F1/F5/F8/F6. Các lệnh có --allow-paid có thể phát sinh phí; đây là harness của người phát triển. Người thuyết trình thao tác tay theo mục 5, không cần chạy script.

### 8.2. Bằng chứng ngày 16/11/2026

| Số liệu | Đã ghi nhận | Cách hiểu |
| --- | --- | --- |
| Lần chạy | 18 | Gồm luồng thường, lỗi và demo dừng dịch vụ. |
| Jobs | 41 | Có hai orphan của F6; không phải tất cả đều tạo summary. |
| Summaries | 37 | F3/V9 dừng vì lỗi vĩnh viễn; orphan chưa được gửi. |
| Lời gọi AI | 38 thành công | F8 có lời gọi lại trước commit; số calls không bằng số summaries. |

Bằng chứng và ảnh ở `docs/evidence/two-modes/`. Bộ mặc định có 54 unit, 7 Python và các kiểm tra database/RabbitMQ/API/UI đạt; các chỉnh sửa cuối được kiểm tra bổ sung theo phần bị ảnh hưởng.

> Ghi chú kiểm thử: lượt đầu có lỗi chờ DOM lịch sử trong harness H0. Artifact gốc được giữ tại initial-real-check.json; sau đó sửa harness và kiểm tra lại UI. Đây là lỗi kiểm tra giao diện, không được giấu bằng cách chỉ công bố số liệu thành công.

### 8.3. Giới hạn xác nhận

- Fixture không phải phản hồi của AI thật. F2/F4 chèn lỗi trước provider; V9 là dữ liệu xác nhận không audio, còn F3 phụ thuộc YouTube hiện tại.
- Mỗi harness có điều kiện riêng: worker phải sẵn sàng, ngân sách đủ và demo hạ tầng chạy tuần tự. Không suy ra mọi lần chạy đều có cùng số lời gọi AI.
- Lịch sử kiểm thử và message cũ đã được dọn sau khi lưu bằng chứng, giữ nguyên cấu hình bí mật. Ảnh báo cáo không đại diện cho dữ liệu đang có trong database local.
- River Responses đã được gọi thật. Provider/adapter khác không được xem là đã kiểm chứng có phí chỉ vì có trong danh sách cấu hình.
- Các số liệu mô tả lần kiểm chứng đã thực hiện, không cam kết YouTube hoặc provider luôn sẵn sàng. Outbox, chống lặp phía provider và nhận dạng audio vẫn là phương án tương lai.
