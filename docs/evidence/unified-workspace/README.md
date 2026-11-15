# Một trang, hai tab và service controls độc lập — 16/11/2026

Giao diện mới ở `/`: **Tóm tắt video**, **Demo & messages**. Không có phần Mong đợi, nút chạy cả bộ, lưu thủ công hoặc bộ điều khiển demo theo bước. Người dùng gửi yêu cầu và tự chọn nút dừng/khởi động từng service. Gateway vẫn phục vụ trang/lịch sử khi API dừng hẳn; khởi động chỉ xảy ra khi có lệnh riêng.

Các kiểm chứng thực tế:

- CUSTOM/H0/F2 hoàn tất bằng API thật ở lượt đầu, 3 lời gọi. F3 đọc YouTube thật, dừng một lượt vì không có transcript và không gọi AI. Kiểm tra HTTP của thao tác retry F3 ban đầu nhận 403 do proxy thay vì 409 permanent-policy; artifact FAIL được giữ tại `initial-failure/normal.json`. Đã sửa quyền chuyển tiếp nội bộ, kiểm tra local-origin và chống giả header. Đây không phải lỗi phân loại transcript hoặc một lần retry/generation thành công.
- `normal.json`: F3/F4/B0/F7/H1 PASS, 28 checks, 24 lời gọi thành công. F4 chỉ replay khi bấm riêng, B0 direct không broker, F7 giữ phiên bản mới nhất, H1 có 20 yêu cầu thật. F3 vẫn là NO_TRANSCRIPT, một attempt, không retry và 0 calls.
- `manual.json`: F1/F5/F8/F6 PASS, 23 checks, 9 lời gọi thật. Bấm các nút service độc lập; kiểm tra cả hai worker vẫn dừng, API vẫn dừng, trang/lịch sử vẫn mở và không tự publish orphan sau khi bật API. 5 message F6 sống qua broker restart; 2 orphan giữ nguyên.
- `provider-audit.json`: tổng 36 invocation ở 15 lần chạy UI, tất cả HTTP 200/SUCCEEDED. Không đếm lỗi chèn F2/F4 vào lời gọi AI. F3 có 0 injected faults; `inputs.json` ghi metadata nguồn thật: video có audio stream nhưng không captions, nên không thể dùng lỗi NO_AUDIO.
- `checks.log`, `api.json`, `controls.json`, `ui.json`: TypeScript, 47 unit, 4 BYOK, 10 contract, 15 message audit, 13 monitor, 10 workspace API, 9 service controls và 11 UI checks PASS. Bộ mặc định không gọi YouTube/AI. Service-control check dừng API thật và chứng minh GET trang/lịch sử vẫn dùng được; chỉ một lệnh start riêng mới bật API.

Sau kiểm chứng đã lấy 2 delivery lỗi khỏi DLQ, giữ nguyên DB history, summary và orphan. `clean-state.json` ghi fingerprints 15 lần chạy được bảo toàn, 2 orphan vẫn QUEUED/published_at=null, các queue ready=0/unacked=0. Số liệu RabbitMQ Management có độ trễ: kiểm tra ngay sau ACK còn thấy số cũ; lần đọc sau xác nhận tất cả bằng 0.

`runs/` là dữ liệu từng lần chạy từ API đọc lịch sử, không phải kịch bản gán sẵn kết quả. `service-actions.json` ghi lệnh thật và trạng thái container. `screenshots/final-*` chụp lại giao diện cuối từ lịch sử, không phát sinh generation. `manifest.json` có SHA-256 của các file sao chép byte-for-byte từ nguồn. Evidence các phiên bản trước được giữ nguyên.
