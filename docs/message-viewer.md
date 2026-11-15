# Message, dữ liệu công việc và replay

Chọn lần chạy trong lịch sử ở tab Demo. Kết quả, link YouTube và ngày giờ hiện ở vùng đọc; dữ liệu chi tiết nằm trong **Dữ liệu và lịch sử xử lý**, thu gọn mặc định.

| Phần | Nguồn dữ liệu | Nội dung |
| --- | --- | --- |
| Công việc và kết quả | jobs, summaries | Job/Message ID, trạng thái, lý do dừng, có/chưa có summary. |
| Lịch sử xử lý | processing_attempts, process_events | Lượt theo chu kỳ retry, worker, timestamp, mã lỗi và quyết định tiếp theo. |
| Lời gọi AI thật | llm_invocations | Số lần gọi, HTTP status, thời điểm gửi và kết quả. |
| Trước/sau xử lý lại | replay_events | Trạng thái được lưu trước replay và sau khi hoàn thành/dừng. Giữ cùng Job ID và Message ID. |
| Message không hợp lệ | broker_events | Message ID, lý do như thiếu job_id, thời điểm chuyển DLQ. Không tạo job giả để ghi log. |

Các mốc trước/sau replay được ghi tự động. GET chỉ đọc, không chụp/lấy/trả delivery trong broker. Payload không hợp lệ được lưu dưới dạng định danh và hash, không đưa key hoặc nội dung nhạy cảm vào log/DLQ.

Có 5 queue: summaries, summaries.retry, summaries.retry.3s, summaries.retry.9s, summaries.dlq. Bộ đếm là số hiện tại từ RabbitMQ; bảng là diễn biến đã ghi trong DB, không khẳng định một delivery vẫn nằm trong queue. Worker đang giữ là trạng thái unacked của queue chính, không phải queue thứ sáu.

DLQ có hai lý do: **lỗi vĩnh viễn** và **đã hết lượt thử lại**. Lỗi tạm thời hết lượt giữ nguyên loại lỗi transient. Chỉ lỗi tạm thời đủ điều kiện mới có nút xử lý lại; thiếu transcript/âm thanh hoặc thiếu job_id không retry.

Một job tối đa một summary cuối cùng. Chọn bản cũ không đổi kết quả mới nhất trên server. Chế độ SYNC/QUEUE khác với số bản tóm tắt 1, 2, 3.

API GET /api/workspace/messages được gateway phục vụ trực tiếp, vẫn đọc được khi API dừng. API audit/snapshot cũ còn để regression; thao tác snapshot có tác động tới redelivery/thứ tự, không nằm trong UI mới.
