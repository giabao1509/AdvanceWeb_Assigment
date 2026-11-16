# Tiến độ triển khai Block 8

Nguồn yêu cầu: `plan.md`. Chỉ đánh PASS sau khi chạy kiểm chứng thật.

## Cải thiện report theo PLAN_CAI_THIEN_REPORT.md (16/11/2026)

- Hoàn tất biên tập P0/P1/P2: khung đọc/thuật ngữ, bảng SYNC/QUEUE trước sơ đồ, luồng chính và bảng nhánh lỗi, ví dụ J001, bảng chọn case, hướng dẫn thao tác–quan sát–giới hạn, nhóm API và tách ba phần kiểm chứng.
- Mục 7 giữ 9 quyết định và bốn nhãn, giảm từ 2287 xuống 1408 từ theo cách đếm khoảng trắng. Phân biệt bàn giao retry/DLQ đã lưu với khoảng trống publish đầu tiên F6-B; một summary với một lời gọi AI. Không bổ sung hành vi runtime hoặc phương án tương lai vào phần tính năng hiện có.
- Đối chiếu với bản trước: đủ 18 endpoint, 3 lệnh kiểm chứng và 5 hình. Kiểm tra HTML có 13 điều kiện PASS khi xuất preview, gồm nội dung, số bước F4 1–5, mục lục, mobile và offline. Đã render/duyệt 18 trang A4; không chữ vượt vùng in, đủ route, không trang chỉ có footer. Bảng ngắn và từng quyết định được giữ liền; vùng ảnh F4 được phóng trong bố cục HTML, ảnh nguồn giữ nguyên.
- Kết quả local: test-results/docs/result.json và print-review.json; preview kiểm tra ở tmp/pdfs/. Không gọi AI hoặc thay dữ liệu/hạ tầng ứng dụng trong đợt biên tập này. Công cụ graph không kết nối được; cơ chế ACK/claim/handoff/replay được đối chiếu trực tiếp từ source.

## Tài liệu giới thiệu và hướng dẫn demo (16/11/2026)

- Viết lại README để cài đặt, cấu hình API, khởi động, sử dụng và xử lý lỗi thường gặp. Thêm Report.md/Report.html: bài toán, kiến trúc, main flow/alternative flow, dữ liệu UI, từng case tự động và thao tác tay, API chính cùng các quyết định/đánh đổi.
- HTML nhúng 3 sơ đồ SVG và 2 ảnh UI lấy từ bằng chứng thật, có mục lục, xem lớn, mobile và chế độ in. Markdown là nội dung gốc; script render dùng Python standard library, hash chuẩn hóa xuống dòng để đồng bộ trên Windows.
- `node scripts/check-report.mjs`: 11 checks PASS về nội dung/bảng/API, link và ảnh, sơ đồ không tràn chữ, mục lục, xem lớn, mobile 390px, chế độ in, không lỗi browser hoặc request mạng ngoài. Đã xem trực tiếp ảnh desktop/mobile và sơ đồ. Kết quả local ở test-results/docs/result.json. Không gọi AI hoặc thao tác hạ tầng ứng dụng trong đợt viết tài liệu.

## Hiện tại — hai chế độ và dữ liệu từng lần chạy (16/11/2026)

