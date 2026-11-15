# Ma trận kiểm chứng

Runtime có SYNC và QUEUE. Chỉ QUEUE có broker retry/DLQ. Chính sách chung: tối đa 4 lượt, các lần retry chờ 1/3/9 giây. Retry-After không đổi lịch.

| Quy tắc | Kết quả cần chứng minh |
| --- | --- |
| LLM 429 vượt request/phút | Transient → Retry Queue; thành công thì dừng sớm; hết lượt → DLQ với RETRIES_EXHAUSTED. |
| V9 không audio | Permanent NO_AUDIO → DLQ ngay, một lượt, không gọi AI. |
| PostgreSQL deadlock | SQLSTATE 40P01 thật, rollback → Retry Queue. |
| Message thiếu job_id | DLQ có publisher confirm, audit riêng, không retry hoặc tạo job giả. |
| Job DONE nhận lại message | DUPLICATE + ACK, một summary giữ nguyên, không thêm lời gọi AI. |
| LLM 503 | Transient → Retry Queue; giới hạn và thứ tự như 429. |

## Bộ mặc định không generation

pnpm test:all gồm TypeScript, unit, 7 Python extractor tests, canonical-cache contract, broker-policy, BYOK, core/API/audit/monitor/workspace, kiểm tra phiên bản bằng browser, service controls và UI.

Broker-policy dùng PostgreSQL/RabbitMQ thật trong vhost riêng. Fault 429/503 có nhãn được chèn trước provider; mapping lỗi SDK được kiểm tra riêng. Deadlock được PostgreSQL phát sinh thật. Summary DONE của duplicate là fixture offline có nhãn. Không có dịch vụ Mock-LLM trong ứng dụng.

Các kiểm tra bổ sung: bàn giao retry khi broker mất kết nối, bảo toàn original delivery, worker mất lease không ghi đè owner mới, chỉ một summary cuối cùng, trước/sau replay và tự chọn bản cao nhất dù bản cũ hoàn thành muộn. Fixtures/vhost được dọn sau kiểm tra.

## Kiểm chứng thật có chủ đích

- pnpm test:workspace:real --allow-paid: nhập link bình thường và từng mẫu; bước thành công gọi provider thật.
- pnpm demo:verify-ui --allow-paid: bấm nút UI để kill/start container thật ở F1/F5/F8/F6.
- H1 gửi 20 yêu cầu nên có ít nhất 20 lời gọi AI; retry lỗi thật có thể tăng số calls.
- F2 chèn 429/429, F4 chèn 503; các bước này không gọi provider. Sau khi gỡ lỗi, replay phải do người dùng bấm.
- F3 đọc video YouTube thật; V9 là fixture không âm thanh riêng biệt.
- Không kết luận PASS chỉ từ 202, job DONE hoặc bộ đếm queue. Phải đối chiếu DB, attempts, events và lời gọi thật.

Bộ kiểm chứng hạ tầng cần chạy tuần tự. Các thư mục evidence cũ giữ nguyên, không được dùng để tuyên bố hành vi runtime mới nếu chưa chạy lại.
