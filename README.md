# Block 8 — YouTube Summarizer & Message Broker

Một ứng dụng HTML/CSS/JavaScript tại [briefly.](http://127.0.0.1:3000/) với hai tab: **Tóm tắt video** và **Demo & messages**. Nhập link riêng hoặc chọn một mẫu; mỗi lần chạy tự lưu lịch sử, link YouTube, kết quả và lỗi thực tế. Tab demo có nút dừng/khởi động service độc lập để người dùng tự thao tác và quan sát.

**Chính sách đã điều chỉnh theo người dùng:** Không có transcript/phụ đề khả dụng là `PermanentError(NO_TRANSCRIPT)`, không retry, không tải audio hoặc ASR. Có adapter Responses/Chat Completions; `.env` là cấu hình mặc định, người dùng có thể nhập API key/provider/model riêng cho từng job. Xem [provider và BYOK](docs/providers.md).

## Chạy trên Windows

Cần Docker Desktop (Linux containers), Node.js 24 và pnpm 9.15.4. Local checks cũng đã chạy với Node 22.17; runtime trong Docker là Node 24. Mở `start.bat`: launcher giữ nguyên `.env` hiện có, khởi động Docker nếu cần, cài dependencies, sinh khóa mã hóa BYOK một lần và chờ 6 services sẵn sàng: API, PostgreSQL, RabbitMQ, hai worker và bộ điều khiển demo.

Hoặc chạy thủ công từ thư mục repo:

```powershell
# Chỉ copy khi CHƯA có .env; không ghi đè key/cấu hình hiện tại.
if (!(Test-Path .env)) { Copy-Item .env.example .env }
pnpm.cmd install --frozen-lockfile
pnpm.cmd docker:up
```

API tự migrate/seed trước khi worker khởi động. Mở http://127.0.0.1:3000/; `/dashboard` cũ chuyển vào tab demo của cùng trang. Các lần tạo tóm tắt dùng API thật, cần key mặc định trong `.env` hoặc key riêng; đã gỡ Mock-LLM. Các kiểm tra unit/DB/API/UI mặc định không generation.

Mặc định ví dụ `.env` dùng River Responses, `deepseek-ai/DeepSeek-V4.1-Flash`. Điền `OPENAI_API_KEY` của provider tương ứng hoặc dùng **Kết nối AI → API key của tôi** trên trang tóm tắt. Đổi model/endpoint bằng env rồi chạy lại `pnpm.cmd docker:up`; job đã tạo giữ config riêng. Không gửi API key vào chat hoặc commit.

Nếu máy kiểm tra HTTPS qua CA riêng: export **public CA đã được máy tin cậy** ra PEM ngoài Git, đặt `BUILD_CA_FILE` trong `.env` (đường dẫn tính từ `infra/`). BuildKit dùng CA đó để xác thực TLS; không tắt certificate verification. Với Node local trên Windows, có thể đặt `$env:NODE_OPTIONS='--use-system-ca'`.

Các cổng chỉ bind `127.0.0.1`: gateway/giao diện 3000, PostgreSQL 54328, AMQP 56728, RabbitMQ Management 15678. API nằm trong mạng Docker, nên có thể dừng hẳn API mà trang/lịch sử/nút khởi động vẫn hoạt động. Credentials DB/broker trong Compose chỉ dành cho lab. `pnpm.cmd docker:down` dừng stack và giữ data volumes.

## Luồng xử lý

```mermaid
flowchart LR
  UI[Hai tab trên cùng trang] --> Gateway[Gateway + service controls]
  Gateway --> API[Fastify API]
  Gateway -->|Lịch sử, cả khi API dừng| DB[(PostgreSQL)]
  API -->|V0 trực tiếp| Core[Transcript + LLM adapter]
  API -->|V1–V3 / publisher confirm| MQ[RabbitMQ durable]
  MQ --> W1[Worker 1 / prefetch 1]
  MQ --> W2[Worker 2 / prefetch 1]
  W1 --> Core
  W2 --> Core
  Core -->|real| YT[yt-dlp captions]
  YT --> LLM[Responses / Chat Completions]
  Core --> DB
  DB --> ACK[Consumer ACK sau commit]
  UI -->|Người dùng tự dừng / bật| Gateway
```

V0 trả `200` sau xử lý, không broker message/ACK. V1–V3 trả `202` sau mandatory routing + publisher confirm, sau đó polling. Giao diện khôi phục bằng Run/Request ID trong URL; refresh chỉ đọc, không gửi lại yêu cầu hoặc lệnh service.

Tab **Tóm tắt video** chỉ nhận link của người dùng và hiển thị kết quả. Nút **Phiên bản & API** trên header dùng chung cho cả hai tab, gồm phiên bản, ngân sách gọi AI và kết nối mặc định/BYOK. Chọn mẫu sẽ dùng đúng phiên bản của mẫu; quay về link riêng khôi phục phiên bản đã chọn. Xem [hướng dẫn](docs/dashboard.md).

Lịch sử tự ghi vào DB trước lời gọi AI, kể cả lần lỗi hoặc API dừng giữa chừng. Chọn một lần chạy để thấy link YouTube cạnh bản tóm tắt hoặc lỗi thực tế. Không có phần “Mong đợi”, nút chạy cả bộ hay nút lưu thủ công; xem [message và lịch sử](docs/message-viewer.md).

Tab **Demo & messages** chứa toàn bộ mẫu B0/H0/H1/F1–F8, link riêng để tự thiết lập, phần **Theo dõi message** và **Lịch sử lần chạy** có thể đóng/mở. Chỉ chạy mẫu được chọn; F2/F4 chèn lỗi rõ ràng trước lời gọi AI thật, F3 đọc phụ đề thật, H1 vẫn gửi 20 jobs. Các nút **Dừng/Khởi động** cho API, RabbitMQ và hai worker do bạn tự bấm, không có trình chạy bước hoặc tự bật lại service. **Khôi phục tất cả** chỉ chạy khi bạn bấm. Gateway giới hạn thao tác vào các container cố định của lab, không nhận lệnh shell tùy ý.

Worker claim job có lease và ghi attempt trước external call. Success commit summary + DONE + attempt trong transaction, sau đó ACK. `UNIQUE(job_id)` chặn summary trùng; job DONE được giao lại ghi DUPLICATE và không gọi LLM. Summary version cấp bằng atomic UPDATE trong transaction; current là version cao nhất DONE, độc lập thứ tự hoàn thành.

V1 lỗi một lần rồi terminal, không tự retry/replay. V2/V3 retry transient qua TTL queues 1/3/9 giây, tối đa 4 attempts cho mỗi replay generation. Riêng YouTube 429 dùng queue `summaries.retry.youtube`, chờ tối thiểu 60 giây, tăng dần và tôn trọng `Retry-After`; F2/F4 vẫn giữ nhịp cũ. Hiện có 6 queue vật lý. Permanent/hết budget vào DLQ. Replay lấy delivery thật, giữ message ID và toàn bộ history, bảo toàn delivery khác; có channel-close barrier sau ACK.

Metadata YouTube chỉ truyền các trường cần dùng; không xuất toàn bộ danh sách formats/phụ đề ra stdout. Mỗi lần lấy chỉ extract metadata một lần và tải một bản VTT. Phụ đề thật được cache chung 24 giờ theo video/ngôn ngữ; worker và V0 dùng chung khóa PostgreSQL, giãn lượt lấy mới tối thiểu 3 giây và cùng chờ khi gặp 429. Xem [xử lý lỗi YouTube](docs/youtube-errors.md).

Không có outbox: DB commit và broker publish không atomic. F6 chủ động giữ orphan QUEUED làm bằng chứng; F8 ghi nhận LLM bị gọi hai lần khi crash trước commit. Không tuyên bố exactly-once LLM. Video private/không truy cập được hoặc giới hạn YouTube có thể thất bại; không vượt CAPTCHA/sign-in. Chỉ tóm tắt lời nói/phụ đề.

## Kiểm thử và evidence

```powershell
pnpm.cmd test:all    # TypeScript + unit + BYOK DB + API + UI offline; không generation
pnpm.cmd exec playwright install chromium
pnpm.cmd test:auto --allow-paid       # 8 bài, tối thiểu 26 lời gọi thành công
pnpm.cmd test:demo --allow-paid       # công cụ kiểm chứng CLI cho lập trình viên; trình diễn dùng UI
pnpm.cmd demo:verify-ui --allow-paid  # kiểm chứng các nút service độc lập qua browser
pnpm.cmd test:workspace:real --allow-paid # kiểm chứng luồng thường và từng mẫu qua browser
```

`test:all` **không** gọi YouTube/LLM thật và không phát sinh phí. Service-control check dừng API thật, xác nhận API vẫn dừng và trang/lịch sử vẫn mở, rồi gửi lệnh khởi động riêng. Chạy các kiểm tra có thao tác hạ tầng tuần tự. Các script browser chỉ là công cụ kiểm chứng; ứng dụng không gọi chúng khi bạn dùng UI.

Các lệnh riêng: `baseline --allow-paid` (5 requests thật), `test:v1 --allow-paid`, `test:byok`, `test:contracts`, `test:ui`, `format:check`. CLI generation yêu cầu `--allow-paid`; UI thể hiện provider/video/ngân sách trước nút chạy. [Ma trận ca kiểm thử](docs/test-matrix.md) mô tả số lời gọi thật và lỗi được chèn.

Giới hạn chung của lượt UI được kiểm tra bằng khóa transaction PostgreSQL trước mỗi lời gọi, áp dụng cả retries, replay và F8. Khi hết ngân sách hoặc case thất bại, không tự tạo thêm lượt kiểm thử. CLI có thể đặt `LAB_MAX_REAL_CALLS` cho mỗi run và `LAB_VIDEO_URL` để chọn video. History/evidence trước ngày chuyển đổi giữ nhãn mock; job mock cũ không được biến thành lời gọi có phí. `evidence:export` chỉ xuất bộ mới khi mọi case đã có evidence `provider_mode=real`, không ghi đè bộ lịch sử.

`pnpm.cmd test:messages` kiểm tra riêng message viewer và snapshot broker có trả lại delivery.

Real smoke chạy **riêng, có chủ đích**:

```powershell
pnpm.cmd exec tsx scripts/provider-check.ts  # metadata, không generation
pnpm.cmd test:real --allow-paid --byok https://www.youtube.com/watch?v=JnfBXjWm7hc
```

Bỏ `--byok` để kiểm tra key mặc định. Smoke dùng V1 để không tự gọi lại khi lỗi; không đưa lệnh này vào test mặc định. Kết quả ở `test-results/real/`, chỉ lưu metadata/hash/usage, không key hoặc transcript đầy đủ.

Lần chạy từ giao diện lưu trong `workspace_runs`, jobs/events/summary ở PostgreSQL. Evidence của công cụ kiểm chứng và các phiên bản trước vẫn ở [docs/evidence](docs/evidence/), [tiến độ](PROGRESS.md). Raw runner cũ: `test-results/runs/<run_id>/{result.json,snapshots.json}`. RabbitMQ Management metrics có độ trễ; bảng message dùng lịch sử đã ghi nhận, không tự lấy/trả delivery khi refresh.

Git tags `v0`–`v3` là các mốc code thật; selector runtime không checkout tag. V0 có B0; V1 có H0/H1/F7; V2 có retry/DLQ/transcript policy; V3 bổ sung kill/restart, dashboard, adapters/BYOK và smoke thật. Gates của tag cũ phản ánh thời điểm đó; nghiệm thu cuối ghi trong `PROGRESS.md`.

## API chính

| Method | Route | Ý nghĩa |
|---|---|---|
| POST | `/api/workspace/runs` | Gửi link hoặc mẫu, có request ID chống gửi trùng, tự lưu lịch sử |
| GET | `/api/workspace/history`, `/runs/:id`, `/requests/:id` | Lịch sử, link, summary, lỗi và message; vẫn dùng được khi API dừng |
| GET | `/api/workspace/state` | Trạng thái service thật, queue và thao tác gần đây |
| POST | `/api/services/:service/:operation` | Dừng/khởi động độc lập, có kiểm tra quyền và chống lặp |
| POST | `/api/services/jobs/:id/release` | Bỏ điểm giữ khi người dùng chọn tiếp tục |
| POST | `/youtube/summaries` | URL + execution_mode + options + llm tùy chọn; V0 200, V1–V3 202 |
| POST | `/summaries` | video_id đã lưu, async V1–V3; fixture cần X-Lab-Token |
| GET | `/summaries/:job_id` | Public status/stage, summary hoặc typed error |
| GET | `/summaries/:job_id/attempts` | Worker, attempt, generation, redelivery, thời gian/lỗi |
| GET | `/summaries/:job_id/transcript` | Transcript có timestamp nguồn nếu có |
| GET | `/videos/:video_id` | Metadata video |
| GET | `/videos/:video_id/summary` | Highest DONE version |
| POST | `/admin/dlq/:message_id/replay` | Replay V2/V3, cần X-Lab-Token |
| POST | `/baseline/summaries` | V0 lab benchmark, provider thật, cần X-Lab-Token |
| POST | `/baseline/youtube/summaries` | V0 real |
| GET | `/health`, `/api/providers` | Dependencies/heartbeats và provider config công khai, không keys |
| GET | `/api/evidence/*` | Overview/runs/cases/detail/artifacts được allowlist |
| GET | `/api/evidence/messages` | Audit messages, lọc ID/thời gian/mode và phân trang |
| POST | `/api/evidence/queues/:queue/messages` | Snapshot ready messages rồi requeue; cần token, không consumer |
| GET | `/api/lab/state`, `/api/lab/executions/:id` | Danh sách case và tiến độ lượt chạy đã lưu |
| POST | `/api/lab/executions` | Chạy case tự động được cho phép hoặc ALL; chỉ lab cục bộ |
| POST | `/api/lab/cleanup` | Dọn DLQ cũ và archive jobs khi hệ thống rảnh; giữ evidence |

Fault/crash control chỉ dành cho jobs lab có `LAB_TEST_ENABLED=true`, run đã đăng ký và header `X-Lab-Token` đúng. Fixture ở đây là danh tính/input của case; nhánh thành công vẫn lấy phụ đề YouTube và gọi provider thật. Chọn V3 ở trang tóm tắt không kích hoạt crash. Browser không có endpoint chạy shell hoặc Docker.