- Chỉ còn SYNC/QUEUE cho yêu cầu mới, mặc định QUEUE. SYNC gặp lỗi lưu FAILED, không dùng broker/DLQ. Bỏ queue retry YouTube riêng và cooldown dài; còn 5 queue. Lỗi tạm thời dùng chung lịch 1/3/9 giây, tối đa 4 lượt mỗi chu kỳ; Retry-After chỉ ghi chẩn đoán. DLQ phân biệt PERMANENT_ERROR với RETRIES_EXHAUSTED, giữ đúng lỗi gốc.
- 429/503 và PostgreSQL 40P01 được retry. NO_TRANSCRIPT, fixture V9 không âm thanh và message thiếu job_id vào DLQ ngay. Message sai cấu trúc có confirmed publish và audit riêng. Job DONE nhận lại message ghi DUPLICATE/ACK, không thêm LLM call hoặc summary. Pending handoff phục hồi publish chưa xác nhận; worker mất lease không được ghi đè quyết định của chủ mới. UNIQUE(job_id), transaction và lease bảo vệ summary, không bảo đảm LLM chỉ bị gọi đúng một lần khi crash trước commit.
- Hai tab và header chung được giữ gọn. Phần dữ liệu đóng/mở cho biết job/summary, từng lượt xử lý và quyết định retry/DLQ, AI calls thật, snapshot DB trước/sau replay. Kết quả mặc định chọn bản cao nhất đã hoàn thành; các bản có ngày giờ tạo/hoàn thành và thời gian chờ. Người dùng chọn bản cũ rồi có thể quay về bản mới nhất, kể cả khi bản đó thuộc lần chạy khác. Refresh chỉ đọc.
- `pnpm test:all` PASS: TypeScript, 54 unit, 7 Python, 4 hợp đồng YouTube, 9 broker policy, 4 BYOK, 10 core contracts, 15 message API, 13 monitor, 14 workspace, 6 phiên bản, 9 service controls và 23 UI checks. PostgreSQL/RabbitMQ thật; fixture offline có nhãn, không generation trong bộ mặc định. Sau đó câu diễn giải được tinh chỉnh và unit/workspace/versions/UI chạy lại PASS; giữ lỗi gốc khi replay chưa confirm được kiểm tra TypeScript/core contracts. Prettier và diff check đạt.
- Provider thật: 18 lần chạy, 41 jobs, 37 summaries, 38 invocation đều SUCCEEDED/HTTP 200. Bộ thường/mẫu đạt 27 calls; demo UI dừng/bật service thật F1/F5/F8/F6 đạt 23 checks với 9 calls. Lượt đầu CUSTOM/H0 dùng 2 calls và thất bại ở kiểm tra DOM lịch sử của harness, không phải xử lý AI; giữ artifact gốc, sửa harness chờ DOM và kiểm tra lại UI đạt. F3 thực tế NO_TRANSCRIPT; V9 là fixture được ghi rõ, không gán lỗi audio cho video thật.
- Đã reset lịch sử cũ theo cho phép. Sau kiểm chứng, đối chiếu toàn bộ dữ liệu chỉ thuộc 18 lần chạy của agent rồi dọn 41 jobs/37 summaries/38 calls cùng lịch sử và broker message; giữ evidence và `.env` nguyên vẹn. Giao cuối: 0 jobs/runs/summaries/calls; 5 queue ready=0/unacked=0; 6 services healthy. Seed video vẫn sẵn sàng, refresh không tạo mutation.
- Evidence hiện tại: `docs/evidence/two-modes/`. Tài liệu hiện hành: README, plan và docs/dashboard, message-viewer, test-matrix, youtube-errors, providers. Các mục dưới là lịch sử triển khai, không mô tả runtime hiện tại.

## Lịch sử trước khi gộp chế độ

- [x] V0: nền tảng PostgreSQL/Fastify/mock, baseline 5 requests. B0 PASS, HTTP 200, không message broker; trung bình 255.06 ms (mock delay 200 ms), 8 unit tests và TypeScript pass.
- [x] V1: broker confirm, 2 workers, ACK sau commit, claim/lease, idempotency, highest DONE version; H0/H1/F7 PASS. Khi tạo tag V1, real smoke còn chờ cấu hình; gate real-path đã đóng ở bản cuối V3 qua River Responses.
- [x] V2: retry, DLQ/replay, F2/F3/F4 PASS. NO_TRANSCRIPT regression PASS trên V1/V2/V3: mỗi job 1 permanent attempt, 0 LLM calls, không retry. Theo điều chỉnh 14/11: không ASR fallback. Replay đã kiểm chứng giữ ID/history và bảo toàn delivery DLQ khác.
- [x] V3: kill/restart thật F1/F5/F6/F8 PASS; dashboard evidence độc lập; regression cuối `pnpm test:all` PASS. Cả 10 ca H0/H1/F1–F8 và 2 ca bổ sung đều PASS, tổng 49 assertions từ runner.
- [x] Smoke transcript YouTube + LLM thật: River Responses / DeepSeek-V4.1-Flash, job DONE; 77 cues, 1 call (1328 input / 391 output tokens), credential BYOK đã xóa. Lần trước dùng sai provider/model được lưu FAIL, không che kết quả.
- [x] Mở rộng theo người dùng: server default + BYOK per job, Responses/Chat Completions adapters; 19 unit tests, 4 DB BYOK checks, 20 UI checks và 8 contract checks PASS. River Responses đã được kiểm chứng trực tiếp; Chat Completions đã được kiểm chứng wire adapter offline, chưa gọi có phí ở các provider khác.
- [x] Khởi động bản giao bằng `pnpm docker:up`: 6 services healthy; startup PowerShell parse PASS, env setup bảo toàn key. Format/TypeScript PASS; dependency audit 0 advisory.
- [x] Evidence export ở `docs/evidence/final`: 12 bộ result/snapshots được đối chiếu SHA-256 với raw runs, 0 sai khác; có screenshots, log full suite và audit. B0 cuối: 5 requests, trung bình 236.55 ms với mock delay 200 ms.

