# Tiến độ triển khai Block 8

Nguồn yêu cầu: `plan.md`. Chỉ đánh PASS sau khi chạy kiểm chứng thật.

- [x] V0: nền tảng PostgreSQL/Fastify/mock, baseline 5 requests. B0 PASS, HTTP 200, không message broker; trung bình 255.06 ms (mock delay 200 ms), 8 unit tests và TypeScript pass.
- [x] V1: broker confirm, 2 workers, ACK sau commit, claim/lease, idempotency, highest DONE version; H0/H1/F7 PASS. Khi tạo tag V1, real smoke còn chờ cấu hình; gate real-path đã đóng ở bản cuối V3 qua River Responses.
- [x] V2: retry, DLQ/replay, F2/F3/F4 PASS. NO_TRANSCRIPT regression PASS trên V1/V2/V3: mỗi job 1 permanent attempt, 0 LLM calls, không retry. Theo điều chỉnh 14/11: không ASR fallback. Replay đã kiểm chứng giữ ID/history và bảo toàn delivery DLQ khác.
- [x] V3: kill/restart thật F1/F5/F6/F8 PASS; dashboard evidence độc lập; regression cuối `pnpm test:all` PASS. Cả 10 ca H0/H1/F1–F8 và 2 ca bổ sung đều PASS, tổng 49 assertions từ runner.
- [x] Smoke transcript YouTube + LLM thật: River Responses / DeepSeek-V4.1-Flash, job DONE; 77 cues, 1 call (1328 input / 391 output tokens), credential BYOK đã xóa. Lần trước dùng sai provider/model được lưu FAIL, không che kết quả.
- [x] Mở rộng theo người dùng: server default + BYOK per job, Responses/Chat Completions adapters; 19 unit tests, 4 DB BYOK checks, 20 UI checks và 8 contract checks PASS. River Responses đã được kiểm chứng trực tiếp; Chat Completions đã được kiểm chứng wire adapter offline, chưa gọi có phí ở các provider khác.
- [x] Khởi động bản giao bằng `pnpm docker:up`: 6 services healthy; startup PowerShell parse PASS, env setup bảo toàn key. Format/TypeScript PASS; dependency audit 0 advisory.
- [x] Evidence export ở `docs/evidence/final`: 12 bộ result/snapshots được đối chiếu SHA-256 với raw runs, 0 sai khác; có screenshots, log full suite và audit. B0 cuối: 5 requests, trung bình 236.55 ms với mock delay 200 ms.

Các giới hạn được giữ có chủ đích: F6 orphan QUEUED không tự republish, F8 có thể gọi LLM trùng trước commit; không outbox/exactly-once. API key riêng giữ mã hóa tối đa 24 giờ và bị xóa sau DONE. Không có transcript là permanent ở cả V0–V3; không có ASR fallback.

Git commit/tag cục bộ đã được người dùng cho phép; không push.

## Bổ sung UI 14/11/2026

- Giữ chung dữ liệu, thêm message audit có Run/Message/Job ID, timestamps GMT+7, bộ lọc thời gian và phân trang; không tạo môi trường riêng hay xóa lịch sử.
- Thêm snapshot broker thủ công, ready-only, auth token, giới hạn queue/count và chặn queue đang có consumer; đọc rồi requeue, UI nêu rõ ảnh hưởng redelivery/thứ tự.
- Đưa selector mode của trang tóm tắt và filter version của dashboard lên header; giữ semantics per-job/read-only tương ứng.
- Kiểm chứng API message viewer: 15 checks PASS; UI 27 checks PASS (gồm menu mobile/Escape/focus); 8 contract checks PASS. TypeScript, format và 19 unit tests PASS. Không gọi LLM có phí. Evidence mới tại `docs/evidence/message-viewer/`; evidence tại tag V3 giữ nguyên.

## Dashboard dễ theo dõi và chạy tự động

- Đưa tiến độ và nút chạy 8 case tự động lên trước; danh sách case đọc từ catalog chung, kết quả từ runner thật. Thu gọn bảng kỹ thuật, giữ ID/timestamp và history.
- Lưu execution trong PostgreSQL, chặn chạy/dọn chồng nhau; refresh chỉ quan sát. Demos kill/restart vẫn có lệnh terminal và bằng chứng riêng.
- F2 mặc định 429 → 429 → 200; F2_MIXED giữ 429 → 503 → 200.
- Có thao tác dọn DLQ theo message đã terminal, ghi archive trước ACK, chuyển jobs cũ vào lịch sử nhưng giữ summaries và orphan jobs.
- Trong kiểm thử gặp ổ C đầy làm Docker Desktop dừng và image có file rỗng; đã chuyển cache Chromium sang ổ E bằng junction giữ đường dẫn cũ, dựng lại dependency/source và bổ sung bước kiểm tra file không rỗng trong Dockerfile. Stack đã phục hồi, 6 services healthy.
- Nghiệm thu: 8 case tự động PASS với 27 assertions, F2_MIXED PASS với 4 assertions; 27 checks luồng dashboard mới, 27 UI regression, 15 message API, 8 contract và 19 unit tests PASS. TypeScript/format PASS, không gọi LLM có phí.
- Dọn dữ liệu qua UI sau kiểm thử: lượt đầu lấy 29 message DLQ và archive 209 jobs; lượt kiểm tra cuối lấy thêm 5 message và archive 33 jobs. RabbitMQ xác nhận trực tiếp cả 5 queue có ready=0, unacked=0; dashboard sạch. Giữ 6 real DONE, 1 real DEAD_LETTERED và 4 mock orphan QUEUED, không xóa summaries hoặc evidence.
- Evidence tại `docs/evidence/dashboard/`: kết quả, execution, cleanup, screenshots desktop/mobile và 9 bộ result/snapshots đối chiếu SHA-256. Các bộ evidence cũ giữ nguyên.
