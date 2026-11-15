# Chạy và theo dõi kiểm thử trên dashboard

Khởi động bằng `pnpm.cmd docker:up`, mở <http://localhost:3000/dashboard>.

1. Cấu hình `OPENAI_API_KEY` trong `.env`, khởi động stack. Dashboard hiển thị provider/model; nhập URL YouTube có phụ đề và giới hạn lời gọi thật. Key riêng vẫn dùng ở trang tóm tắt; dashboard dùng key mặc định của server.
2. Khi API, database, broker và hai worker đã sẵn sàng, bấm **Chạy toàn bộ 8 bài** hoặc chạy riêng. Bộ mặc định cần tối thiểu 26 lời gọi thành công với video ngắn; H1 có 20 jobs. Mỗi lời gọi có thể phát sinh phí.
3. Theo dõi bài đang chạy và số bài đã xong. **Đạt** chỉ xuất hiện khi assertions của runner thực sự đạt. Một bài kiểm tra lỗi vĩnh viễn có thể đạt dù job đi vào DLQ.
4. Bấm **Xem bằng chứng** để xem điều kiện, từng lần xử lý và file JSON. Muốn chạy riêng, mở **Chọn một bài để chạy riêng**; biến thể F2 nằm trong **Biến thể bổ sung**.
5. Xem **Hệ thống đang xử lý gì?**: số message trong queue, đang giữ ở worker, chờ retry và DLQ lấy từ RabbitMQ Management. Bấm một công việc để xem ID và timestamp từ audit database. Audit không khẳng định message còn tồn tại vật lý trong broker.
6. Sau khi xem kết quả, bấm **Dọn dữ liệu cũ** để chuẩn bị lượt mới. Các job và bằng chứng vẫn xem lại được trong lịch sử.

Refresh chỉ gọi GET, khôi phục execution đã lưu trong PostgreSQL và URL, không gửi lại lệnh chạy/dọn/snapshot. Chỉ một lượt tự động hoặc dọn dữ liệu được chạy cùng lúc. Yêu cầu YouTube ngoài lượt kiểm thử bị chặn trong lúc này. Nếu API restart giữa lượt chạy, lượt đó thành **Bị gián đoạn**, không tự chạy lại. Case thất bại dừng các bài tiếp theo; jobs đã gửi vẫn được theo dõi, không tự gửi lại.

Không còn dịch vụ Mock-LLM. Nhánh thành công lấy phụ đề YouTube thật (có cache 24 giờ theo danh tính video của case) và gọi adapter thật. F2/F4 chèn 429/503 trước provider để tái hiện retry; F3/NO_TRANSCRIPT chèn lỗi đầu vào. Mỗi lỗi có event `LAB_FAULT_INJECTED`, `provider_called=false`. `llm_invocations` chỉ ghi các lần gọi provider, không trộn lỗi được chèn vào số lời gọi thật. F7 chờ bản mới hoàn tất trước khi cho bản cũ gọi provider để chứng minh thứ tự một cách ổn định.

Ngân sách chung được khóa bằng PostgreSQL trước mỗi reservation, gồm cả lỗi provider, retries và replay. Vượt giới hạn báo `LAB_CALL_BUDGET_LIMIT` và dừng; không tăng ngân sách tự động. Video dài có thể cần nhiều lần gọi/chunk; con số hiển thị là mức tối thiểu cho video ngắn.

Danh sách case, tên, mô tả và hướng dẫn nằm chung tại `packages/shared/src/cases.ts`, UI đọc qua API. Trạng thái thực tế lấy từ jobs/events, RabbitMQ và evidence; không gán sẵn kết quả thành công trên giao diện.

## Các case demo

F1/F5/F6/F8 cần SIGKILL hoặc restart Docker thật. Mỗi card có **Cách trình diễn** và lệnh terminal tương ứng. Chạy từng case, không chạy đồng thời với UI tự động hoặc real job. Ví dụ:

```powershell
pnpm.cmd exec tsx tests/demos.ts F1 --allow-paid
```

Theo dõi kết nối trên dashboard; mở **Lịch sử kiểm thử và bằng chứng** để xem result sau demo. UI không có endpoint chạy shell hoặc Docker tùy ý.

## Dọn dữ liệu

Thao tác từ chối nếu còn job đang xử lý, lease đang hiệu lực, message ready ngoài DLQ, hoặc unacked. Nó dùng khóa chung với replay/snapshot, kiểm tra từng message DLQ có job terminal tương ứng, ghi archive metadata vào `test-results/archives/<id>.json` trước khi ACK. Không dùng purge toàn vhost. Nếu gặp message không xác định thì trả lỗi và requeue, không xóa tùy tiện.

Jobs đã terminal và lab orphan chưa publish được đánh dấu `archived_at`, không đổi trạng thái nghiệp vụ hoặc xóa hàng DB. Vì vậy orphan F6 vẫn là QUEUED và vẫn tra cứu được; bản tóm tắt thật vẫn dùng bình thường. Phần theo dõi mới mặc định bỏ jobs đã archive; API audit nhận `include_archived=1` nếu cần xem lại. Evidence cũ và lịch sử execution được giữ nguyên, kết quả mock cũ mang nhãn lịch sử và không được coi là kiểm chứng API thật.

Các thao tác chỉ bật khi `LAB_TEST_ENABLED=true`, có token nội bộ và truy cập qua localhost/127.0.0.1 cùng origin, header `X-Lab-Action: 1`. Browser không cần nhập hoặc nhận token của runner. Chỉ case allowlist được thực thi; input người dùng không được đưa vào shell.

Kiểm chứng toàn luồng có phí: `pnpm.cmd test:dashboard --allow-paid`. Lệnh này chạy đủ bộ tự động và biến thể qua UI, kiểm tra refresh/chặn thao tác trùng rồi dọn message sau test. Smoke nhỏ: `pnpm.cmd exec tsx scripts/real-lab-smoke.ts --allow-paid` chạy H0/F2/F4, giới hạn 1 lời gọi thật mỗi lượt. Thêm `--negative-only` để chỉ chạy F3/NO_TRANSCRIPT và xác minh không gọi provider. `pnpm.cmd test:all` kiểm tra offline, không generation.
