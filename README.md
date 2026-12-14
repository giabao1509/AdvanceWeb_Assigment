# briefly. · Tóm tắt YouTube

Dán link YouTube, chọn ngôn ngữ/độ dài và nhận bản tóm tắt từ phụ đề. Yêu cầu chạy nền qua RabbitMQ. Kết quả tự đồng bộ sang Thư viện bằng outbox, webhook và inbox.

## Chạy trên Windows

Cần Docker Desktop, Node.js 24 và pnpm 9.15.4.

1. Mở Docker Desktop.
2. Chạy `start.bat`. Script cài dependencies, chuẩn bị `.env`, build và chờ toàn bộ dịch vụ sẵn sàng.
3. Mở **http://127.0.0.1:3000/**.

Để chạy mà không mở trình duyệt: `start.bat -NoBrowser`.

Lần đầu, điền provider vào `.env` hoặc dùng **Cấu hình AI → API key của tôi** trên web. Ví dụ biến cấu hình:

```dotenv
OPENAI_API_KEY=
OPENAI_BASE_URL=https://api.river.ai/v1
OPENAI_SUMMARY_MODEL=deepseek-ai/DeepSeek-V4.1-Flash
LLM_API_STYLE=responses
```

Script tự sinh khóa mã hóa, secret webhook và mật khẩu DB thư viện. Giữ nguyên `.env` giữa các lần chạy; không đưa file này vào Git.

## Sử dụng

- **Tóm tắt video:** gửi link, theo dõi tiến độ, đọc và sao chép kết quả. Chỉ hỗ trợ video có phụ đề/transcript; không chuyển audio thành văn bản.
- **Thư viện:** xem kết quả đã nhận và xử lý ở DB thư viện. Đồng bộ thư viện bị gián đoạn không làm mất summary gốc.
- **Demo Block-09:** chọn H0–F10, dùng link YouTube có sẵn hoặc nhập link riêng, rồi bấm chạy. Các case gọi LLM thật theo Cấu hình AI và có thể phát sinh phí; F9 tạo hai job. Chọn case để chuẩn bị lượt mới. Dùng **Diễn biến** để xem thứ tự xử lý và **Đối chiếu dữ liệu** để so sánh hai outbox, webhook, inbox qua các mốc. Lịch sử ở cuối trang để mở lại hoặc tiếp tục lượt cũ.

“Gửi lại kết quả” chỉ gửi lại webhook đã lưu. “Tóm tắt lại” tạo job mới và có thể phát sinh phí AI.

## Lệnh thường dùng

```powershell
pnpm.cmd docker:up       # Build và chạy toàn bộ stack
pnpm.cmd docker:down     # Dừng, giữ nguyên dữ liệu
pnpm.cmd check           # Kiểm tra TypeScript
pnpm.cmd test            # Unit test contract webhook
pnpm.cmd test:block09    # H0–F10: DB/HTTP thật, DB test riêng, không gọi LLM
```

`test:block09` cần stack đã khởi động để có PostgreSQL và tài khoản DB thư viện. Các service mới gồm dispatcher, webhook relay, Library API/worker; PostgreSQL lưu hai DB logic độc lập. Không có transaction xuyên hai DB.

Nếu web chưa chạy: kiểm tra `docker compose --env-file .env -f infra/docker-compose.yml ps` và `logs --tail 60 api library-api webhook-relay`. Sau demo, bấm **Kết thúc lượt & khôi phục dịch vụ**. Nếu build lỗi HTTPS CA của mạng riêng, đặt `BUILD_CA_FILE` trong `.env` trỏ tới file CA công khai rồi chạy lại.

## Báo cáo

Đọc [Report.html](Report.html) để xem sơ đồ, hướng dẫn demo và kết quả đã ghi nhận. Bản HTML mở được offline; nội dung gốc ở [Report.md](Report.md).
