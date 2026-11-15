# Block 8 — YouTube Summarizer & Message Broker

Hai trang HTML/CSS/JavaScript thuần: [Summarizer](http://127.0.0.1:3000/) và [Messages Dashboard](http://127.0.0.1:3000/dashboard). Nhập link YouTube, chọn V0–V3, nhận bản tóm tắt từ transcript thật. Dashboard theo dõi message và đối chiếu mong đợi của từng ca với kiểm chứng thực tế.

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

API tự migrate/seed trước khi worker khởi động. Mở http://127.0.0.1:3000/ và http://127.0.0.1:3000/dashboard. Dashboard và các case sinh tóm tắt dùng API thật, cần key mặc định trong `.env`; đã gỡ app/service/cổng Mock-LLM. Các unit/DB/API/UI contract checks vẫn chạy không generation.

Mặc định ví dụ `.env` dùng River Responses, `deepseek-ai/DeepSeek-V4.1-Flash`. Điền `OPENAI_API_KEY` của provider tương ứng hoặc dùng **Kết nối AI → API key của tôi** trên trang tóm tắt. Đổi model/endpoint bằng env rồi chạy lại `pnpm.cmd docker:up`; job đã tạo giữ config riêng. Không gửi API key vào chat hoặc commit.

Nếu máy kiểm tra HTTPS qua CA riêng: export **public CA đã được máy tin cậy** ra PEM ngoài Git, đặt `BUILD_CA_FILE` trong `.env` (đường dẫn tính từ `infra/`). BuildKit dùng CA đó để xác thực TLS; không tắt certificate verification. Với Node local trên Windows, có thể đặt `$env:NODE_OPTIONS='--use-system-ca'`.

Các cổng chỉ bind `127.0.0.1`: API 3000, PostgreSQL 54328, AMQP 56728, RabbitMQ Management 15678. Credentials DB/broker trong Compose chỉ dành cho lab. `pnpm.cmd docker:down` dừng stack và giữ data volumes. Startup dùng `--remove-orphans` để gỡ container mock cũ của riêng stack lab.

## Luồng xử lý

```mermaid
flowchart LR
  UI[Summarizer] --> API[Fastify API]
  API -->|V0 trực tiếp| Core[Transcript + LLM adapter]
  API -->|V1–V3 / publisher confirm| MQ[RabbitMQ durable]
  MQ --> W1[Worker 1 / prefetch 1]
  MQ --> W2[Worker 2 / prefetch 1]
  W1 --> Core
  W2 --> Core
  Core -->|real| YT[yt-dlp captions]
  YT --> LLM[Responses / Chat Completions]
  Core --> DB[(PostgreSQL commit)]
  DB --> ACK[Consumer ACK sau commit]
  Runner[Test runner / Docker kill] --> Files[Evidence JSON]
  Files --> Dashboard[Evidence Dashboard]
```

V0 trả `200` sau xử lý, không broker message/ACK. V1–V3 trả `202` sau mandatory routing + publisher confirm, sau đó polling bằng Job ID. Browser refresh tại `/?job=<id>` tiếp tục quan sát, không gửi lại mutation. Mode selector chỉ tác động job mới; dashboard filters chỉ chọn dữ liệu xem.

Bộ chọn version nằm trong menu gọn trên header. Mở `/dashboard`, chọn ca bên trái để đọc mong đợi, cấu hình video và giới hạn lời gọi thật, rồi bấm **Chạy ca này** hoặc **Chạy bộ 8 ca**. Bước thành công gọi provider thật. F2/F4 chèn lỗi trước provider và ghi riêng trong events; F3/NO_TRANSCRIPT chèn lỗi đầu vào, không gọi provider. Không có câu trả lời giả được dùng để đánh PASS. H1 gửi 20 jobs; bộ mặc định cần tối thiểu 26 lời gọi thành công cho video ngắn. Xem [hướng dẫn dashboard](docs/dashboard.md).

Message và thời gian cập nhật nằm giữa trang; chọn một dòng để đọc diễn biến bên phải. **Mong đợi / Đã ghi nhận** giúp đối chiếu từng bước, tách lỗi công việc khỏi kết quả ca kiểm thử. Mã đối chiếu và tài liệu kỹ thuật chỉ mở khi cần. **Lưu lần chạy này** hoặc **Lưu tất cả hoạt động** lấy delivery lỗi đã terminal ra khỏi DLQ và chuyển jobs vào lịch sử, giữ bản tóm tắt và evidence. Không cần tạo queue riêng; xem [cách đọc message](docs/message-viewer.md).

Các ca **B0/F1/F5/F6/F8** trình diễn trực tiếp trên dashboard: chọn ca → **Bắt đầu demo** → tự bấm từng bước gửi yêu cầu, dừng hoặc khởi động thành phần và quan sát message. Giao diện không gọi script test cho các ca này. Có **Khôi phục hạ tầng và dừng demo**; refresh giữ nguyên bước, không lặp thao tác. Bộ điều khiển độc lập khởi động lại được API trong F6; chỉ cho phép thao tác cố định với container của lab, không mở cổng điều khiển ra host.

Worker claim job có lease và ghi attempt trước external call. Success commit summary + DONE + attempt trong transaction, sau đó ACK. `UNIQUE(job_id)` chặn summary trùng; job DONE được giao lại ghi DUPLICATE và không gọi LLM. Summary version cấp bằng atomic UPDATE trong transaction; current là version cao nhất DONE, độc lập thứ tự hoàn thành.

V1 lỗi một lần rồi terminal, không tự retry/replay. V2/V3 retry transient qua TTL queues 1/3/9 giây, tối đa 4 attempts cho mỗi replay generation. Permanent/hết budget vào DLQ. Replay lấy delivery thật, giữ message ID và toàn bộ history, bảo toàn delivery khác; có channel-close barrier sau ACK.

Không có outbox: DB commit và broker publish không atomic. F6 chủ động giữ orphan QUEUED làm bằng chứng; F8 ghi nhận LLM bị gọi hai lần khi crash trước commit. Không tuyên bố exactly-once LLM. Video private/không truy cập được hoặc giới hạn YouTube có thể thất bại; không vượt CAPTCHA/sign-in. Chỉ tóm tắt lời nói/phụ đề.

## Kiểm thử và evidence

```powershell
pnpm.cmd test:all    # TypeScript + unit + BYOK DB + API + UI offline; không generation
pnpm.cmd exec playwright install chromium
pnpm.cmd test:auto --allow-paid       # 8 bài, tối thiểu 26 lời gọi thành công
pnpm.cmd test:demo --allow-paid       # công cụ kiểm chứng CLI cho lập trình viên; trình diễn dùng UI
pnpm.cmd demo:verify-ui --allow-paid  # kiểm chứng các nút demo bằng trình duyệt, gọi AI thật
pnpm.cmd test:dashboard --allow-paid  # bộ UI tự động + biến thể, rồi dọn dữ liệu
pnpm.cmd exec tsx scripts/real-lab-smoke.ts --allow-paid # H0/F2/F4, mỗi lượt giới hạn 1 lời gọi thật
pnpm.cmd exec tsx scripts/real-lab-smoke.ts --negative-only # F3/NO_TRANSCRIPT, kiểm tra 0 generation
```

`test:all` **không** gọi YouTube/LLM thật và không phát sinh phí. BYOK DB test chỉ xác minh mã hóa/reload bằng key giả, không generation. Kiểm tra quyền demo mở phiên chưa gửi job, kiểm tra khóa và khôi phục, rồi dọn fixture riêng. Demo giữ khóa hạ tầng ngay cả khi đang chờ người thao tác; không chạy đồng thời với ca tự động, demo khác hoặc real job.

Các lệnh riêng: `baseline --allow-paid` (5 requests thật), `test:v1 --allow-paid`, `test:byok`, `test:contracts`, `test:ui`, `format:check`. CLI generation yêu cầu `--allow-paid`; UI thể hiện provider/video/ngân sách trước nút chạy. [Ma trận ca kiểm thử](docs/test-matrix.md) mô tả số lời gọi thật và lỗi được chèn.

Giới hạn chung của lượt UI được kiểm tra bằng khóa transaction PostgreSQL trước mỗi lời gọi, áp dụng cả retries, replay và F8. Khi hết ngân sách hoặc case thất bại, không tự tạo thêm lượt kiểm thử. CLI có thể đặt `LAB_MAX_REAL_CALLS` cho mỗi run và `LAB_VIDEO_URL` để chọn video. History/evidence trước ngày chuyển đổi giữ nhãn mock; job mock cũ không được biến thành lời gọi có phí. `evidence:export` chỉ xuất bộ mới khi mọi case đã có evidence `provider_mode=real`, không ghi đè bộ lịch sử.

`pnpm.cmd test:messages` kiểm tra riêng message viewer và snapshot broker có trả lại delivery.

Real smoke chạy **riêng, có chủ đích**:

```powershell
pnpm.cmd exec tsx scripts/provider-check.ts  # metadata, không generation
pnpm.cmd test:real --allow-paid --byok https://www.youtube.com/watch?v=JnfBXjWm7hc
```

Bỏ `--byok` để kiểm tra key mặc định. Smoke dùng V1 để không tự gọi lại khi lỗi; không đưa lệnh này vào test mặc định. Kết quả ở `test-results/real/`, chỉ lưu metadata/hash/usage, không key hoặc transcript đầy đủ.

Raw runs: `test-results/runs/<run_id>/{result.json,snapshots.json}`; latest index: `test-results/latest.json`. Dashboard đối chiếu từ assertions, không suy ra PASS từ job hoàn thành. Fresh clone chưa có live runs sẽ mời chạy kiểm thử; evidence đã chụp nằm ở [docs/evidence](docs/evidence/), [tiến độ nghiệm thu](PROGRESS.md). RabbitMQ Management metrics có độ trễ; crash tests bổ sung `rabbitmqctl` snapshot tại boundary.

Git tags `v0`–`v3` là các mốc code thật; selector runtime không checkout tag. V0 có B0; V1 có H0/H1/F7; V2 có retry/DLQ/transcript policy; V3 bổ sung kill/restart, dashboard, adapters/BYOK và smoke thật. Gates của tag cũ phản ánh thời điểm đó; nghiệm thu cuối ghi trong `PROGRESS.md`.

## API chính

| Method | Route | Ý nghĩa |
|---|---|---|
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
