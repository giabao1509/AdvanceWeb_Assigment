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

Các mốc tiếp theo bổ sung broker, transcript/LLM thật, retry/DLQ và kiểm chứng crash. Không coi baseline mock là kết quả YouTube thật.
