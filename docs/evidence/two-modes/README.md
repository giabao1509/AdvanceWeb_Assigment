# Kiểm chứng hai chế độ xử lý

- `validation.log`: một lượt `pnpm test:all` đạt, gồm 54 unit, 7 Python, broker/DB thật với fixture có nhãn, API và UI. Không generation trong bộ mặc định.
- `broker-policy.json`: 9 điều kiện về 429/503, deadlock PostgreSQL thật, lỗi vĩnh viễn, message thiếu job_id, duplicate, SYNC, publish chưa xác nhận và worker mất quyền xử lý. Vhost/fixture đã dọn.
- `normal.json`: kiểm chứng UI gọi provider thật cho B0/F2/F4/F7/H1/F3/V9/INVALID_MESSAGE/DEADLOCK/DUPLICATE; 27 lời gọi thực tế. Lỗi F2/F4 được chèn trước provider và ghi rõ.
- `manual.json`: 23 kiểm tra thao tác UI với F1/F5/F8/F6, 9 lời gọi thật. Dừng/bật service thật; API dừng vẫn xem được trang. Hai orphan chưa publish được giữ để chụp bằng chứng rồi mới dọn.
- `initial-real-check.json`: giữ nguyên lượt đầu bị lỗi harness ở kiểm tra lịch sử H0; CUSTOM và H0 đã hoàn thành với 2 lời gọi. Đã sửa chờ DOM của harness; không che lỗi ban đầu.
- `provider-audit.json`: đối chiếu DB trước khi dọn — 18 lần chạy, 41 jobs, 37 summaries và 38 lời gọi AI, đều SUCCEEDED/HTTP 200. Hai job còn lại là orphan của F6; F3/V9 dừng vĩnh viễn.
- `cleanup.json`: xác nhận chỉ có dữ liệu kiểm chứng của agent; đã dọn DB/message, giữ `.env` nguyên vẹn và evidence.
- `final-state.json` và `clean-*`: kiểm tra sau khi dọn và khởi động bản cuối — 5 queue trống, 6 services healthy, 0 job/lịch sử, hai lựa chọn SYNC/QUEUE và không POST khi xem trang.
- `versions.json` và ảnh `versions-*`: fixture offline có nhãn để kiểm tra bản mới nhất, ngày giờ, lựa chọn bản cũ, refresh không mutation và mobile.
- `current-*`: giao diện cuối đọc lại các lần chạy thật trước khi dọn. Việc chụp ảnh không gửi job hay gọi AI.
- `F*-held.png`, `F6-api-stopped.png`: các điểm dừng trong demo thật. Ảnh không thay thế kết quả audit trong JSON.

Sau lượt test:all, các tinh chỉnh câu diễn giải được kiểm tra lại bằng unit/workspace/versions/UI. Bổ sung giữ lại lỗi gốc khi replay chưa được xác nhận đã qua TypeScript và core contracts. Không tuyên bố đã tạo được mọi lỗi hạ tầng có thể xảy ra, hoặc LLM exactly-once.