Các giới hạn được giữ có chủ đích: F6 orphan QUEUED không tự republish, F8 có thể gọi LLM trùng trước commit; không outbox/exactly-once. API key riêng giữ mã hóa tối đa 24 giờ và bị xóa sau DONE. Không có transcript là permanent ở cả V0–V3; không có ASR fallback.

Git commit/tag cục bộ đã được người dùng cho phép; không push.

## Chuyển các case sang API thật — 15/11/2026

- Đã gỡ app/service/script/dependency workspace của Mock-LLM và cổng 4001. Stack mới có 5 services; worker không còn nhánh tạo câu trả lời mock. Job mới bắt buộc `provider_mode=real`; job mock cũ chỉ là lịch sử, không tự biến thành lời gọi có phí.
- Case thành công lấy phụ đề YouTube và gọi provider mặc định thật. Dashboard cho chọn URL video và ngân sách gọi chung; CLI generation yêu cầu `--allow-paid`. Bộ 8 case tối thiểu 26 lời gọi thành công với video ngắn.
- F2/F4 dùng lỗi được chèn trước provider; F3/NO_TRANSCRIPT dùng lỗi đầu vào được chèn. Events và số lần gọi thật được ghi riêng, không gắn nhãn phản hồi giả là phản hồi provider. F7 dùng barrier chờ bản mới commit rồi cho bản cũ tiếp tục, vẫn gọi provider thật cho cả hai bản.
- Giới hạn gọi chung dùng advisory transaction lock; contract đã kiểm tra hai job ở hai run cùng execution chỉ lấy được một reservation khi ngân sách bằng 1. Failure dừng các case tiếp theo; refresh không phát sinh generation.
- Đã kiểm chứng offline: TypeScript, format, 22 unit tests, 4 BYOK checks, 10 contract checks (gồm trigger chặn mock mới), 15 message API checks và 18 UI checks PASS, không generation. Unit bổ sung bảo đảm tắt lab và job mock cũ không rơi vào generation thật.
- F3 và NO_TRANSCRIPT đã chạy qua UI ở pipeline mới: 10 kiểm tra smoke PASS, 0 lời gọi provider, dọn queue/DLQ sau test. Snapshot trước khi được cấp quyền chạy có phí nằm tại `docs/evidence/real-provider-transition/`.

## Nghiệm thu toàn bộ case bằng API thật — 15/11/2026

