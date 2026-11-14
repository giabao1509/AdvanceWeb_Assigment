# Evidence đã chụp

Ảnh và kết quả trong `final/` là bản chụp tại tag V3. Bản UI mới nhất có menu version trên header và message viewer nằm trong `message-viewer/`.

- `v0-baseline.json`: 5 synchronous requests tại mốc V0.
- `v1/`: H0/H1/F7 tại mốc V1.
- `v2/`: F2/F3/F4/NO_TRANSCRIPT tại mốc V2.
- `final/manifest.json`: 12 ca cuối, 49 assertions, tất cả PASS; raw DB/broker/mock/process snapshots theo từng thư mục case.
- `final/B0/result.json`: baseline cuối 5 requests, trung bình 236.55 ms.
- `final/ui-result.json`: 20 browser checks; ảnh desktop/mobile cùng thư mục.
- `final/contract-result.json`: 8 checks về auth, BYOK endpoint, artifact path, mandatory return và duplicate đồng thời.
- `final/test-all.log`: raw log của full suite; giữ encoding gốc do PowerShell capture.
- `final/dependency-audit.json`: audit package versions bản giao, 0 advisory.
- `real/initial-configuration-failure.json`: lần đầu LLM bị từ chối do sai provider/model; transcript đã lấy được. Giữ kết quả FAIL để truy vết.
- `real/river-byok-success.json`: lần đã được cho phép sau khi sửa cấu hình River; DONE, Responses thật, 1 successful call, credential đã xóa.
- `message-viewer/`: 15 API checks, 27 UI checks, 8 contract checks và ảnh giao diện mới. Snapshot broker đã kiểm tra đọc rồi trả lại delivery, không giảm số lượng trong DLQ.

JSON/snapshots được copy nguyên byte từ test runner và kiểm tra SHA-256, không thay số liệu để làm PASS. Provider smoke lưu metadata/hash/token usage, không key hoặc transcript đầy đủ. Phiên bản caption nguồn có thể có lỗi dịch/số liệu; summary dùng nội dung transcript, không tự thay bằng kiến thức ngoài.

Dashboard chạy tại `/dashboard` đọc live `test-results/`, không suy ra PASS từ jobs DONE. Trên fresh clone chưa chạy test, dashboard báo NOT RUN; các file ở đây là evidence đã chụp có timestamp, không phải số liệu live.
