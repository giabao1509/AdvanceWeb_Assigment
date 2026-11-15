# Xem message và lịch sử

Ứng dụng hiện có một trang với hai tab; xem [hướng dẫn sử dụng](dashboard.md). Lịch sử tự ghi khi tiếp nhận, không cần lưu thủ công.

Tab tóm tắt không hiện lịch sử. Mở tab **Demo & messages**, bấm **Theo dõi message** ở đầu trang hoặc **Lịch sử lần chạy** ở cuối trang để mở/thu gọn. Bộ đếm lấy từ broker thật; danh sách yêu cầu lấy từ lịch sử ghi nhận và không tự lấy/trả delivery khỏi queue. Có thể lọc yêu cầu đang chờ/đang xử lý, đã gặp lỗi hoặc gần đây, rồi bấm tên video để xem lần chạy. Danh sách chỉ tải khi đang mở.

Mỗi lần chạy có link YouTube gốc và một hoặc nhiều yêu cầu. Chọn lần chạy để xem link cạnh bản tóm tắt, hoặc lỗi thực tế khi chưa có bản tóm tắt. Trong tab demo, từng message có mã ngắn, trạng thái đã ghi nhận, worker và thời gian cập nhật. **Diễn biến theo thời gian** thu gọn để mở khi cần.

| Trạng thái | Ý nghĩa |
| --- | --- |
| Chờ xử lý | Yêu cầu đã gửi, đang đợi worker. |
| Đang xử lý | Worker đang giữ quyền xử lý. |
| Chờ thử lại | Lần trước gặp lỗi tạm thời và đã lên lịch thử tiếp. |
| Cần xử lý lỗi | Công việc đã dừng với lỗi; đọc thông báo thực tế. |
| Hoàn thành | Đã lưu bản tóm tắt. |
| Chưa xác nhận gửi | Có công việc trong DB nhưng chưa xác nhận đưa message vào broker. |
| Giữ tại worker/API | Người dùng đã chọn điểm giữ và tiến trình đó vẫn đang hoạt động; có thể tự dừng service hoặc bấm tiếp tục. |

Thiếu transcript báo `NO_TRANSCRIPT`, không retry. Lỗi truy cập YouTube, lỗi model/key hoặc giới hạn truy cập AI không được đổi thành lỗi thiếu âm thanh/phụ đề. F2/F4 ghi rõ lỗi được chèn cho mẫu, tách khỏi số lời gọi provider thật.

Có 6 queue: `summaries`, `summaries.dlq`, ba queue retry 1/3/9 giây và `summaries.retry.youtube` dành cho thời gian chờ dài sau YouTube 429. Số đang chờ thử lại gộp cả bốn queue retry. Timeline phân biệt dùng lại phụ đề từ cache với lấy phụ đề mới từ YouTube.

Giờ hiển thị theo Việt Nam. Số message trong dải thống kê là số liệu broker; bảng và timeline là lịch sử ghi nhận từ DB, không khẳng định từng delivery vẫn còn trong RabbitMQ. Khởi động API sau khoảng trống commit/publish không tự gửi lại orphan.

Gateway phục vụ `GET /api/workspace/history`, `/runs/:id`, `/requests/:id` và `/state` trực tiếp từ DB/Docker/broker, nên vẫn xem được lịch sử và khởi động lại API khi API đang dừng. `POST /api/services/:service/:operation` chỉ nhận thao tác cố định có kiểm tra quyền cục bộ, khóa thao tác và request ID chống lặp. Refresh chỉ gọi GET.

API audit cũ và công cụ kiểm tra delivery vẫn giữ để phục vụ regression/evidence lịch sử, không nằm trong luồng giao diện mới.
