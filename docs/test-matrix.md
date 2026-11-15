# Ma trận kiểm chứng

**Giao diện hiện tại (16/11/2026):** một trang, hai tab; chọn một mẫu hoặc tự thao tác service. Mẫu F3 đọc video YouTube thật thiếu transcript và báo `NO_TRANSCRIPT`, không chèn lỗi âm thanh. B0 trên UI gửi một yêu cầu trực tiếp mỗi lần bấm. Bảng dưới đây mô tả bộ runner CLI/evidence lịch sử; UI mới và cách kiểm chứng ở [hướng dẫn](dashboard.md).

Mỗi ca có run ID và job IDs riêng. Nhánh thành công dùng phụ đề YouTube và API AI thật. Artifacts tách `real_provider` (llm_invocations) khỏi `injected_faults` (LAB_FAULT_INJECTED); lỗi được chèn không phải phản hồi thật của provider. Các demos chạy tuần tự vì dừng/kill hạ tầng của stack `block8-broker`.

| Ca | Mode | Điều kiện cần chứng minh |
|---|---|---|
| B0 | V0 | 5 requests đồng bộ, HTTP 200, không message ID; lưu latency từng request |
| H0 | V1 | HTTP 202 sau confirm và trước DONE, 1 summary/call/attempt; ACK sau commit |
| H1 | V1 | 20 jobs, cả hai worker có xử lý; publish lại message DONE không tăng calls |
| F1 | V3 | Unacked tại marker trước LLM; SIGKILL thật; CRASHED → redelivered → DONE; 1 call |
| F2 | V2 | Chèn 429 → 429 trước provider; 3 attempts, TTL khoảng 1/3 giây; lần cuối 1 call thật và 1 summary |
| F2_MIXED | V2 | Biến thể bổ sung 429 → 503 → 200; cùng cơ chế retry |
| F3 | V2 | Chèn NO_AUDIO ở đầu vào; 1 attempt, 0 calls; persistent delivery có metadata trong DLQ |
| F4 | V2 | Chèn 503: 4 attempts với 1/3/9 giây, 0 calls thật trước DLQ; gỡ lỗi và replay gọi thật, giữ ID/history và delivery DLQ khác |
| F5 | V3 | SIGKILL sau commit trước ACK; DONE tồn tại; redelivery DUPLICATE; 1 summary/call |
| F6 | V3 | 5 persistent messages sống qua broker restart khi worker dừng; 503 khi broker dừng; kill API sau job commit trước publish tạo orphan QUEUED |
| F7 | V1 | Version 2 hoàn tất trước version 1; current vẫn là version 2 |
| F8 | V3 | SIGKILL sau LLM trước commit; CRASHED → SUCCEEDED; 2 calls, 1 summary |
| NO_TRANSCRIPT | V0/V1/V2/V3 | Chèn Permanent NO_TRANSCRIPT; 1 attempt, 0 calls và không retry; V0 trả lỗi đồng bộ |
| MODE_POLICY | V1/V3 | V1 transient chỉ 1 attempt, không replay; V3 request thường không crash |
| BYOK | Không generation | Ciphertext trong DB; worker reload đúng credential/config; public GET không lộ key; config bất biến |
| UI | Browser | Selector/reload/polling, lỗi, dashboard filters/detail/artifacts và desktop/mobile |
| REAL | V1 | Transcript YouTube thật → LLM thật; chạy riêng có cho phép; key BYOK bị xóa khi DONE |

F2 mặc định khớp chuỗi trên slide; F2_MIXED giữ biến thể 503 trong runner. H1 bao phủ 20 jobs và kiểm tra duplicate ở runner. F6 bao phủ broker-down 503 và khoảng trống commit/publish. UI hiện chọn từng mẫu; F1/F5/F6/F8 dùng nút service độc lập, không chạy cả bộ hoặc yêu cầu terminal.

Retry timing có dung sai cho lập lịch/confirm/DB; runner đo từ finished_at attempt trước đến started_at attempt sau. RabbitMQ Management API có độ trễ thống kê; crash boundary bổ sung snapshot `rabbitmqctl list_queues ... messages_unacknowledged` trực tiếp từ broker. `ACK_SENT` là bằng chứng thao tác ACK phía consumer, kết hợp queue observations; consumer ACK không có ACK-confirm protocol như publisher confirm.

F6 PASS nghĩa là đã chứng minh đúng khoảng hở. Sau test, lab jobs QUEUED không có message được giữ nguyên làm evidence. F8 PASS ghi nhận hai lời gọi API thật, không che bằng UNIQUE(job_id). Bộ tự động mặc định cần tối thiểu 26 lời gọi thật; CLI yêu cầu `--allow-paid`. Evidence mock trước chuyển đổi được giữ nguyên ở các thư mục lịch sử, không đổi nhãn thành real.
