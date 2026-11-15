# Dashboard theo dõi message — 15/11/2026

Giao diện trắng/xám với điểm nhấn xanh dương, ba vùng chọn ca / messages / mong đợi và diễn biến. Điện thoại dùng tab. Bỏ luồng snapshot/token khỏi giao diện thường; giữ API kiểm tra nội bộ. Thêm lưu lịch sử riêng theo lần chạy và xử lý lại lỗi tạm thời đủ điều kiện.

Kiểm chứng trong lượt thay đổi này:

- TypeScript, Prettier và 38 unit tests PASS; gồm thiếu assertions không được PASS và thứ tự sự kiện đến mili giây.
- BYOK 4 checks, contracts 10 checks, message audit 15 checks PASS, không generation.
- Monitor API 13 checks PASS: trạng thái, tìm tên video, phạm vi lần chạy, lỗi phụ đề không retry, lưu một lần chạy giữ delivery của lần khác, dọn fixture trước khi xóa audit. `monitor-api.json`, `monitor-final.log`.
- UI offline 18 checks PASS; chọn ca để xem mong đợi trước khi chạy, kiểm tra request cấu hình, refresh không mutation, menu phiên bản và mobile. `offline-ui.json`.
- Xem lại dữ liệu API thật đã chạy trước đây: 37 checks PASS trên F2/F3/F4/F8/H1/NO_TRANSCRIPT/B0, gồm H1 thất bại được giữ nguyên. Kiểm tra bước đã xác nhận, timeline, focus, mobile, kết quả ca khác trạng thái job và nhãn kết luận thống nhất. Không tạo công việc hoặc gọi AI trong lượt đọc này. `history-ui.json`; nguồn lịch sử ở bộ `../real-provider-suite/` và raw runs hiện có.
- Chạy mới từ UI: F3 và NO_TRANSCRIPT PASS, 11 checks, **0 lời gọi AI**. `permanent-ui.json`.
- Chạy mới từ UI: H0/F2/F4 PASS, 15 checks, **3 lời gọi River thật**, đều HTTP 200. Mỗi lượt giới hạn một lời gọi, F2/F4 chèn lỗi có nhãn trước provider. `real-ui.json`.

Không chạy lại bộ H1 20 jobs hoặc các demo kill/restart trong lượt sửa giao diện này. Bộ thật đầy đủ đã được kiểm chứng ở `../real-provider-suite/`; các demo vẫn chạy từng ca từ terminal theo hướng dẫn trên UI.

Sau smoke đã lưu hoạt động qua UI, giữ jobs, summaries, orphan và evidence. Trạng thái cuối trong `clean-state.json`: 0 message hiện tại, cả 5 queue ready=0/unacked=0, API/PostgreSQL/RabbitMQ và hai bộ xử lý sẵn sàng. Có thể xem lại qua **Lịch sử**.

`manifest.json` ghi SHA-256 của 31 file được sao chép từ kết quả thực thi và 5 run mới. `screenshots/` có desktop/mobile, mong đợi đạt/chưa đạt, lỗi vĩnh viễn và lịch sử demo. Các bộ evidence cũ được giữ nguyên.
