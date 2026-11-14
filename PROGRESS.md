# Tiến độ triển khai Block 8

Nguồn yêu cầu: `plan.md`. Chỉ đánh PASS sau khi chạy kiểm chứng thật.

- [x] V0: nền tảng PostgreSQL/Fastify/mock, baseline 5 requests. B0 PASS, HTTP 200, không message broker; trung bình 255.06 ms (mock delay 200 ms), 8 unit tests và TypeScript pass.
- [ ] V1: broker confirm, 2 workers, ACK sau commit, YouTube/captions/LLM, H0/H1/F7.
- [ ] V2: retry, DLQ/replay, audio ASR, F2/F3/F4.
- [ ] V3: kill/restart thật, F1/F5/F6/F8, evidence dashboard.
- [ ] Smoke YouTube + OpenAI thật (cần `.env` do người dùng cấu hình).

Git commit/tag cục bộ đã được người dùng cho phép; không push.
