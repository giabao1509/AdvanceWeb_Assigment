# Kế hoạch đã chốt — hai cách xử lý

Đã được người dùng cho phép triển khai, reset lịch sử DB/message cũ và kiểm chứng API thật. Yêu cầu cuối cùng ưu tiên hơn các phiên bản kế hoạch V0–V3 trước đây.

1. Chỉ tạo job mới với SYNC hoặc QUEUE; mặc định QUEUE. Đồng bộ không sử dụng broker/DLQ.
2. Giữ 5 queue: summaries, retry 1/3/9 giây và DLQ. Bỏ retry.youtube/slow cùng cooldown dài theo provider.
3. Lỗi tạm thời 429, 503, deadlock 40P01 và mạng được thử tối đa 4 lượt. Retry-After chỉ ghi chẩn đoán.
4. Lỗi vĩnh viễn (V9 không audio, thiếu transcript, message thiếu job_id) vào DLQ ngay. Lỗi tạm thời hết lượt cũng vào DLQ theo yêu cầu mới nhất, với reason riêng.
5. Job DONE nhận lại message: DUPLICATE, ACK, không gọi LLM hoặc tạo summary mới.
6. Bảo vệ summary bằng lease, transaction và UNIQUE(job_id); ACK sau commit hoặc confirmed handoff. Không tuyên bố exactly-once LLM.
7. Header dùng chung cách xử lý/API; tab tóm tắt chỉ có link và kết quả, tab demo có các mẫu và nút điều khiển thật.
8. Dữ liệu công việc, attempts, LLM calls và trước/sau replay nằm trong phần đóng/mở, dùng ngôn ngữ tự nhiên. Lịch sử tự lưu, GET không thao tác message.
9. Kết quả mặc định là bản mới nhất đã hoàn thành; các bản có số phiên bản và ngày giờ tạo/hoàn thành. Cho phép xem bản cũ, có nút về bản mới nhất.
10. Kiểm chứng 6 quy tắc trên DB/broker thật, fixtures offline có nhãn, rồi kiểm chứng provider và demo thật. Dọn riêng dữ liệu kiểm chứng, không dọn khi refresh.

Tình trạng kiểm chứng và giới hạn thực tế ở PROGRESS.md. Hướng dẫn vận hành theo UI hiện tại ở README.md và docs/dashboard.md.