- Người dùng cho phép chạy toàn bộ case có phí và chấp nhận chèn lỗi có nhãn trước provider. Bộ 8 case qua UI cùng F2_MIXED đã PASS; 27 kiểm tra UI end-to-end PASS. H1 có đủ 20 jobs DONE ở cả hai worker, duplicate không thêm lời gọi.
- F1/F5/F6/F8 SIGKILL/restart thật đều PASS. F8 có 2 lời gọi thật và 1 summary; F6 giữ 2 orphan jobs không tự publish. B0 V0: 5 yêu cầu đồng bộ thật PASS, trung bình 3576.28 ms.
- Tổng 13 case runner PASS với 54 assertions. Bộ đạt có 44 invocation records: 41 thành công, 3 phản hồi 429 thật trong F6 được retry thành công. Các lỗi chèn F2/F4 ghi riêng, không tính thành lời gọi provider.
- Lượt đầu H0 PASS, H1 chỉ 19/20 DONE: một job có transcript nhưng lỗi trước khi có invocation record. Giữ nguyên FAIL và raw evidence tại `real-provider-suite/initial-failure/`; log cũ không đủ kết luận nguyên nhân chính xác. Sau bổ sung chẩn đoán an toàn và phân loại DNS/SDK connection errors, lượt sau đạt toàn bộ case. Lượt đầu có thêm 20 invocations thành công; tổng hai lượt là 64 records, gồm 61 thành công và 3 phản hồi 429.
- Kiểm tra cuối: TypeScript/format, 29 unit tests, 4 BYOK DB checks, 10 contract checks, 15 message API checks và 18 UI offline checks PASS. Không generation trong các kiểm tra offline.
- Đã dọn dữ liệu qua UI: dọn sau suite UI, rồi archive 15 jobs của baseline/demos (giữ nguyên trạng thái và 2 orphan jobs). Tất cả queue/DLQ ready=0, unacked=0; 5 services healthy, dashboard sẵn sàng cho lượt mới.
- Bằng chứng tại `docs/evidence/real-provider-suite/`: 31 raw artifacts đã đối chiếu SHA-256, provider audit, log, ảnh và kết quả cleanup. Các bộ evidence cũ giữ nguyên.

## Bổ sung UI 14/11/2026

- Giữ chung dữ liệu, thêm message audit có Run/Message/Job ID, timestamps GMT+7, bộ lọc thời gian và phân trang; không tạo môi trường riêng hay xóa lịch sử.
- Thêm snapshot broker thủ công, ready-only, auth token, giới hạn queue/count và chặn queue đang có consumer; đọc rồi requeue, UI nêu rõ ảnh hưởng redelivery/thứ tự.
- Đưa selector mode của trang tóm tắt và filter version của dashboard lên header; giữ semantics per-job/read-only tương ứng.
- Kiểm chứng API message viewer: 15 checks PASS; UI 27 checks PASS (gồm menu mobile/Escape/focus); 8 contract checks PASS. TypeScript, format và 19 unit tests PASS. Không gọi LLM có phí. Evidence mới tại `docs/evidence/message-viewer/`; evidence tại tag V3 giữ nguyên.

## Dashboard dễ theo dõi và chạy tự động

- Đưa tiến độ và nút chạy 8 case tự động lên trước; danh sách case đọc từ catalog chung, kết quả từ runner thật. Thu gọn bảng kỹ thuật, giữ ID/timestamp và history.
- Lưu execution trong PostgreSQL, chặn chạy/dọn chồng nhau; refresh chỉ quan sát. Demos kill/restart vẫn có lệnh terminal và bằng chứng riêng.
- F2 mặc định 429 → 429 → 200; F2_MIXED giữ 429 → 503 → 200.
- Có thao tác dọn DLQ theo message đã terminal, ghi archive trước ACK, chuyển jobs cũ vào lịch sử nhưng giữ summaries và orphan jobs.
- Trong kiểm thử gặp ổ C đầy làm Docker Desktop dừng và image có file rỗng; đã chuyển cache Chromium sang ổ E bằng junction giữ đường dẫn cũ, dựng lại dependency/source và bổ sung bước kiểm tra file không rỗng trong Dockerfile. Stack đã phục hồi, 6 services healthy.
- Nghiệm thu: 8 case tự động PASS với 27 assertions, F2_MIXED PASS với 4 assertions; 27 checks luồng dashboard mới, 27 UI regression, 15 message API, 8 contract và 19 unit tests PASS. TypeScript/format PASS, không gọi LLM có phí.
- Dọn dữ liệu qua UI sau kiểm thử: lượt đầu lấy 29 message DLQ và archive 209 jobs; lượt kiểm tra cuối lấy thêm 5 message và archive 33 jobs. RabbitMQ xác nhận trực tiếp cả 5 queue có ready=0, unacked=0; dashboard sạch. Giữ 6 real DONE, 1 real DEAD_LETTERED và 4 mock orphan QUEUED, không xóa summaries hoặc evidence.
- Evidence tại `docs/evidence/dashboard/`: kết quả, execution, cleanup, screenshots desktop/mobile và 9 bộ result/snapshots đối chiếu SHA-256. Các bộ evidence cũ giữ nguyên.

