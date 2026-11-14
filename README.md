# Block 8 — YouTube Summarizer & Message Broker

Triển khai theo `plan.md`. Phạm vi và trạng thái kiểm chứng nằm trong `PROGRESS.md`.

## Mốc V0

Node 24 trong Docker, pnpm 9.15.4, PostgreSQL 18, Fastify và Mock-LLM độc lập.

```powershell
Copy-Item .env.example .env
pnpm.cmd install
pnpm.cmd docker:up
pnpm.cmd baseline
pnpm.cmd check
pnpm.cmd test
```

Baseline `/baseline/summaries` được bảo vệ bằng `X-Lab-Token`, chạy fixture/mock, không phát sinh phí. Mỗi request tạo summary version mới; V0 trả 200 sau SQL commit, không broker message/ACK. Kết quả thật ở `docs/evidence/v0-baseline.json` và raw run trong `test-results/runs`.

Nếu máy dùng CA riêng để kiểm tra HTTPS, export public CA ra file PEM ngoài Git, rồi đặt `BUILD_CA_FILE` trong `.env` (đường dẫn tính từ `infra/`). Docker build dùng CA đó để xác thực TLS. Mặc định không cần cấu hình này.

## Mốc V1

`pnpm.cmd test:v1` chạy H0, H1 (20 jobs qua cả hai worker và thêm duplicate delivery), F7. API `/summaries` luôn async V1–V3; route baseline dành cho V0. Trang `/` gửi URL YouTube qua provider thật với selector mode per-job, có polling/khôi phục Job ID. `execution_mode`/`provider_mode` bất biến bằng DB trigger. Summary hiện tại truy vấn version cao nhất DONE.

`OPENAI_API_KEY` chỉ nằm trong `.env`/backend. Adapter thật chưa được gọi khi thiếu key; mock tests không gọi YouTube/OpenAI. Tag V1 đánh dấu code và mock gate; nghiệm thu real-path còn chờ smoke riêng, xem `PROGRESS.md`.

Slides gốc yêu cầu H1 là 20 jobs, trong khi plan mô tả duplicate. Bộ test thực hiện cả hai để bao phủ contract đề và kế hoạch.

## Mốc V2

`pnpm.cmd test:auto` chạy H0/F2/F3/F4/F7 và regression `NO_TRANSCRIPT` trên V1/V2/V3. Retry dùng ba queue TTL 1/3/9 giây, tối đa 4 attempts cho mỗi replay generation. `/admin/dlq/:message_id/replay` cần `X-Lab-Token`, quét có khóa và lấy delivery thật trong DLQ; giữ message ID và toàn bộ attempts. Có channel-close barrier sau ACK để tránh requeue message vừa replay khi connection đóng.

**Điều chỉnh theo yêu cầu người dùng:** Video không có transcript/phụ đề khả dụng trả `PermanentError(NO_TRANSCRIPT)` với lời giải thích, không retry và không tải audio/ASR. Các biến ASR cũ trong `.env` không còn được sử dụng. Lỗi fixture `NO_AUDIO` của F3 vẫn giữ để đúng contract bài.

DB và broker không commit atomic: publish retry/DLQ/replay vẫn có khoảng hở khi process sập giữa hai hệ thống. Không triển khai outbox và không tuyên bố exactly-once LLM.
