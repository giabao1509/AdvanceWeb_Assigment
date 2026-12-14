# Bản chốt Block 05 — Nhóm 5

MSSV: 23127006, 23127158, 23127179, 23127207, 23127271.

- Source hiện tại: ba app, supervisor hai mode, báo giá 10 phút, liên kết ví một lần, đồng bộ revoke, chống trùng tài khoản/điểm/ngày giờ, reset mode có xác nhận.
- Typecheck, API/pricing/migration/booking-identity/availability và UI hai mode PASS. Các kiểm thử dùng DB/cổng riêng, không reset dữ liệu tương tác.
- Evidence `2026-10-29T16-02-15-817Z` PASS với TTL thật, link trace có thời gian/nhãn CODE/AT/RT, job với session=0 và counter tăng một, grants/revoke/concurrency; secret scan PASS.
- CLI stdout thực PASS 9 baseline + 9 secure cases, có command/exit/time/hash trong `evidence/cli-current/manifest.json`.
- Report.md/Report.html đã bỏ mục 8–9 theo yêu cầu, giữ STT nhóm và MSSV; hướng dẫn nộp ở SUBMISSION.md. Report có 19 sơ đồ SVG nhúng, đọc offline.
- Evidence cũ đã chuyển ra `.local/submission-archive-20261029/`, không nằm trong bộ nộp. Không xóa hoặc tạo lại lịch sử Git; không commit/push trong phiên này.
- Giới hạn phải giữ: không có output gốc trước hardening hoặc commit Plan riêng trước code. Baseline tái hiện được ghi rõ; xem docs/PROVENANCE.md. Không tuyên bố production/HA/power-loss hoặc nghiệm thu giảng viên.

Trạng thái kiểm tra ZIP/giải nén và SHA-256 được ghi trong bước đóng gói cuối.
