# Messages, timestamps và menu version

Dashboard dùng chung dữ liệu của các phiên. Run ID, Message ID, Job ID và timestamp giúp phân biệt dữ liệu cũ/mới; không tạo queue/vhost riêng. Các bảng dưới đây nằm trong **Chi tiết kỹ thuật: message, timestamp, queue & DLQ**, mặc định thu gọn. Nút **Dọn dữ liệu cũ** là thao tác riêng, có archive và giữ lịch sử; xem [dashboard](dashboard.md).

## Menu trên header

- Trang `/`: nút **Chế độ V0–V3** mở menu. Lựa chọn lưu trong localStorage và chỉ áp dụng job mới; job đã tạo giữ mode trong DB.
- Trang `/dashboard`: nút **Version** lọc danh sách case và bảng message kỹ thuật. Không đổi mode xử lý của job hoặc kết quả lượt đang chạy. Nút chạy toàn bộ luôn chạy đủ danh sách mặc định.
- Menu hỗ trợ bàn phím, Escape/click ngoài để đóng và hiển thị gọn trên điện thoại.

## Bảng hoạt động live

`GET /api/evidence/messages` đọc PostgreSQL `jobs`, `processing_attempts`, `process_events`, `replay_events`. Response luôn có `source=database_audit`, `broker_verified=false`. Đây là lịch sử ghi nhận của ứng dụng, không phải phép liệt kê message đang tồn tại vật lý trong RabbitMQ.

Mỗi dòng có Message/Job/Run/Video ID, mode, summary version, provider mode, stage/status, attempts, replay generation, mã lỗi và timestamps: tạo job, xác nhận publish, delivery gần nhất, DLQ confirm, ACK worker, replay. Timestamp ISO được giữ trong thuộc tính `datetime`/tooltip; giao diện hiển thị GMT+7. ACK worker là ACK delivery mà worker nhận, không có nghĩa delivery khác trong DLQ đã bị xóa.

Filter `state=active|queued|dlq|done|all`, `mode`, `search` (Message/Job/Run/Video ID), `since`, `until` áp dụng **thời gian hoạt động gần nhất**. Phân trang mặc định 50, tối đa 100 dòng. Bộ lọc message được giữ qua URL khi refresh. Live refresh chỉ gọi GET, không đọc/ACK/purge message broker. Broker counters ở đầu trang vẫn là tổng toàn vhost, không thu hẹp theo filter.

Mặc định không hiển thị jobs đã archive. API nhận thêm `include_archived=1` để tra cứu cả lịch sử cũ; GET job, attempts, transcript và summary vẫn giữ nguyên.

## Snapshot message thật

Mở **Snapshot message thật từ broker**, chọn `summaries.dlq` hoặc `summaries`, nhập `LAB_TEST_TOKEN` từ `.env`, rồi bấm **Chụp snapshot**. Token chỉ gửi qua header, không lưu trong browser storage hoặc URL. Snapshot không tự lặp khi refresh.

`POST /api/evidence/queues/:queue/messages` chỉ bật ở lab, giới hạn 1–100 delivery **ready**, khóa chung với DLQ replay. Snapshot bị từ chối khi queue có consumer; muốn xem main queue hãy dừng workers trước. Nó không lấy được delivery unacked đang ở worker. Retry queues chỉ xem số liệu/audit, không dùng thao tác lấy message vì TTL.

Đọc bằng AMQP `basic.get(noAck:false)`, giữ deliveries unacked trong channel riêng rồi đóng channel để trả tất cả lại queue. Không gửi ACK xóa message. Đây vẫn là thao tác làm thay đổi broker state: cờ redelivery hoặc thứ tự có thể thay đổi; vì vậy chỉ chạy khi người dùng bấm và UI ghi rõ ảnh hưởng. Mỗi row chỉ trả metadata allowlist, timestamp từ payload `created_at`, không trả raw payload, transcript hay key. Không gọi đó là broker enqueue timestamp vì publisher là nguồn cung cấp timestamp.

Tham khảo [RabbitMQ HTTP API](https://www.rabbitmq.com/docs/http-api-reference#post-apiqueuesvhostnameget): thao tác lấy message không phải read-only dù message được requeue. Giới hạn này cũng áp dụng cho ý tưởng đọc rồi trả message bằng AMQP.

## Kiểm chứng

`pnpm.cmd test:messages` kiểm tra các phiên cũ/mới trong cùng DB, lọc ID/thời gian/mode, phân trang, auth/allowlist/giới hạn snapshot, consumer guard và số message DLQ giữ nguyên sau khi đọc rồi trả lại. Chỉ tạo hàng audit và delivery metadata để kiểm tra, không publish job cho worker và không gọi LLM.

`pnpm.cmd test:ui` kiểm tra menu header, lọc message, reload bộ lọc, snapshot thủ công, refresh không replay thao tác broker và desktop/mobile.
