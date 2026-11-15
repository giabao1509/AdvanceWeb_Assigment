# Chuyển bỏ Mock-LLM — 15/11/2026

Bản này dùng provider thật cho bước sinh tóm tắt và phụ đề YouTube thật cho input thành công. Không còn app/service/cổng Mock-LLM. Kết quả mock trước chuyển đổi vẫn là lịch sử, không được đổi nhãn thành real.

Đã kiểm chứng:

- TypeScript, format và 22 unit tests PASS; log cuối tại `unit-final.log`. Có kiểm tra tắt lab/job mock cũ không được rơi vào generation thật.
- BYOK DB: 4 checks PASS, không generation; log tại `offline-suite.log`.
- `contracts.json`: 10 checks PASS, gồm trigger từ chối job mock mới và giới hạn chung giữa hai jobs ở hai runs đồng thời. Chỉ tạo reservation thử trong DB rồi dọn, không gọi provider.
- `messages.json`: 15 checks PASS, audit/snapshot/requeue, không generation.
- `offline-ui.json`: 18 checks PASS. Chỉ kiểm tra UI/wire contract và metadata; request generation trong browser được chặn ở test harness, không phải bằng chứng model trả lời thật.
- `negative-ui.json`: F3 và NO_TRANSCRIPT qua UI, 10 checks PASS, **0 lời gọi provider**. Lỗi đầu vào được chèn có nhãn rõ, test PASS nghĩa là xử lý đúng lỗi vĩnh viễn.
- `runs/*`: hai bộ result/snapshots raw cho negative cases; `manifest.json` ghi SHA-256 đã đối chiếu. `input_source=not_loaded` là đúng vì các case này dừng trước tải phụ đề.
- `infrastructure.log`: 5 services healthy, queue/DLQ về 0, không còn job đang hiển thị sau cleanup.

Chưa chạy smoke generation H0/F2/F4 hay toàn bộ H1/F1–F8 ở phiên bản chuyển đổi vì đang chờ giới hạn số lời gọi có phí. Không kết luận các case này PASS từ kết quả mock lịch sử. Script đã sẵn sàng: `pnpm.cmd exec tsx scripts/real-lab-smoke.ts --allow-paid`, giới hạn mỗi lượt H0/F2/F4 một lời gọi thật.
