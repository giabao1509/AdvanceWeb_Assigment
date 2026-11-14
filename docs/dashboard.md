# Chạy và theo dõi kiểm thử trên dashboard

Khởi động bằng `pnpm.cmd docker:up`, mở <http://localhost:3000/dashboard>.

1. Xem dòng kết nối hệ thống. Khi API, database, broker và hai worker đã sẵn sàng, bấm **Chạy toàn bộ 8 bài**.
2. Theo dõi bài đang chạy và số bài đã xong. **Đạt** chỉ xuất hiện khi assertions của runner thực sự đạt. Một bài kiểm tra lỗi vĩnh viễn có thể đạt dù job đi vào DLQ.
3. Bấm **Xem bằng chứng** để xem điều kiện, từng lần xử lý và file JSON. Muốn chạy riêng, mở **Chọn một bài để chạy riêng**; biến thể F2 nằm trong **Biến thể bổ sung**.
4. Xem **Hệ thống đang xử lý gì?**: số message trong queue, đang giữ ở worker, chờ retry và DLQ lấy từ RabbitMQ Management. Bấm một công việc để xem ID và timestamp từ audit database. Audit không khẳng định message còn tồn tại vật lý trong broker.
5. Sau khi xem kết quả, bấm **Dọn dữ liệu cũ** để chuẩn bị lượt mới. Các job và bằng chứng vẫn xem lại được trong lịch sử.

Refresh chỉ gọi GET, khôi phục execution đã lưu trong PostgreSQL và URL, không gửi lại lệnh chạy/dọn/snapshot. Chỉ một lượt tự động hoặc dọn dữ liệu được chạy cùng lúc. Job YouTube thật bị chặn trong lúc này; không sử dụng key thật khi kiểm thử. Nếu API restart giữa lượt chạy, lượt đó thành **Bị gián đoạn**, không tự chạy lại.

Danh sách case, tên, mô tả và hướng dẫn nằm chung tại `packages/shared/src/cases.ts`, UI đọc qua API. Trạng thái thực tế lấy từ jobs/events, RabbitMQ và evidence; không gán sẵn kết quả thành công trên giao diện.

## Các case demo

F1/F5/F6/F8 cần SIGKILL hoặc restart Docker thật. Mỗi card có **Cách trình diễn** và lệnh terminal tương ứng. Chạy từng case, không chạy đồng thời với UI tự động hoặc real job. Ví dụ:

```powershell
pnpm.cmd exec tsx tests/demos.ts F1
```

Theo dõi kết nối trên dashboard; mở **Lịch sử kiểm thử và bằng chứng** để xem result sau demo. UI không có endpoint chạy shell hoặc Docker tùy ý.

## Dọn dữ liệu

Thao tác từ chối nếu còn job đang xử lý, lease đang hiệu lực, message ready ngoài DLQ, hoặc unacked. Nó dùng khóa chung với replay/snapshot, kiểm tra từng message DLQ có job terminal tương ứng, ghi archive metadata vào `test-results/archives/<id>.json` trước khi ACK. Không dùng purge toàn vhost. Nếu gặp message không xác định thì trả lỗi và requeue, không xóa tùy tiện.

Jobs đã terminal và mock orphan chưa publish được đánh dấu `archived_at`, không đổi trạng thái nghiệp vụ hoặc xóa hàng DB. Vì vậy orphan F6 vẫn là QUEUED và vẫn tra cứu được; bản tóm tắt thật vẫn dùng bình thường. Phần theo dõi mới mặc định bỏ jobs đã archive; API audit nhận `include_archived=1` nếu cần xem lại. Evidence cũ và lịch sử execution được giữ nguyên.

Các thao tác chỉ bật khi `LAB_TEST_ENABLED=true`, có token nội bộ và truy cập qua localhost/127.0.0.1 cùng origin, header `X-Lab-Action: 1`. Browser không cần nhập hoặc nhận token của runner. Chỉ case allowlist được thực thi; input người dùng không được đưa vào shell.

Kiểm chứng toàn luồng: `pnpm.cmd test:dashboard`. Lệnh này dùng Chromium, chạy đủ bộ tự động và biến thể qua UI, kiểm tra refresh/chặn thao tác trùng rồi dọn message sau test. Không gọi LLM có phí.
