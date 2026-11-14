# Kiểm chứng dashboard sau khi đơn giản hóa

Ngày 14/11/2026, chạy trên stack Docker cục bộ với hai worker. Tất cả generation trong lượt này dùng mock, không gọi API có phí.

- `result.json`: 27 kiểm tra luồng mới bằng Chromium, gồm chạy toàn bộ/từng bài, refresh, chặn trùng, phân biệt kết quả test với trạng thái job, giữ nội dung đang mở khi polling và cleanup.
- `execution.json`: 8 case H0/H1/F2/F3/F4/F7/NO_TRANSCRIPT/MODE_POLICY PASS, tổng 27 assertions. Biến thể F2_MIXED có thêm 4 assertions PASS trong thư mục `runs`.
- `ui-regression.json`: 27 kiểm tra UI hiện có PASS; `message-viewer.json`: 15 kiểm tra API message PASS; `contracts.json`: 8 kiểm tra contract PASS. TypeScript/format và 19 unit tests cũng đạt.
- `cleanup.json`: lượt dọn cuối, 5 message DLQ được lấy ra và 33 jobs chuyển vào lịch sử; mọi queue ready/unacked bằng 0. Lượt dọn đầu lấy 29 message và archive 209 jobs, metadata tại `initial-cleanup-archive.json`.
- `clean-desktop.png`, `clean-mobile.png`: màn hình sẵn sàng để kiểm thử; `completed-desktop.png`: kết quả và bằng chứng sau chạy.
- `runs/*`: 9 bộ result/snapshots sao chép nguyên byte từ raw runs; `manifest.json` ghi SHA-256 đã đối chiếu.

Không chạy lại các demo SIGKILL/restart F1/F5/F6/F8 trong lượt chỉnh UI này. Bằng chứng demo đã có giữ nguyên tại `../final/`; dashboard cung cấp hướng dẫn và đọc lịch sử demo. Trong lúc dựng image gặp ổ C đầy; đã phục hồi Docker và dựng lại image trước các kiểm tra cuối.
