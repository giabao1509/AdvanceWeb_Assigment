# Lỗi khi lấy phụ đề YouTube

`OUTPUT_LIMIT` trước đây xảy ra vì lệnh xuất toàn bộ metadata, gồm hàng trăm bản phụ đề tự dịch. Video `9U1itR0Og_4` có đầu ra 11.662.550 byte, vượt giới hạn 8 MB. Bộ lấy mới dùng Python API của yt-dlp, chỉ xuất title/channel/duration và lựa chọn phụ đề; kiểm tra thật cùng video cho đầu ra 166 byte. Không tăng giới hạn để giữ JSON thừa. Chỉ tải một file VTT, tối đa 8 MB; không tải âm thanh/video hay dùng ASR. Transcript và thời lượng vẫn có giới hạn riêng.

`YOUTUBE_RATE_LIMITED` là phản hồi 429 từ YouTube, tách khỏi lỗi giới hạn của provider AI. Không đổi thành `NO_TRANSCRIPT` hoặc `NO_AUDIO`. Ứng dụng giảm truy cập theo ba cách:

- Cache phụ đề thật 24 giờ theo ID video/ngôn ngữ, dùng chung cả những alias của case mẫu; dùng cache không gọi YouTube và không gia hạn tuổi cache.
- Khóa PostgreSQL bảo đảm chỉ một lượt lấy mới giữa worker/V0; cách nhau ít nhất 3 giây sau khi lượt trước kết thúc. Metadata và caption dùng cùng một lần extract.
- Sau 429, toàn hệ thống cùng chờ 60/120/240/480/960 giây nếu tiếp tục bị giới hạn; ưu tiên `Retry-After` dài hơn khi đọc được từ phản hồi. Cache sẵn có vẫn dùng được. Hết thời gian chờ không bảo đảm YouTube đã cho truy cập lại.

V2/V3 gửi message sang `summaries.retry.youtube` với thời gian chờ riêng. Đây là queue thứ 6; ba queue 1/3/9 giây vẫn phục vụ lỗi tạm thời thông thường và F2/F4. TTL là thời gian chờ tối thiểu; message ở sau trong queue có thể chờ lâu hơn. Giới hạn vẫn là 4 lượt mỗi generation; V1 không tự retry. Lỗi thiếu transcript vẫn là permanent, không retry.

Giao diện hiện lỗi cả khi đang chờ retry, có thời điểm có thể truy cập lại. Nút replay của lần lỗi 429 bị ẩn trong thời gian chờ chung. Diễn biến cho biết lúc lấy YouTube thật, lúc dùng cache, queue và thời gian retry đã ghi nhận. Những lỗi đã lưu trước bản sửa giữ nguyên lịch sử; với `OUTPUT_LIMIT` cũ hãy gửi lại link thành yêu cầu mới. Không bấm gửi/replay liên tục khi YouTube đang giới hạn; nếu vẫn lỗi sau thời gian chờ, tạm dừng thử thêm.

`.env` giờ chỉ cần key, model, base URL, API style, khóa mã hóa BYOK và quyền demo cục bộ. `BUILD_CA_FILE` hoặc cấu hình tùy chỉnh vẫn được giữ nếu đang dùng. `pnpm env:setup` bỏ biến mock/audio cũ và các biến trùng mặc định, giữ nguyên key/provider/token cùng giá trị override. Không tự sinh lại khóa mã hóa đã có. Giới hạn xử lý và địa chỉ local có mặc định trong code/Compose; chỉ thêm override khi cần.

Kiểm tra: `pnpm test:youtube` chạy 7 kiểm tra Python offline trong worker và contract PostgreSQL/RabbitMQ trong vhost riêng. Không gọi YouTube/AI. Fixture DB và vhost được xóa sau khi chạy, cooldown kiểm tra được rollback. Các lần kiểm tra YouTube thật ở [evidence](evidence/youtube-resilience/validation.json) không thuộc test mặc định.

Tham khảo chính thức: [nhúng yt-dlp bằng Python](https://github.com/yt-dlp/yt-dlp#embedding-yt-dlp), [FAQ về lỗi HTTP 429](https://github.com/yt-dlp/yt-dlp/wiki/FAQ).
