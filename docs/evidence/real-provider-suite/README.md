# Nghiệm thu bằng API thật — 15/11/2026

Provider thực tế: `api.river.ai`, model `deepseek-ai/DeepSeek-V4.1-Flash`, Responses API. Input thành công là phụ đề YouTube manual của video công khai được chọn; dữ liệu lỗi đầu vào và 429/503 có chủ đích được ghi rõ là injection.

- `manifest.json`: 13 case PASS, tổng 54 assertions. Gồm H0/H1/F1–F8, F2_MIXED, NO_TRANSCRIPT và MODE_POLICY.
- `B0/result.json`: 5 yêu cầu V0 thật PASS, trung bình 3576.28 ms; không broker message.
- `dashboard-result.json`: 27 checks chạy qua Chromium PASS, gồm chạy cả bộ/từng case, refresh, chặn thao tác trùng, evidence và cleanup. `dashboard-execution.json` lưu lượt 8 case đạt.
- `provider-audit.json`: đối chiếu invocation records trong PostgreSQL. Bộ đạt có 44 records: 41 SUCCEEDED, 3 HTTP 429 thật trong F6 được retry thành công. Lỗi được chèn trước provider không nằm trong các invocation records này.
- F1/F5/F6/F8 sử dụng SIGKILL/restart Docker thật; xem `demos.log` và process snapshots. F8 có 2 calls nhưng 1 summary; F6 có 5 jobs hoàn tất và 2 orphan jobs được giữ làm bằng chứng.
- `initial-failure/`: giữ nguyên lượt đầu H0 PASS và H1 FAIL (19/20 jobs DONE). Job lỗi đã có transcript nhưng chưa có invocation; log cũ không đủ xác định nguyên nhân chính xác. Lượt đầu có 20 calls thành công. Không đổi nhãn FAIL hoặc xóa lịch sử khi lượt sau đạt.
- `offline-final.log`: TypeScript, 29 unit tests, 4 BYOK, 10 contract, 15 message API và 18 UI offline checks PASS; không generation.
- `sha256.json`: 31 file result/snapshots/baseline được đối chiếu nguyên byte với raw artifacts, gồm cả lượt FAIL đầu. Bộ lịch sử trước chuyển đổi không bị ghi đè.
- `final-cleanup.json`, `infrastructure.log`, `clean-desktop.png`, `clean-mobile.png`: dọn sau baseline/demos, archive 15 jobs nhưng giữ summaries, attempts, events và orphan jobs; các queue/DLQ về 0, 5 services healthy.

Tổng các lượt kiểm chứng generation trong bộ này: 64 invocation records, gồm 61 thành công và 3 phản hồi 429. Đây là số request được ghi nhận, không phải cam kết về cách provider tính phí. Case H1 trên V1 có thể FAIL khi gặp lỗi ngoài hệ thống vì V1 cố ý không retry; kết quả FAIL đầu được giữ để thể hiện giới hạn đó.
