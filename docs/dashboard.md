# Sử dụng ứng dụng

Mở http://127.0.0.1:3000/. Có hai tab: **Tóm tắt video** và **Demo & messages**. Nút **Xử lý & API** trên header dùng chung, chọn Đồng bộ hoặc Qua hàng đợi, ngân sách và provider/key riêng.

## Tóm tắt video

Nhập link, chọn ngôn ngữ/độ dài và bấm Tóm tắt video. Đồng bộ chờ kết quả trong request; Qua hàng đợi tiếp nhận rồi cập nhật tiến độ. Lỗi đồng bộ không được gọi là vào DLQ. Các lần chạy đều tự lưu, xem lại trong tab Demo.

## Chọn mẫu

| Mẫu | Hành vi |
| --- | --- |
| B0 | Đồng bộ; một video có phụ đề, không message qua broker. |
| H0 | Một yêu cầu Qua hàng đợi. |
| H1 | Bật cả hai worker; 20 yêu cầu thật, ít nhất 20 lời gọi AI. |
| F2 | Chèn 429 → 429 → thành công trước provider; bước thành công gọi AI thật. |
| F3 | Đọc video mẫu thật; nếu không có transcript thì dừng ngay. Lỗi YouTube được giữ đúng nguyên nhân. |
| F4 | Chèn 503 đủ 4 lượt rồi DLQ. Gỡ lỗi mẫu không tự replay; bấm Thử xử lý lại message để tiếp tục. |
| F7 | Bật cả hai worker; bản 1 chờ để bản 2 hoàn tất trước. Mặc định vẫn chọn bản 2 khi bản 1 xong muộn. |
| V9 | Fixture xác nhận không có âm thanh, dừng trước provider; không kết luận video YouTube mẫu thiếu âm thanh. |
| Deadlock | Tạo deadlock PostgreSQL thật trên hai dòng riêng ở lượt đầu, sau đó retry và gọi AI thật khi thành công. |
| Message thiếu job_id | Gửi message kiểm thử không hợp lệ; DLQ ngay, không gọi AI. |
| Message của job đã hoàn thành | Tạo kết quả thật rồi bấm Gửi lại message đã xong; quan sát DUPLICATE, không gọi AI thêm. |

Chỉ chọn một mẫu rồi bấm chạy; không có nút chạy cả bộ. Link riêng trong tab Demo cho phép tự thiết lập số yêu cầu và điểm giữ khi dùng Qua hàng đợi.

## Tự dừng dịch vụ

| Mẫu | Thao tác |
| --- | --- |
| F1 | Dừng Worker 2 trước. Gửi, chờ Worker 1 giữ trước LLM rồi tự dừng Worker 1. Bật một worker để nhận lại và hoàn thành. |
| F5 | Chờ giữ sau lưu trước ACK. Tự dừng worker đó rồi bật worker: nhận lại nhưng không gọi AI thêm hoặc tạo kết quả trùng. |
| F8 | Chờ giữ sau phản hồi AI, trước lưu. Dừng rồi bật worker: có thể gọi AI lần nữa, cuối cùng một summary. |
| F6 | Dừng hai worker, gửi 5 yêu cầu, dừng/bật RabbitMQ rồi bật worker để kiểm chứng message bền vững. Để kiểm tra khoảng trống publish, chọn giữ trước API gửi, số yêu cầu 1, gửi rồi dừng API: job đã lưu nhưng chưa có message; bật API không tự publish orphan. |

API/worker bị kill thật; RabbitMQ stop thật. Điểm giữ chỉ giúp chọn thời điểm, không giả lập crash. **Tiếp tục xử lý** bỏ giữ; **Khôi phục tất cả** bỏ điểm giữ và bật dịch vụ. Không có thao tác tự bật sau khi bạn dừng. Gateway giữ trang, lịch sử và điều khiển hoạt động khi API dừng.

## Xem kết quả và dữ liệu

Bản hoàn thành có số bản, ngày giờ tạo, ngày giờ hoàn thành và tổng thời gian. Mặc định chọn bản cao nhất đã hoàn thành của lần chạy; khi bản cao hơn hoàn tất, UI cập nhật nếu bạn chưa chủ động chọn bản cũ. Chọn bản cũ để xem lại, hoặc bấm Xem bản mới nhất. Kết quả mới hơn của cùng video ở lần chạy khác cũng có thể mở bằng nút này.

Mở **Dữ liệu và lịch sử xử lý** khi cần: công việc, message, lý do dừng, attempts, lời gọi AI thật, dữ liệu trước/sau replay. Timeline ghi số bản để phân biệt thứ tự hoàn thành. Số attempts không đồng nghĩa số lần gọi LLM.

**Theo dõi message** ở đầu tab có bộ đếm broker và danh sách bước xử lý đã ghi nhận. **Lịch sử lần chạy** ở cuối tab gồm cả link gửi từ tab tóm tắt. Hai phần đều thu gọn mặc định; danh sách chỉ tải khi mở. Refresh dùng Run/Request ID, không gửi lại job, replay hoặc service action.
