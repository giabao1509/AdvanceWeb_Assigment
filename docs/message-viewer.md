# Cách đọc messages

Mỗi dòng ở giữa dashboard là một yêu cầu được theo dõi. Các lần giao lại của cùng message vẫn gắn với một công việc, không tạo dòng mới cho mỗi lần thử. V0 xử lý trực tiếp nên không có Message ID.

| Trạng thái | Ý nghĩa |
| --- | --- |
| Chờ xử lý | Yêu cầu đã gửi, đang đợi bộ xử lý nhận việc. |
| Đang xử lý | Bộ xử lý đã nhận việc và quyền xử lý còn hiệu lực. |
| Chờ thử lại | Lần trước gặp lỗi tạm thời; hệ thống đã lên lịch thử tiếp. |
| Cần xử lý lỗi | Công việc đã dừng với lỗi; bấm vào để đọc nguyên nhân. |
| Hoàn thành | Bản tóm tắt đã được lưu. |
| Chưa xác nhận gửi | Có công việc trong dữ liệu nhưng chưa xác nhận đưa vào hàng đợi. |

**Cập nhật** là thời điểm hoạt động gần nhất, không phải thời gian message vào RabbitMQ. Bảng hiển thị giờ Việt Nam; tooltip có cả ngày. Bấm một dòng để đọc lịch sử, các lần gọi AI thật, lỗi kiểm thử, bản tóm tắt và mã đối chiếu. **Đã xác nhận với bộ phân phối** là xác nhận một lượt giao, không khẳng định công việc đã thành công hoặc mọi bản sao trong DLQ đã bị xóa.

Bộ lọc ở giữa áp dụng cho phạm vi ca/lần chạy/phiên bản đang chọn; các số trên tab trạng thái dùng cùng phạm vi tìm kiếm. Bật **Lịch sử** để thấy dữ liệu đã lưu. **Lọc phiên bản** trên header không thay đổi cách xử lý công việc đã tạo. Khi bấm chạy ca mới, bộ lọc phiên bản được bỏ để không che message của ca đó.

Không tạo queue/vhost riêng cho từng lần chạy. Các message có Message ID, công việc và lần chạy để tra cứu, còn danh sách vẫn dùng chung. Bấm **Lưu lần chạy này** để chuẩn bị lượt mới mà vẫn giữ bằng chứng. Xem [hướng dẫn dashboard](dashboard.md).

## Dữ liệu và API

Dashboard đọc `GET /api/monitor/catalog`, `/runs`, `/runs/:id`, `/messages` và `/messages/:id`. Đây là trạng thái ứng dụng ghi nhận từ PostgreSQL cùng kết quả runner, không phải danh sách delivery vật lý hiện có trong RabbitMQ. Polling chỉ đọc dữ liệu, không ACK hoặc lấy message khỏi broker. Số liệu broker trong menu hệ thống là tổng, không thu hẹp theo bộ lọc.

API audit cũ `GET /api/evidence/messages` vẫn hỗ trợ ID, thời gian, mode, phân trang, `include_archived=1`; bổ sung tìm tên video, `case_id`, `run_id` và `view` theo trạng thái tự nhiên. Response có `source=database_audit`, `broker_verified=false`.

Endpoint kiểm tra nội bộ `POST /api/evidence/queues/:queue/messages` vẫn phục vụ công cụ phát triển và test, nhưng đã bỏ khỏi dashboard. Nó lấy delivery ready rồi trả lại queue, có thể đổi thứ tự/cờ redelivery, cần token và từ chối queue có consumer. Không dùng thao tác này để tự cập nhật trang.

## Kiểm chứng

`pnpm.cmd test:messages` kiểm tra API audit, bộ lọc và cơ chế đọc/trả delivery. `pnpm.cmd test:monitor` kiểm tra trạng thái, lỗi phụ đề không retry và lưu một lần chạy giữ nguyên delivery của lần khác. Hai lệnh tạo dữ liệu kiểm tra riêng rồi dọn, không gọi AI. `pnpm.cmd test:ui` kiểm tra danh mục, mong đợi trước khi chạy, gửi lựa chọn qua UI, refresh, menu phiên bản và desktop/mobile mà không generation.