## Thiết kế lại dashboard để đọc message — 15/11/2026

- Thay layout cũ bằng ba vùng: ca kiểm thử, bảng message, mong đợi/diễn biến; trắng/xám và xanh dương, mobile chuyển tab. Tên video, trạng thái tự nhiên và timestamp là thông tin chính; mã/JSON chỉ mở khi cần. Bỏ snapshot/token khỏi giao diện thường, giữ API nội bộ.
- Thêm API trình bày dùng dữ liệu DB/events/calls và assertions thật. Có thể xem mong đợi trước khi chạy; không suy ra PASS từ job DONE hoặc báo cáo thiếu điều kiện. F3/NO_TRANSCRIPT vẫn có thể đạt dù công việc lỗi vĩnh viễn. Sắp xếp sự kiện giữ độ chính xác mili giây.
- Lọc ca/lần chạy/tên video/trạng thái, giữ lựa chọn qua refresh, polling không chạy lại thao tác. Lưu riêng một lần chạy không lấy delivery của lần khác khỏi DLQ. Chỉ cho gửi lại lỗi tạm thời V2/V3 đủ điều kiện, giữ giới hạn gọi và lịch sử; lỗi phụ đề không retry.
- TypeScript/Prettier, 38 unit, 4 BYOK, 10 contract, 15 message API, 13 monitor API và 18 UI offline checks PASS. Xem lại lịch sử thật bằng UI: 37 checks PASS trên desktop/mobile; không generation.
- Chạy mới H0/F2/F4 qua UI: 15 checks PASS, 3 lời gọi River thật HTTP 200. F3/NO_TRANSCRIPT: 11 checks PASS, 0 lời gọi. Không chạy lại H1 hoặc kill/restart vì lượt này sửa dashboard; giữ và kiểm tra cách hiển thị evidence thật trước đó.
- Đã dọn message qua UI, giữ toàn bộ kết quả/lịch sử/orphan. 0 message hiện tại; cả 5 queue ready=0, unacked=0 và 5 dịch vụ healthy. Evidence riêng tại `docs/evidence/human-dashboard/`; bộ trước giữ nguyên.

## Trình diễn từng bước ngay trên UI — 16/11/2026

- B0/F1/F5/F8/F6 có nút **Bắt đầu demo** và nút riêng cho từng thao tác. UI không gọi `tests/demos.ts`, không tự chạy sang bước tiếp theo. Hướng dẫn chuyển từ lệnh test sang hành động gửi yêu cầu, dừng/khôi phục thành phần và điều cần quan sát.
- Thêm bộ điều khiển độc lập trong mạng Docker, chỉ điều khiển bốn service cố định của project lab; không mở cổng ra host, không nhận shell/arguments tùy ý hoặc API key provider. F6 dừng/khởi động được API thật mà vẫn giữ tiến độ trong PostgreSQL.
- Một demo giữ khóa hạ tầng cả khi đang chờ thao tác. Mở phiên chưa gửi job; mỗi bước được claim theo số thứ tự để chặn thao tác trùng/sai lượt. Refresh chỉ đọc. Có nút khôi phục và dừng demo, giữ message/jobs/orphan và lịch sử. Lỗi công việc vĩnh viễn được báo ngay, không chờ retry.
- Đã bấm UI kiểm chứng cả 5 demo: 65 checks PASS. B0 có 5 lời gọi; F1 1; F5 1; F8 2; F6 5 — tổng 14 invocation thực tế, tất cả HTTP 200/SUCCEEDED. F1/F5/F8 xác nhận SIGKILL exit 137; F6 giữ cùng 5 message qua broker restart, hoàn tất 5 jobs và giữ 2 orphan chưa publish sau API kill/restart.
- TypeScript/Prettier, 40 unit, 4 BYOK, 10 contract, 15 message API, 13 monitor API, 14 quyền/khôi phục demo, 18 UI offline và 37 kiểm tra lịch sử thật PASS. Mobile demo/khôi phục có 8 checks PASS, không gửi job/gọi AI. Test UI offline từng bị lỗi do chạy trùng lúc demo đang giữ khóa; chạy tuần tự sau demo đã PASS. Lỗi chọn nút refresh ở panel ẩn trong trình kiểm tra mobile đã sửa; luồng khôi phục thực tế hoạt động.
- Các demo đã lưu hoạt động vào lịch sử sau khi kiểm chứng; không xóa jobs, summaries hoặc orphan. Trạng thái giao cuối: 0 message hiện tại, cả 5 queue ready=0/unacked=0; 6 dịch vụ healthy. Bằng chứng riêng tại `docs/evidence/interactive-demos/`; các bộ trước giữ nguyên.

