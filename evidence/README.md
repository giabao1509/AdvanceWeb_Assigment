# Evidence được chọn cho bộ nộp

- `2026-10-29T16-02-15-817Z/`: run PASS trên source cuối, redirect link riêng, happy path, attacks, code expiry, job sau logout, grants, revoke và concurrency. Manifest giữ hash source/artifact và secret scan.
- `cli-current/`: stdout thực của `scripts/attacks.ts --target baseline|secure --all`, 9 case mỗi mode, có metadata lệnh/thời gian/exit code/hash. Baseline là policy tái hiện.
- `ui-product/`: browser result PASS và ảnh desktop/mobile, revoke/relink/reset; không chứa DevTools/HAR hoặc cookie thô.

`recorded_at`/`started_at` là ISO UTC (Z), `exp` là Unix seconds. Nhãn CODE/AT/RT là tham chiếu HMAC, credential vẫn được che bằng [REDACTED]. Run khác có thể dùng khóa khác nên không so nhãn giữa các run. Output cũ/lỗi không nằm trong gói. Không sửa manifest để làm khớp dữ liệu sau khi chạy.
