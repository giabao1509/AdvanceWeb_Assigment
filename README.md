# YouTube Summarizer — Đồng bộ và Qua hàng đợi

Ứng dụng nhận link YouTube, đọc transcript/phụ đề và gọi LLM thật để tóm tắt. Không tải audio để làm ASR. Thiếu transcript là lỗi vĩnh viễn; lỗi truy cập YouTube được báo riêng.

## Chạy ứng dụng

Cần Docker Desktop (Linux containers), Node.js và pnpm 9.15.4. Mở `start.bat`, hoặc:

```powershell
pnpm.cmd env:setup
pnpm.cmd docker:up
```

Mở http://127.0.0.1:3000/. API key/provider/model mặc định lấy từ `.env`; có thể dùng key riêng theo request trên header. Key riêng được mã hóa trong DB, không nằm trong message hoặc browser storage. Giữ nguyên khóa mã hóa đã sinh. Xem [provider/BYOK](docs/providers.md).

Khi nâng cấp từ bản V0–V3 có dữ liệu cũ, dừng các app và chạy reset có chủ đích trước migration mới. Lệnh này xóa lịch sử và message của lab local; giữ schema migration và `.env`:

```powershell
docker compose --env-file .env -f infra/docker-compose.yml stop api operator worker-1 worker-2
pnpm.cmd exec tsx scripts/reset-lab-state.ts --confirm-reset
pnpm.cmd docker:up
```

Reset không chạy khi refresh trang hoặc khởi động thông thường. Máy dùng CA riêng có thể cấu hình `BUILD_CA_FILE` bằng file public CA, không tắt xác thực TLS.

## Hai cách xử lý

| Chế độ | Hành vi |
| --- | --- |
| Đồng bộ — SYNC | API lấy phụ đề, gọi AI, lưu và trả kết quả trong request. Lỗi được lưu FAILED, không có message hoặc DLQ. |
| Qua hàng đợi — QUEUE | API lưu job và trả 202 sau publisher confirm. Worker xử lý, lưu kết quả rồi ACK. Có retry, DLQ, replay và phục hồi. |

202 chỉ nghĩa là đã tiếp nhận. Hai chế độ dùng chung pipeline transcript/LLM. Mỗi job tối đa một summary cuối cùng nhờ transaction, lease và UNIQUE(job_id). LLM có thể bị gọi lại khi crash sau phản hồi nhưng trước commit; F8 minh họa điều này.

## Giao diện

Header **Xử lý & API** dùng chung cả hai tab. Tab **Tóm tắt video** chỉ có link, ngôn ngữ/độ dài và kết quả. Tab **Demo & messages** chứa toàn bộ mẫu, điều khiển dịch vụ thật, theo dõi message và lịch sử đóng/mở.

Mặc định hiển thị bản cao nhất đã hoàn thành của lần chạy. Mỗi bản có ngày giờ tạo, hoàn thành và thời gian tổng cộng. Có thể chọn bản cũ rồi bấm **Xem bản mới nhất**; khi cùng video có bản mới hơn ở lần chạy khác, nút này mở đúng lần đó.

Mở **Dữ liệu và lịch sử xử lý** để xem công việc/kết quả, từng attempt, lời gọi AI thật và trạng thái trước/sau replay. Dữ liệu lấy từ DB; bộ đếm hàng đợi lấy từ RabbitMQ thật. GET không lấy/trả broker delivery. Lịch sử tự lưu, refresh không gửi lại yêu cầu hoặc lệnh service.

Hướng dẫn chi tiết: [dashboard](docs/dashboard.md), [message và dữ liệu](docs/message-viewer.md).

## Lỗi, retry và DLQ

Một chính sách chung cho lỗi tạm thời: **tối đa 4 lượt = 1 lượt đầu + 3 lần retry sau 1/3/9 giây**. Thành công thì dừng sớm. Retry-After chỉ là metadata chẩn đoán, không đổi lịch chờ.

429/503 từ LLM, timeout mạng, YouTube 429 và PostgreSQL deadlock 40P01 đều có thể retry. NO_AUDIO của fixture V9, NO_TRANSCRIPT và message thiếu job_id vào DLQ ngay. Hết lượt retry cũng vào DLQ, với lý do riêng RETRIES_EXHAUSTED; lỗi gốc vẫn giữ là transient.

Có đúng 5 queue: summaries, summaries.retry, summaries.retry.3s, summaries.retry.9s, summaries.dlq. Không có queue chờ lâu riêng theo provider.

Message của job DONE ghi DUPLICATE và ACK, không gọi thêm LLM hoặc tạo summary. Worker chỉ ACK message gốc sau khi lưu thành công hoặc broker xác nhận nhận bản retry/DLQ. Bàn giao DB/broker không atomic; pending handoff và retry token giúp phục hồi, không tuyên bố exactly-once delivery. Message sai cấu trúc được đưa vào DLQ có xác nhận và audit riêng, không bị bỏ âm thầm.

Xem [ma trận kiểm chứng](docs/test-matrix.md), [lỗi YouTube](docs/youtube-errors.md).

## Kiểm chứng

```powershell
pnpm.cmd test:all
pnpm.cmd test:workspace:real --allow-paid
pnpm.cmd demo:verify-ui --allow-paid
```

test:all kiểm tra TypeScript/unit, PostgreSQL/RabbitMQ thật trong vhost riêng, BYOK/API/UI và service controls; không gọi YouTube/LLM để generation. Fixtures của kiểm tra offline có nhãn rõ ràng. Bộ service controls dừng API thật rồi khôi phục hạ tầng khi kết thúc; chạy kiểm tra hạ tầng tuần tự.

Hai lệnh có --allow-paid là harness kiểm chứng của lập trình viên. UI không gọi harness khi chọn case. Người dùng tự bấm dừng/bật dịch vụ trong demo.

Evidence hiện tại: [two-modes](docs/evidence/two-modes/). Các thư mục evidence cũ và Git tags là lịch sử của bản trước, không mô tả runtime hiện tại.