## Gộp ứng dụng và chuyển sang điều khiển service độc lập — 16/11/2026

- Thay hai trang bằng một ứng dụng có tab **Tóm tắt video** và **Demo & messages**. Bỏ UI Mong đợi, chạy toàn bộ, lưu thủ công và trình chạy demo từng bước. Tab thường nhập link riêng hoặc chọn từng mẫu; tab demo điều khiển API/RabbitMQ/hai worker độc lập và quan sát message của các lần chạy.
- Gateway phục vụ trang, lịch sử và nút service ngoài API; API chỉ ở mạng Docker. Dừng API giữ nguyên trạng thái dừng đến khi người dùng bấm khởi động. Không có kill/restart ghép thành một bước tự động. Có khóa thao tác và request ID chống lặp, refresh chỉ đọc.
- `workspace_runs` lưu trước lời gọi AI, giữ cả lần lỗi/gián đoạn; link YouTube ở cạnh summary/lỗi. Request ID khôi phục lần chạy khi refresh. Lịch sử không phụ thuộc `archived_at`, nên dọn broker không làm mất kết quả.
- Mẫu F3 dùng video thật `aqz-KE-bpKQ`. Metadata yt-dlp xác nhận có audio stream, không subtitles/automatic captions. Hai lần chạy thật cùng báo `NO_TRANSCRIPT`, mỗi lần một attempt, 0 lời gọi AI và không retry; không gán NO_AUDIO. Tách lỗi truy cập YouTube và HTTP provider 429/5xx theo thông tin thực nhận được.
- Luồng CUSTOM/H0/F2 dùng 3 lời gọi thật. Các mẫu còn lại F3/F4/B0/F7/H1 đạt, 24 lời gọi; H1 đủ 20 jobs. F4 gỡ lỗi không tự replay; chỉ khi bấm gửi lại mới gọi AI. Lượt đầu kiểm tra retry F3 gặp 403 thay vì 409 do chuyển tiếp quyền qua gateway; đã sửa chuyển tiếp có token sau kiểm tra local-origin, và kiểm tra lại quyền/permanent policy đạt. Giữ nguyên artifact lỗi ban đầu.
- Demo độc lập F1/F5/F8/F6 có 23 checks PASS, 9 lời gọi thật. Chứng minh worker vẫn dừng đến khi bấm bật; API vẫn dừng và trang/lịch sử vẫn mở; F6 giữ 5 message qua broker restart, hoàn tất 5 summary và giữ 2 orphan không tự publish. Tổng 36 invocation ở 15 lần chạy UI, đều HTTP 200/SUCCEEDED.
- Kiểm tra cuối: TypeScript/Prettier, 47 unit, 4 BYOK, 10 contracts, 15 message API, 13 monitor, 10 workspace API, 9 service controls và 11 UI checks PASS, không generation trong bộ mặc định. Các harness UI cũ đã bỏ/đổi sang giao diện mới; ứng dụng không gọi harness.
- Dọn 2 delivery lỗi khỏi DLQ sau kiểm chứng; fingerprints xác nhận trạng thái job, Message ID, summary và publish timestamp của 15 lần chạy không đổi. Giữ 2 orphan QUEUED chưa publish; cả 5 queue ready=0/unacked=0 và 6 services healthy. Evidence mới ở `docs/evidence/unified-workspace/`, các bộ trước giữ nguyên.

## Sửa lỗi YouTube và rút gọn env — 16/11/2026

