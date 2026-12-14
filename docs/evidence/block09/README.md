# Evidence Block-09

- `contract-run-2026-11-19.json`: bản sao nguyên vẹn từ `test-results/block09/result.json`, ghi nhận lúc 03:20 UTC ngày 19/11/2026. H0–F10 dùng fixture, DB/HTTP thật và Kill process thật; không gọi LLM. Không phải lần chạy lại sau các thay đổi UI cuối ngày.
- `f1-readback.json`: dữ liệu đọc lại của lượt F1 v28 đã có trong DB. Giữ thời gian và trạng thái đã ghi nhận ở từng mốc. Thao tác xuất file không tạo job hoặc gọi AI.
- `capture-manifest.json`: thời gian chụp ảnh UI hiện tại, lượt đang mở và phạm vi thao tác chỉ đọc. Ảnh dùng trong report nằm ở `../../report-assets/`.

Để chụp lại trên workspace có lượt F1 v28: `node scripts/capture-report.mjs`. Script dừng nếu không tìm thấy lượt đó; không tự tạo lượt thay thế.

Kiểm tra tài liệu: `python scripts/render-report.py` rồi `node scripts/check-report.mjs --pdf-preview`. Kết quả nằm ở `test-results/block09/docs/`; đây là kiểm tra tài liệu, không phải test nghiệp vụ hoặc lời gọi LLM thật.

Các file chỉ phản ánh lần ghi nhận tương ứng. Dữ liệu hiện tại có thể đã đổi do các lượt chạy sau.
