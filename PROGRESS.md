# Tiến độ triển khai Block 8

Nguồn yêu cầu: `plan.md`. Chỉ đánh PASS sau khi chạy kiểm chứng thật.

- [x] V0: nền tảng PostgreSQL/Fastify/mock, baseline 5 requests. B0 PASS, HTTP 200, không message broker; trung bình 255.06 ms (mock delay 200 ms), 8 unit tests và TypeScript pass.
- [x] V1 code + mock gate: broker confirm, 2 workers, ACK sau commit, claim/lease, idempotency, highest DONE version; H0/H1/F7 PASS. Parser/captions/Responses adapter và UI đã có; real smoke còn chờ API key, chưa đóng acceptance real-path của Phase 2.
- [x] V2: retry, DLQ/replay, F2/F3/F4 PASS. NO_TRANSCRIPT regression PASS trên V1/V2/V3: mỗi job 1 permanent attempt, 0 LLM calls, không retry. Theo điều chỉnh 14/11: không ASR fallback. Replay đã kiểm chứng giữ ID/history và bảo toàn delivery DLQ khác.
- [ ] V3: kill/restart thật, F1/F5/F6/F8, evidence dashboard.
- [ ] Smoke YouTube + OpenAI thật (cần `.env` do người dùng cấu hình).

Git commit/tag cục bộ đã được người dùng cho phép; không push.