- Thay JSON dump đầy đủ bằng Python API của yt-dlp: extract một lần, chọn/tải đúng một VTT, chỉ trả metadata cần thiết. Video `9U1itR0Og_4` trước có 11.662.550 byte stdout, kiểm tra thật mới còn 166 byte; không tăng giới hạn để giữ dữ liệu thừa.
- Cache phụ đề thật chung 24 giờ theo YouTube ID/ngôn ngữ, khóa PostgreSQL giữa worker/V0, giãn lần lấy mới 3 giây. 429 cập nhật cooldown dùng chung, chờ 60/120/240/480/960 giây và tôn trọng Retry-After dài hơn. Thêm queue thứ 6 `summaries.retry.youtube` cho delay riêng; F2/F4 giữ 1/3/9 giây, NO_TRANSCRIPT vẫn permanent.
- UI hiện lỗi trong RETRY_WAIT, thời điểm hết chờ và phân biệt lấy phụ đề mới/dùng cache trong diễn biến; chặn replay trong cooldown. Lỗi cũ giữ nguyên evidence, OUTPUT_LIMIT cũ cần gửi lại link thành yêu cầu mới.
- `.env` bỏ 14 biến audio/credential RabbitMQ không dùng hoặc trùng mặc định. Giữ nguyên API key, khóa mã hóa, provider, token và BUILD_CA_FILE; thêm cleanup vào env:setup, template chỉ giữ cấu hình cần thiết. Không lưu giá trị bí mật vào evidence/Git.
- Kiểm tra thật video từng 429 `gQ1DVM9kZxE` thành công lượt đầu, 25.509 ký tự phụ đề. Hai probe metadata/caption không gọi AI; đây là kết quả tại thời điểm kiểm tra, không bảo đảm YouTube không giới hạn lại.
- `pnpm test:all` PASS trên image Docker cuối: TypeScript, 49 unit, 7 Python, 5 contract phục hồi YouTube với PostgreSQL/RabbitMQ thật trong vhost riêng, BYOK/API/messages/monitor/workspace/service controls/UI. Prettier và diff check đạt. Fixture/vhost riêng đã dọn, giữ lịch sử/lỗi của người dùng; 6 services healthy. Evidence tại `docs/evidence/youtube-resilience/`.

## Tách tab và dùng cấu hình chung trên header — 16/11/2026

- Tab Tóm tắt video chỉ có link của người dùng, ngôn ngữ/độ dài và kết quả. Toàn bộ mẫu B0/H0/H1/F1–F8 chuyển sang Demo; lịch sử tự lưu vẫn gồm cả các link gửi từ tab tóm tắt nhưng chỉ hiển thị tại Demo.
- Nút Phiên bản & API trên header dùng chung hai tab. Mẫu giữ đúng phiên bản/số lượng mặc định; chọn link riêng khôi phục phiên bản tự chọn. BYOK vẫn gửi theo request, không lưu key trong browser. Chuyển tab giữ bản nháp và lần đang xem; refresh không POST lại.
- Theo dõi message ở đầu tab Demo và lịch sử ở cuối tab đều thu gọn mặc định. Bộ đếm lấy từ RabbitMQ thật; bảng mô tả bước đã ghi nhận của yêu cầu, có video, mã message và thời gian. GET đọc DB, không lấy/trả broker delivery; bảng/lịch sử chỉ tải khi mở. Gateway vẫn phục vụ dữ liệu khi API dừng.
- Kiểm chứng: TypeScript/Prettier, 49 unit, 7 Python, 5 retry contracts, 4 BYOK, 10 core contracts, 15 message API, 13 monitor, 14 workspace API, 9 service controls và 23 UI checks đạt ở các lần chạy gần nhất. Kiểm tra UI desktop/mobile gồm cấu hình header dùng chung, mẫu H1/F3, đóng/mở, đọc lại link và zero POST khi reload; không generation/AI thật.
- Lượt test:all đầu dừng tại core contracts do phiên DEMO đang RUNNING trả LAB_BUSY; monitor cũ cũng không được chạy cleanup lúc đó. Sau khi harness service controls kết thúc phiên điều khiển bằng restore, chạy lại core contracts/monitor đạt. Dọn riêng 2 delivery fixture monitor còn lại, giữ 2 delivery trước đó và dữ liệu người dùng; Worker 2 được trả về trạng thái dừng ban đầu, 5 dịch vụ còn lại healthy. Không tuyên bố lượt test:all đầu đã đạt.
- Evidence mới: `docs/evidence/shared-header/`; bộ trước giữ nguyên. Thay đổi mới không gọi YouTube/provider thật và không thay `.env`.
