# Demo từng bước bằng UI — 16/11/2026

Chọn B0/F1/F5/F6/F8 trên dashboard, bấm **Bắt đầu demo** rồi bấm từng thao tác. Người trình diễn không cần chạy test hoặc lệnh Docker. Backend dùng bộ điều khiển riêng với thao tác cố định; mỗi bước chờ người dùng và ghi nhận dữ liệu thật. Các script browser trong bộ bằng chứng chỉ là công cụ kiểm chứng các nút UI, không được ứng dụng gọi khi trình diễn.

Kết quả thực thi mới:

| Ca | Thao tác đã kiểm chứng | Lời gọi AI thật |
| --- | --- | ---: |
| B0 | Bấm gửi 5 yêu cầu trực tiếp; mỗi yêu cầu chờ đến lúc có tóm tắt. | 5 |
| F1 | Giữ trước lời gọi AI, SIGKILL worker 1, bật worker 2 để nhận lại. | 1 |
| F5 | Giữ sau commit trước ACK, SIGKILL rồi nhận lại mà không gọi AI thêm. | 1 |
| F8 | Giữ sau AI trước commit, SIGKILL rồi xử lý lại; một summary. | 2 |
| F6 | Giữ 5 message qua broker restart, hoàn tất 5 jobs, API kill/restart và giữ 2 orphan. | 5 |

Tất cả báo cáo nguồn `interactive_demo` PASS. Tổng 14 invocation, đều HTTP 200 và SUCCEEDED; xem `provider-audit.json`. F1 13 checks và các ca còn lại 52 checks, tổng 65 checks browser PASS; dữ liệu chi tiết ở `F1-ui.json`, `other-demos-ui.json`, `runs/` và `screenshots/`.

Kiểm tra không generation: TypeScript/Prettier, 40 unit, 4 BYOK, 10 contract, 15 message audit, 13 monitor API, 14 quyền/khôi phục demo, 18 UI offline và 37 kiểm tra hiển thị lịch sử. Kiểm tra mobile 8 checks: mở phiên không gửi job, refresh giữ cấu hình/tiến độ, khôi phục không thực hiện bước demo hoặc gọi test tự động. Xem `checks.log`, `demo-access.json`, `mobile-recovery.json`, `offline-ui.json`, `history-ui.json`.

Phạm vi khôi phục có chủ đích: refresh không lặp thao tác; operator restart giữa thao tác đánh dấu gián đoạn và yêu cầu khôi phục. Nút khôi phục khởi động lại thành phần; các công việc đã gửi có thể tiếp tục xử lý trong giới hạn AI đã chọn. Không tuyên bố rollback lời gọi AI hay tự gửi lại các orphan của F6.

Một lần chạy UI offline trùng thời gian demo đã gặp thông báo khóa lab thay vì lỗi URL; bộ tuần tự sau đó PASS. Trình kiểm tra mobile ban đầu chọn nút refresh thuộc panel đang ẩn; đã sửa để chờ cập nhật và lần sau PASS. Không có lần gọi provider bổ sung trong hai kiểm tra này.

Cuối lượt kiểm chứng đã lưu hoạt động qua UI và dọn trạng thái hiển thị, giữ nguyên jobs/summaries/orphan/evidence. `clean-state.json` ghi 0 message hiện tại, 5 queue ready=0/unacked=0, 6 dịch vụ healthy. `manifest.json` có SHA-256 của các file được sao chép để đối chiếu với bản nguồn.
