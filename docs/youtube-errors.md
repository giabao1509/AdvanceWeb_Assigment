# Lỗi YouTube và chính sách retry

Ứng dụng chỉ dùng transcript/phụ đề. Không tải audio để ASR. Metadata được extract một lần, chỉ truyền title/channel/duration/lựa chọn phụ đề, rồi tải đúng một VTT. Giới hạn VTT 8 MB; vẫn kiểm tra thời lượng và độ dài transcript. Cách này tránh OUTPUT_LIMIT do xuất toàn bộ danh sách phụ đề tự dịch.

Phụ đề thật được cache chung 24 giờ theo YouTube ID/ngôn ngữ. Worker và xử lý đồng bộ dùng chung khóa PostgreSQL để giảm truy cập trùng. Cache hit không gia hạn tuổi dữ liệu. Không coi timeout, 403 hoặc 429 là bằng chứng video thiếu transcript.

| Lỗi | Xử lý |
| --- | --- |
| NO_TRANSCRIPT | Lỗi vĩnh viễn; không retry hoặc ASR. |
| YouTube 429 | Lỗi tạm thời, cùng lịch 1/3/9 giây như các lỗi transient khác. |
| Timeout/mạng tạm thời | Có thể retry theo cùng chính sách. |
| Video private, bị gỡ, giới hạn quyền | Báo đúng nguyên nhân, không retry mù. |
| Thiếu công cụ/lỗi chưa xác định | Báo mã cụ thể, không đổi thành NO_AUDIO/NO_TRANSCRIPT. |

Qua hàng đợi: tối đa 4 lượt rồi DLQ. Đồng bộ: trả lỗi và ghi FAILED, không có message DLQ. Retry-After chỉ được ghi làm metadata chẩn đoán; không có retry.youtube/slow hoặc cooldown dài riêng theo provider.

V9 không âm thanh là fixture đã xác nhận, khác với video YouTube không có transcript. Không suy luận âm thanh từ việc không tải được phụ đề.

Lỗi OUTPUT_LIMIT cũ thuộc lịch sử bản trước. Bộ kiểm tra Python offline và canonical-cache contract nằm trong pnpm test:youtube; không gọi YouTube/AI thật.
