# Bộ nộp Block 05 — Nhóm 5

MSSV: **23127006, 23127158, 23127179, 23127207, 23127271**. Họ tên chưa được cung cấp; không tự suy đoán tên từ MSSV.

Tên ZIP: `5-Block05-23127006-23127158-23127179-23127207-23127271.zip`.

## Mở và chạy

Giải nén, vào thư mục gốc của gói, làm theo [README.md](README.md). Chạy `npm.cmd ci --include=dev` rồi `npm.cmd run dev`; setup tự sinh key/secret và dữ liệu giả trong `.local/`. Không cần DB hoặc khóa có sẵn. Dừng dev trước khi cài lại dependency.

Đọc [Report.html](Report.html) offline. Theo yêu cầu, báo cáo không có mục 8–9; bảng đối chiếu sản phẩm nộp nằm tại file này.

## Đối chiếu yêu cầu

| Sản phẩm | File / thư mục |
| --- | --- |
| Hướng dẫn sinh khóa, chạy ba app và attacks | README.md, scripts/setup.ts, scripts/run.ts |
| Plan và quyết định với agent | Plan.md, UI-PLAN.md |
| Source, library và version | apps/, shared/, scripts/, public/, package.json, package-lock.json |
| Endpoint → kiểm tra → lỗi → tấn công | docs/AS_CHECKLIST.md |
| Output attacks baseline/secure | evidence/cli-current/ — stdout thực của CLI, 9 case mỗi mode |
| Redirect liên kết ví, đã che credential | evidence/2026-10-29T16-02-15-817Z/*/link-trace.json |
| Job sau exp, session và counter | evidence/2026-10-29T16-02-15-817Z/*/offline-job.json |
| Bảng grant từ AS | evidence/2026-10-29T16-02-15-817Z/*/grants.json |
| Policy revoke và access token còn hạn | docs/REVOCATION_POLICY.md, */consent-revocation.json trong run trên |
| Trade-off và giới hạn production | docs/TRADEOFFS.md, Report.md mục 3–6 |
| Browser hai mode | evidence/ui-product/result.json và ảnh desktop/mobile |

## Cách đọc evidence

- Mốc `started_at`, `recorded_at`, `observed_at` ISO có hậu tố Z là UTC; `exp` là Unix seconds. Đây là thời gian ghi nhận thật khi chạy, không được bổ sung ngược vào output cũ.
- `CODE_*`, `AT_*`, `RT_*` là nhãn HMAC theo mode, không phải credential; cùng nhãn trong một mode/run liên kết các bước dùng cùng giá trị. Raw code/token/verifier/state được thay bằng `[REDACTED]` kèm nhãn. Không đối chiếu nhãn giữa các run có khóa khác nhau.
- `link-trace.json` ghi lần liên kết riêng, có login/consent/redirect/callback/token exchange. Nhãn code được kiểm tra nhất quán giữa consent, callback và token request.
- `offline-job.json` có exp, trace refresh/charge, audit events có thời gian và counter trước/sau; active Taxi sessions bằng 0 khi job chạy.
- Manifest của từng run chứa trạng thái, phiên bản, source/artifact SHA-256. `SUBMISSION_MANIFEST.json` đối chiếu toàn bộ file có trong gói.

## Giới hạn lịch sử phải giữ trung thực

Baseline/secure là **hai policy được tái hiện từ code hiện tại**, không phải output gốc được lưu trước khi harden. Repo có Plan nhưng Git ghi Plan cùng source trong commit triển khai; không có commit Plan riêng chứng minh thứ tự trước code. Không tạo commit lùi ngày hoặc giả thời gian để bù hai hạn chế này. Xem [docs/PROVENANCE.md](docs/PROVENANCE.md).

Gói không chứa `.git/`, `.local/`, `.vscode/`, `node_modules/`, DB, `.env`, private key, client secret, token vault hoặc session cookie thô. Các tài khoản/mật khẩu mẫu trong hướng dẫn là dữ liệu giả có chủ đích. Evidence lỗi/cũ đã đưa ra khỏi bộ nộp; bản sao phục hồi chỉ lưu local, không nằm trong ZIP.
