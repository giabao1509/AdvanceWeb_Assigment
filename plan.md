# IMPLEMENTATION PLAN — YOUTUBE VIDEO SUMMARIZER + MESSAGE BROKER EVIDENCE

> Điều chỉnh theo yêu cầu người dùng ngày 15/11/2026: bản hiện tại bỏ Mock-LLM, các case thành công lấy phụ đề YouTube và gọi API provider thật. Các kịch bản retry chèn lỗi trước provider, ghi riêng bằng chứng; không tạo câu trả lời giả. Các mục mock bên dưới thuộc kế hoạch gốc và các tag/evidence lịch sử. Xem `README.md`, `docs/dashboard.md` và `PROGRESS.md` cho cách chạy, giới hạn phí và trạng thái kiểm chứng hiện tại.

> **Điều chỉnh theo người dùng 14/11/2026:** Không có transcript/phụ đề khả dụng ⇒ `PermanentError(NO_TRANSCRIPT)`, **không retry**, thông báo cụ thể. **Không tải audio/không ASR fallback.** Quyết định này thay thế các mục audio fallback/ASR và acceptance tương ứng bên dưới; giữ phần mô tả cũ để truy vết kế hoạch ban đầu.

> **Bổ sung theo người dùng 14/11/2026:** LLM adapter hỗ trợ Responses và Chat Completions tương thích OpenAI. Cấu hình `.env` là mặc định; người dùng có thể đưa key/provider/model riêng theo job. Provider mặc định được xác nhận là `https://api.river.ai/v1`, model `deepseek-ai/DeepSeek-V4.1-Flash`. Key riêng lưu mã hóa để worker retry/restart, không có trong message hay browser storage, xóa khi DONE. Chi tiết thực tế và nghiệm thu xem `PROGRESS.md`, `docs/providers.md`.

> **Điều chỉnh UI theo người dùng 14/11/2026:** Giữ chung dữ liệu các phiên, hiển thị Message/Job/Run ID và timestamps có bộ lọc. Live audit đọc DB/events, snapshot broker là thao tác riêng có token và requeue, không tự chạy khi refresh. Selector execution mode và filter version chuyển lên header. Xem `docs/message-viewer.md`.

> **Cập nhật:** 14/11/2026 — bổ sung Version Mode Selector V0–V3  
> **Mục tiêu:** Xây dựng một website nhận **đường link YouTube**, lấy **transcript bằng `yt-dlp`**, dùng **LLM thật** tạo bản tóm tắt, và chứng minh các đặc tính của bài thực hành **Message Broker / xử lý bất đồng bộ (Block 8)** thông qua một **dashboard minh chứng** riêng.  
> **Tài liệu bài tập:** https://pub.nndkhoa9.win/webadv/w7/block-08-broker-interactive.html#17 (slides #17–#19 và các slide liên quan).  
> **Trạng thái:** Đây là **kế hoạch triển khai**, chưa phải code hoặc kết quả test. Các phần bổ sung cho sản phẩm ngoài contract gốc được ghi **[Bổ sung]**. Kết quả PASS/FAIL chỉ được xác lập sau khi chạy test thật.

## 1. Quyết định cuối cùng và phạm vi

### 1.1. Sản phẩm sẽ có

1. **Trang 1 — YouTube Summarizer (`/`)**: người dùng nhập URL YouTube, **chọn execution mode V0/V1/V2/V3 (mặc định V3)**, chọn ngôn ngữ/độ dài, bấm *Tóm tắt*, theo dõi trạng thái job và đọc **bản tóm tắt có nguồn từ transcript thực**.
2. **Trang 2 — Evidence Dashboard (`/dashboard`)**: theo dõi trạng thái RabbitMQ, worker, jobs; xem **expected vs actual, PASS/FAIL, attempts, retry, DLQ, ACK, LLM call count, process events** của H0, H1, F1–F8; có **bộ lọc version/run/case chỉ để xem dữ liệu, không thay đổi execution mode**. Dashboard là trang thứ hai độc lập, **không còn là tab của trang đầu**.
3. `yt-dlp` chạy **trong worker** để đọc metadata và tải phụ đề YouTube (subtitle thủ công / auto-generated); chuẩn hóa WebVTT thành transcript; không cần tải video nếu có phụ đề.
4. Nếu không có phụ đề, fallback tải **audio-only bằng `yt-dlp`** và dùng một dịch vụ Speech-to-Text thật để lấy transcript; nếu không thực hiện được, lỗi phải hiển thị rõ, không dựng transcript giả.
5. **LLM thật** để tóm tắt trong luồng người dùng; **Mock-LLM độc lập** cho các test deterministic về lỗi 429/503/timeout, call counts và crash.
6. PostgreSQL + RabbitMQ + 2 worker riêng; **at-least-once + manual ACK sau commit**, publisher confirm, idempotency, retry, DLQ, replay và summary versioning.
7. V0/V1/V2/V3 vừa là **mốc phát triển hệ thống** lưu bằng Git tags, vừa có **execution mode theo từng request/job** để demo hành vi trên bản code cuối V3. Bộ chọn mode trong UI là cơ chế mô phỏng hành vi theo version, **không phải checkout hay khởi động lại code của Git tag**.

### 1.2. Ngoài phạm vi

- **Không upload file video** từ máy người dùng; chỉ nhập URL YouTube.
- Không phân tích frame/hình ảnh trong video: **chỉ tóm tắt lời nói/phụ đề**, cần mô tả giới hạn này trong UI.
- Không có đăng nhập, billing, chia sẻ công khai, quản trị sản phẩm lớn, Redis/Kafka/Next.js/React.
- Không hứa exactly-once cho LLM; không triển khai transactional outbox trong Block 8; phải phơi bày dual-write gap tại F6.
- Không bypass DRM/giới hạn truy cập, không cố vượt CAPTCHA, YouTube sign-in hay giới hạn quyền của video.

### 1.3. Phân biệt 3 khái niệm

| Khái niệm | Ví dụ | Ý nghĩa |
|---|---|---|
| Application version / execution mode | `V0`, `V1`, `V2`, `V3` | Git tags lưu cột mốc code; trường `execution_mode` trong DB chọn hành vi của **một lần chạy** trên code cuối V3. Hai khái niệm liên quan nhưng không đồng nhất. |
| Summary version | `1`, `2`, `3` | Lượt yêu cầu tóm tắt cho **cùng YouTube video**; dùng trong F7. |
| LLM model | `OPENAI_SUMMARY_MODEL` | Tên mô hình AI cấu hình server-side; không liên quan V0–V3. |

## 2. Technical stack đã chốt

| Thành phần | Công nghệ / cách triển khai |
|---|---|
| Backend/runtime | Node.js 24 LTS, TypeScript, Fastify |
| Frontend | **HTML + CSS + Vanilla JavaScript**; 2 file HTML, không framework/build frontend |
| Message Broker | RabbitMQ 4.x, `amqplib`, durable + persistent + publisher confirm |
| Database | PostgreSQL 18; `pg` + SQL migrations (không ORM) |
| Worker | **2 process/container độc lập**, prefetch 1, `noAck: false` |
| Transcript YouTube | `yt-dlp` CLI trong image worker; WebVTT parser; `ffmpeg`/`ffprobe` cho audio fallback |
| LLM thực | OpenAI Node SDK + **Responses API**; mặc định cấu hình `OPENAI_SUMMARY_MODEL=gpt-6-luna`, có thể đổi qua env khi model chưa được cấp quyền |
| Audio → transcript | OpenAI Audio Transcriptions API, `gpt-transcribe` (fallback khi không có captions) |
| Mock-LLM | Fastify service riêng; fault injection deterministic, call counter |
| Testing | Vitest + integration/test-driver scripts + Docker kill/restart thật |
| Infra | Docker Compose, pnpm workspaces, Git tags |
| Static files | Fastify Static phục vụ `/` và `/dashboard`; chỉ **một frontend**, hai trang; selector mode trên trang `/` bằng JavaScript thuần |

**Chi phí:** LLM và ASR thật có phát sinh chi phí. Test mặc định **không gọi dịch vụ trả phí**. Giới hạn độ dài input, thời lượng video, số lần gọi/chunk; không tự động chạy lại test bằng key thật.

**Nguồn kỹ thuật (tham khảo tại ngày viết):**
- yt-dlp: https://github.com/yt-dlp/yt-dlp#subtitle-options
- OpenAI Responses API: https://developers.openai.com/api/docs/guides/text
- OpenAI model catalog: https://developers.openai.com/api/docs/models
- OpenAI speech-to-text / 25 MB mỗi file: https://developers.openai.com/api/docs/guides/speech-to-text

## 3. Kiến trúc tổng thể

```text
BROWSER
  ├── GET /                  → index.html (YouTube Summarizer)
  └── GET /dashboard         → dashboard.html (Evidence Dashboard)
        │
        ▼
Fastify API
  ├── V0: inline transcript + Real LLM + DB commit → HTTP 200
  ├── POST /youtube/summaries (execution_mode: V0..V3) ─┐
  ├── POST /summaries         ├── PostgreSQL: videos/jobs/attempts/summaries
  ├── GET /summaries/:id      │
  └── V1–V3: publisher confirm ─┴──► RabbitMQ (summaries)
                                      │
                               ┌──────┴──────┐
                               ▼             ▼
                           Worker 1       Worker 2
                               │             │
                               └──────┬──────┘
                                      ▼
                           Resolve job.provider_mode
                                 │       │
                            real │       │ mock
                                 ▼       ▼
                        yt-dlp → transcript  Mock-LLM
                               │            (fault injection)
                     captions OR audio+ASR
                               │
                               ▼
                        OpenAI Responses API
                               │
                               ▼
                   PostgreSQL transaction COMMIT
                               │
                               ▼
                      RabbitMQ consumer ACK

Vitest / demo scripts → DB + RabbitMQ + Mock + Docker process logs
                      → test-results/runs/<run_id>/
                      → GET /api/evidence/* → Evidence Dashboard
```

**Container tối thiểu:** `api`, `worker-1`, `worker-2`, `mock-llm`, `postgres`, `rabbitmq` (**6 containers**). Browser dùng static HTML do API serve. Worker image cài `yt-dlp`, `ffmpeg` và `ffprobe`.

**Hai provider cùng core, khác với execution mode:**
- **User / REAL:** URL → transcript thật → LLM thật → summary thật. Người dùng có thể chọn V0 đồng bộ hoặc V1–V3 bất đồng bộ.
- **Test / MOCK:** seeded fixture video → Mock-LLM / fault config → assertions. Test driver chủ động gán `execution_mode`; test không phụ thuộc YouTube hoặc API key, tránh bị mạng/rate limit làm sai kết luận về RabbitMQ.
- `provider_mode` (`real`/`mock`) **không phải** `execution_mode` (`V0`–`V3`); hai trường độc lập. UI public **không** cho phép chọn mock.

## 4. Frontend — hai trang riêng biệt

### 4.1. Trang 1: YouTube Summarizer — `index.html` (`/`)

**Mục đích:** cảm giác như website tóm tắt YouTube thông thường, không phải dashboard vận hành.

**Wireframe tối giản:**

```text
┌─────────────────────────────────────────────────────────┐
│  ▶ YouTube Summarizer                 [Xem Dashboard]   │
├─────────────────────────────────────────────────────────┤
│                                                         │
│           Tóm tắt video YouTube bằng AI                 │
│   [ https://www.youtube.com/watch?v=...           ]     │
│                                                         │
│   Chế độ:  [V0] [V1] [V2] [V3*]                         │
│   (V3: async + retry/DLQ + crash-testing hooks)        │
│                                                         │
│   Ngôn ngữ: [Tiếng Việt v]   Độ dài: [Ngắn v]           │
│                 [ Tóm tắt video ]                       │
│                                                         │
│   ┌───────────────────────────────────────────────────┐ │
│   │ Thumbnail, title, channel, video duration        │ │
│   │ Mode V3 | Job J... | QUEUED → Lấy transcript →   │ │
│   │ Đang tóm tắt → DONE / DEAD_LETTERED               │ │
│   └───────────────────────────────────────────────────┘ │
│                                                         │
│   KẾT QUẢ TÓM TẮT                                     │
│   Tổng quan, điểm chính, kết luận; nếu có timestamp     │
│   thì hiển thị các liên kết nhảy tới đoạn YouTube.      │
│                                                         │
│   [Tóm tắt lại]  [Copy]  [Xem transcript]                │
└─────────────────────────────────────────────────────────┘
```

**Các thành phần UI:**
1. Input URL bắt buộc: nhận `youtube.com/watch?v=...`, `youtu.be/...`, `youtube.com/shorts/...`; validate và chuẩn hóa.
2. **Execution Mode Selector** dạng segmented control: `V0 | V1 | V2 | V3` (mặc định **V3**), luôn kèm một dòng mô tả cơ chế đang chọn; chỉ tác động đến request kế tiếp, **không đổi mode của job đã tạo**.
3. Chọn `language=vi|en`, `length=short|detailed`; nội dung tóm tắt có thể được dịch sang ngôn ngữ người dùng chọn.
4. Nút submit, disabled khi request đang gửi; **V0 trả `200` sau khi xử lý xong**, **V1–V3 trả `202` sau publisher confirm** rồi tiếp tục polling bằng `job_id`.
5. Preview metadata video (title, channel, thumbnail, duration) sau khi resolve.
6. **Chỉ với V1–V3**: poll `GET /summaries/:job_id` 1–2 giây/lần, báo trạng thái `QUEUED`, giai đoạn nội bộ `FETCHING_TRANSCRIPT` / `TRANSCRIBING_AUDIO` / `SUMMARIZING` / `RETRY_WAIT` (V2/V3) nếu có, `DONE`, `DEAD_LETTERED`. V0 hiện loading trong cùng HTTP request thay vì giả lập queue.
7. Khi `DONE`, hiển thị summary Markdown đã escape/sanitize; hỗ trợ copy và xem transcript; không giả mạo timestamp/citation nếu transcript không có timestamp.
8. Khi lỗi, nêu rõ nguyên nhân có thể hiểu được: URL không hợp lệ, video private, không thể lấy transcript, ASR không thành công, LLM tạm lỗi hoặc job dead-lettered.
9. Gửi lại cùng URL **tạo summary version mới** của cùng `video_id`; current summary lấy version cao nhất đã hoàn tất, bất kể mode tạo ra summary đó.
10. Có link điều hướng **“Xem Dashboard”** ở header; không ép người dùng phải xem log/queue để tóm tắt video.

**Lưu ý UX:** timeout polling ở browser không chuyển job thành thất bại; chỉ hiện “quá thời gian chờ giao diện, có thể kiểm tra lại theo Job ID”. Trình duyệt có thể refresh và tìm lại job qua URL `/?job=<id>`. V0 có thể chờ lâu và bị giới hạn bởi HTTP timeout; phải thông báo rõ thay vì gọi là lỗi RabbitMQ. Mode trong UI có thể lưu `localStorage` chỉ để nhớ lựa chọn mặc định của trình duyệt; **nguồn sự thật của job là DB**.

### 4.2. Trang 2: Evidence Dashboard — `dashboard.html` (`/dashboard`)

**Mục đích:** hiển thị minh chứng kiểm thử của bài Block 8 một cách trực quan; đây là dashboard thật nhưng **nhỏ, chỉ có những gì phục vụ bài**.

**Wireframe:**

```text
┌──────────────────────────────────────────────────────────────────────┐
│  Message Broker Evidence Dashboard              [Về trang tóm tắt] │
├──────────────────────────────────────────────────────────────────────┤
│  API ●   PostgreSQL ●   RabbitMQ ●   Worker-1 ●   Worker-2 ●       │
│                                                                      │
│  Main ready: 0  | Unacked: 0 | Retry: 0 | DLQ: 1 | Jobs DONE: 10    │
│                                                                      │
│  TEST RESULTS        [Filter: V0/V1/V2/V3] [Run v] [Refresh]    │
│  Case  Version  Expected              Actual            Result      │
│  H0    V1       done/1 call           ...               PASS        │
│  H1    V1       duplicate/no extra    ...               PASS        │
│  F1    V3       redelivered           ...               PASS        │
│  ...                                                                 │
│                                                                      │
│  [Chi tiết case đang chọn]                                           │
│    run_id • job_id • message_id • correlation_id                    │
│    Timeline: attempt 1 → retry 1s → attempt 2 → ...                │
│    PostgreSQL: attempts / summaries / job status                    │
│    RabbitMQ: queue snapshots / DLQ messages                         │
│    LLM: mock call count / provider mode                              │
│    Process: crash marker / killed PID / restart events              │
│    Assertions: [PASS] [PASS] [FAIL] ...                              │
│    [Xem/ tải evidence JSON]                                          │
└──────────────────────────────────────────────────────────────────────┘
```

**Các khối bắt buộc:**
- Top status: health API, DB, broker, worker-1/worker-2, mock; **không tự suy luận “healthy” nếu thiếu heartbeat/metrics**.
- Queue metrics: main ready/unacked, retry 1/3/9s, DLQ counts.
- Jobs summary: `QUEUED`, `DONE`, `DEAD_LETTERED`.
- Test table: `H0`, `H1`, `F1`…`F8`, application version, expected, actual, PASS/FAIL/NOT RUN.
- Case detail panel: attempts timeline + DB/queue/mock/process snapshots + từng assertion + liên kết raw evidence.
- Lọc theo case/**application version**/run; nút Refresh; có thể auto-refresh metrics sau 3–5 giây. **Đây là filter hiển thị, không thay đổi cấu hình server hoặc mode của job.**
- Khi chọn một case, hiển thị `execution_mode` thực tế của job đã được test; test runner ghi cứng mode cho từng case, không phụ thuộc selector hiện tại ở trang `/`.

**Quy tắc:** Dashboard **không tự gán PASS** chỉ vì job `DONE`. PASS lấy từ test-runner assertions thực thi và lưu ra JSON. Test chưa chạy = `NOT RUN`. Không thêm lệnh kill broker/worker vào browser; crash tests chạy từ CLI. **Dashboard có thể theo dõi real jobs**, nhưng số liệu về Mock-LLM / F8 phải được gắn nhãn chế độ MOCK, không tráo với chi phí và số lần gọi LLM thật.

## 5. Pipeline YouTube → Transcript → Real LLM

### 5.1. Khi người dùng gửi URL

1. Browser gọi `POST /youtube/summaries` với `youtube_url`, `execution_mode` (`V0`–`V3`) và `options`; mặc định server `V3` nếu client bỏ qua trường này.
2. API **validate YouTube URL**, chuẩn hóa để lấy YouTube video ID; upsert `videos` theo `(source='youtube', external_video_id)`, không tạo trùng video cho cùng link ở nhiều dạng URL.
3. Trong transaction cấp `summary_version` mới cho video, tạo `job` với `execution_mode` đã chọn, `provider_mode='real'`, `message_id` và `correlation_id`.
4. **V0:** API trực tiếp lấy transcript, gọi Real LLM, lưu summary và trả **HTTP 200** cùng kết quả; **không publish RabbitMQ, không có consumer ACK**. Lưu job/summary nếu thành công để giữ cùng mô hình dữ liệu và versioning.
5. **V1–V3:** API publish message persistent vào RabbitMQ bằng **publisher confirm** và verify routing; chỉ khi confirm thành công mới trả `202`. Nếu không confirm, trả `503` (job có thể vẫn tồn tại; đây là dual-write gap cần ghi nhận F6).
6. **V1–V3:** Worker claim job, ghi attempt, lấy transcript, gọi LLM, commit summary + `DONE`, cuối cùng ACK; các behavior retry/crash phụ thuộc `execution_mode` đã được lưu.
7. Browser hiển thị kết quả trực tiếp ở V0 hoặc poll job status ở V1–V3.

**Message chỉ chứa IDs/options**, tuyệt đối không chứa video binary, transcript dài hoặc API key.

### 5.2. Lấy metadata và captions bằng `yt-dlp`

Chạy bằng `child_process.spawn` với **argument array, KHÔNG dùng `exec("yt-dlp " + userInput)`**.

```bash
# Ví dụ dùng thủ công; ở code thật, URL được validate và các args truyền qua spawn()
yt-dlp --no-playlist --skip-download --dump-single-json "YOUTUBE_URL"

# Tải phụ đề thủ công và tự động, không tải video
yt-dlp \
  --no-playlist \
  --skip-download \
  --write-subs \
  --write-auto-subs \
  --sub-langs "vi.*,en.*" \
  --sub-format "vtt/best" \
  -o "tmp/jobs/%(id)s.%(ext)s" \
  "YOUTUBE_URL"
```

**Thực thi:**
- Mỗi job có working dir riêng, đặt giới hạn CPU/memory, disk quota, thời gian chạy và output bytes; kết thúc child process khi timeout. Đừng ghép URL trực tiếp vào shell command.
- Lấy `title`, `channel`, `duration`, `thumbnail`, `language` theo metadata; không tin filename/URL do người dùng tự đặt.
- Ưu tiên **manual subtitle trước auto-generated**, theo ngôn ngữ sẵn có (ví dụ `vi` trước `en`); nếu tiếng Anh thì LLM vẫn có thể tóm tắt tiếng Việt.
- Parse `.vtt`/`.srt` thành danh sách `[{start_ms,end_ms,text}]`; bỏ sequence/header/tags, nối các cues liền nhau, tránh lặp đoạn overlap do auto-caption; giữ timestamp nếu hợp lệ.
- Cache transcript theo video ID + ngôn ngữ và loại nguồn + thời gian cập nhật (có giới hạn); mỗi lần **yêu cầu summary mới** vẫn tạo version/job mới, không reuse summary để che F7.
- Không ghi transcript quá dài vào message. Lưu transcript ở DB/volume, chỉ truyền `job_id` giữa services.

**Giới hạn cần nói rõ:** `yt-dlp` *lấy phụ đề đã được cung cấp hoặc tự tạo bởi nền tảng*, **không tự nghe audio để chuyển thành text**. Một số video không có caption, không thể truy cập hoặc YouTube chặn bằng điều kiện mạng/quyền; không bảo đảm mọi URL đều thành công.

### 5.3. Fallback khi video không có subtitles

Nếu không tìm được phụ đề khả dụng (không phải lỗi auth/private):

```bash
# Audio-only; chỉ chạy khi cần fallback và quyền truy cập cho phép
yt-dlp \
  --no-playlist \
  -f "bestaudio/best" \
  -x --audio-format mp3 \
  -o "tmp/jobs/%(id)s.%(ext)s" \
  "YOUTUBE_URL"
```

- Kiểm tra audio stream bằng `ffprobe`; không có stream ⇒ `PermanentError(NO_AUDIO)`.
- File audio nén và chia nhỏ theo thời gian/kích thước bằng `ffmpeg`; **mỗi file gửi lên Speech-to-Text không quá 25 MB**. Giữ thứ tự chunks, tránh cắt giữa câu khi có thể.
- Gọi OpenAI Audio Transcriptions API với model mặc định `gpt-transcribe`; nhận text và ghép thành transcript; chỉ gắn timestamp nếu có được từ nguồn đáng tin (không tự dựng timestamp). Dữ liệu không thể transcribe thì báo lỗi.
- Có cấu hình `AUDIO_FALLBACK_ENABLED=true`; mặc định **bật trong real mode** nếu có API key, **tắt trong mock tests**. Giới hạn video duration, dung lượng và tổng chi phí; cleanup audio temp sau khi xử lý.
- Nếu điều kiện truy cập của YouTube không cho phép download/subtitle: báo lỗi tương ứng; không dùng cookie cá nhân/biện pháp vượt chặn không được người dùng cho phép.

### 5.4. Tóm tắt với LLM thật

- Adapter `OpenAISummarizer` gọi **Responses API** bằng SDK `openai` và `OPENAI_API_KEY` lấy từ server env; **không bao giờ đưa API key xuống browser**.
- Model qua env `OPENAI_SUMMARY_MODEL` (ví dụ `gpt-6-luna`, model rẻ và phù hợp cho tác vụ tóm tắt); có thể thay khi tài khoản không có quyền.
- Prompt yêu cầu: chỉ sử dụng nội dung transcript, tóm tắt **bằng ngôn ngữ được chọn**, không bịa chi tiết, trả phần *Tổng quan / Ý chính / Kết luận*, nếu có timestamp mới được dẫn timestamp.
- Với transcript dài, chia thành các đoạn theo token budget và time range; **map–reduce**: tóm tắt từng chunk → gộp final summary; có giới hạn tổng số LLM requests và token cost mỗi job.
- Lưu `provider`, `model`, token usage/cost estimate (nếu API trả), `transcript_source` (`youtube_manual`, `youtube_auto`, `audio_asr`), timestamp và job ID để truy vết.
- `429`, `5xx`, timeout của API LLM ⇒ `TransientError` có retry theo quy tắc bài; URL private, không audio, transcript unusable ⇒ `PermanentError`. Không nhận diện lỗi bằng cách regex message string; dùng status/code typed.
- Chấp nhận LLM **có thể bị gọi lại khi worker crash trước commit**; không tuyên bố exactly-once hoặc không phát sinh phí lặp.

### 5.5. Những điều dễ hiểu sai

- UI tóm tắt *nội dung lời nói/phụ đề*; không phân tích hình ảnh, slide hoặc vật thể xuất hiện nếu không được nói ra.
- Không cần download file video toàn bộ khi caption có sẵn.
- **F3 là kiểm thử permanent error**, không phải kiểm thử khả năng phát hiện audio thật. Test F3 dùng fixture `V9(has_audio=false)` và worker báo `NO_AUDIO` trước khi gọi Mock-LLM. Ở **real mode**, `NO_AUDIO` chỉ được kết luận khi kiểm tra audio stream trong nhánh fallback.
- F2/F4 không nên ép OpenAI API thật báo 429/503: cấu hình **Mock-LLM** trước test, để kiểm thử không tốn tiền, không bất định.

## 6. API Contract — giữ nguyên contract bài + mở rộng YouTube

### 6.1. API bài Block 8 (giữ nguyên)

| Method | Route | Vai trò |
|---|---|---|
| `POST` | `/summaries` | Input `{video_id,options}`; dùng video seed hoặc đã lưu, tạo job/version, publish confirm, trả `202`/`503`. |
| `GET` | `/summaries/:job_id` | `QUEUED`, `DONE`, `DEAD_LETTERED`, progress stage (bổ sung), summary/error. |
| `GET` | `/summaries/:job_id/attempts` | History attempts, worker, redelivery, time, result, typed error. |
| `GET` | `/videos/:video_id/summary` | Current summary của video, là **version cao nhất đã DONE**. |
| `POST` | `/admin/dlq/:message_id/replay` | Route do dự án đặt tên; lấy message thật trong DLQ, giữ `message_id`, audit replay. |
| `GET` | `/health` | API + dependency health (và worker/mock health theo endpoint bổ sung). |

### 6.2. API mở rộng cho trang YouTube [Bổ sung]

| Method | Route | Input / Output |
|---|---|---|
| `POST` | `/youtube/summaries` | `{youtube_url, execution_mode:'V0'|'V1'|'V2'|'V3', options:{language,length}}`; V0 → `200` kèm summary; V1–V3 → `202` kèm `job_id`/`status_url` sau confirm. Nếu thiếu mode, mặc định V3. |
| `GET` | `/videos/:video_id` | Metadata `title`, `channel`, `thumbnail`, `duration`, original URL, transcript source. |
| `GET` | `/summaries/:job_id/transcript` | Transcript đã chuẩn hóa của job (nếu có), có giới hạn output; chỉ dùng local demo. |
| `GET` | `/videos/:video_id/summary` | Hiển thị bản mới nhất đã `DONE` khi user re-summarize. |
| `POST` | `/baseline/youtube/summaries` | V0 synchronous benchmark (phục vụ version V0; không dùng làm path chính ở V3). |

**Ví dụ input:**

```json
{
  "youtube_url": "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
  "execution_mode": "V2",
  "options": { "language": "vi", "length": "short" }
}
```

**Response 202 (ví dụ cấu trúc, không phải ID thực):**

```json
{
  "job_id": "J42",
  "message_id": "M42",
  "video_id": "yt:dQw4w9WgXcQ",
  "summary_version": 2,
  "execution_mode": "V2",
  "status": "QUEUED",
  "status_url": "/summaries/J42"
}
```

**Response V0:** `200 {job_id, video_id, summary_version, execution_mode:"V0", status:"DONE", summary:{...}}`; lỗi synchronous trả mã HTTP phù hợp, không trả `202` và không dùng RabbitMQ.

**Lưu ý:** `POST /youtube/summaries` là adapter dành cho UI, dùng cùng core data model với `POST /summaries`, **không tạo hệ thống job thứ hai**. Để giữ đúng contract bài, `POST /summaries` dùng trong các test broker luôn là async (V1–V3), `202/503`; nếu test V0 thì gọi route baseline riêng. Không dùng selector của UI để thay đổi hành vi `POST /summaries` cho các test. `video_id` nội bộ có thể là UUID; `yt:...` ở ví dụ chỉ minh họa.

### 6.3. API đọc evidence cho Dashboard [Bổ sung]

| Method | Route | Vai trò |
|---|---|---|
| `GET` | `/api/evidence/overview` | Health + jobs status counts + queue counters + current version. |
| `GET` | `/api/evidence/runs` | Danh sách test runs, trạng thái, thời điểm, filter case/version. |
| `GET` | `/api/evidence/runs/:run_id` | Assertions, expected/actual, snapshots, attempts timeline, process logs refs. |
| `GET` | `/api/evidence/cases` | Ma trận H0/H1/F1–F8, latest run status hoặc `NOT RUN`. |
| `GET` | `/api/evidence/runs/:run_id/artifacts` | Metadata/path của evidence files đã được kiểm soát; không đọc tùy ý file hệ thống. |

**Chính sách:** Routes dashboard đọc từ `test-results` + snapshot DB/RabbitMQ; không cho browser chạy shell/Docker kill. Nếu cần live queue metrics, API dùng RabbitMQ Management HTTP API qua Docker network, không expose credentials xuống client.

### 6.4. APIs Mock-LLM [test-only]

`GET /mock/health`, `POST /mock/faults`, `DELETE /mock/faults`, `GET /mock/calls/:job_id`. Chỉ expose trong Docker network/local test, không từ internet; fault policy theo `test_run_id` hoặc job group được đăng ký **trước** khi tạo job.

## 7. PostgreSQL schema và data model

### 7.1. Bốn bảng nền tảng (bắt buộc)

| Bảng | Trường / constraint chính |
|---|---|
| `videos` | `id PK`, `source('fixture'|'youtube')`, `external_video_id`, `canonical_url`, `title`, `channel`, `duration_sec`, `thumbnail_url`, `has_audio NULLABLE`, `latest_version`, `created_at`; `UNIQUE(source,external_video_id)`. |
| `jobs` | `id PK`, `message_id UNIQUE NULLABLE` (V0 không có broker message), `video_id FK`, `version` (= summary version), **`execution_mode ENUM V0/V1/V2/V3`**, `status`, `stage`, `provider_mode('real'|'mock')`, `options JSONB`, `correlation_id`, `lease_owner`, `lease_until`, `replay_generation`, `last_error`, timestamps; `UNIQUE(video_id,version)`. |
| `summaries` | `id PK`, `job_id UNIQUE FK`, `video_id FK`, `version`, `content`, `language`, `model`, `transcript_source`, `created_at`. |
| `processing_attempts` | `id PK`, `job_id FK`, `message_id`, `attempt_no`, `replay_generation`, `worker_id`, `redelivered`, `started_at`, `finished_at`, `result`, `error_type`, `error_code`; `UNIQUE(message_id,attempt_no)`. |

### 7.2. Bảng bổ sung hợp lý

- `transcripts`: `id`, `video_id`, `job_id NULLABLE`, `language`, `source_type`, `text`, `segments JSONB`, `content_hash`, `created_at`. Dùng cho cache và hiển thị transcript; không đưa transcript vào RabbitMQ.
- `llm_invocations`: `id`, `job_id`, `attempt_id`, `provider`, `model`, `request_started_at`, `request_finished_at`, `outcome`, `input_tokens`, `output_tokens`, `estimated_cost`, `provider_request_id`; phục vụ audit, không thể dùng để chứng minh chính xác số request đã bị provider tính phí nếu process chết giữa request.
- `replay_events`: `message_id`, `job_id`, `generation`, `triggered_at`, `reason`, `outcome`.
- `test_runs` có thể lưu metadata trong DB hoặc file JSON; **source of truth của assertions là test-runner artifacts**, không suy đoán từ DB state một mình.

### 7.3. Invariants

1. `jobs.status` public chỉ gồm `QUEUED`, `DONE`, `DEAD_LETTERED`; `jobs.stage` dùng để báo tiến độ nội bộ, không phải trạng thái contract thay thế. `jobs.execution_mode` bất biến sau khi tạo; `provider_mode` độc lập với mode.
2. `processing_attempts.result` sau khi kết thúc gồm `SUCCEEDED`, `TRANSIENT_ERROR`, `PERMANENT_ERROR`, `DUPLICATE`, `CRASHED`.
3. `summaries.job_id UNIQUE`: tối đa một summary cho một job, cả khi redelivery.
4. Summary version tăng **trong DB transaction** theo `videos.latest_version`, không dùng `MAX()+1` ngoài transaction.
5. Current summary của video là **version lớn nhất đã `DONE`**, không phải job hoàn thành cuối cùng.
6. `attempt_no` tăng liên tục theo `message_id`, không reset khi restart/replay; retry budget tối đa 4 **trên một replay_generation**.
7. Mỗi attempt phải có record started được commit trước khi gọi external service; recovery/lease xác định attempt `CRASHED` nếu worker bị kill.
8. Hai worker phải atomic-claim `jobs` (lease/`UPDATE ... RETURNING`) để tránh cùng gọi LLM trên một job trong normal concurrency; không giữ DB transaction mở trong suốt network I/O.

### 7.4. Fixtures cho test

- `V1`: video mẫu bình thường, mock summary deterministic.
- `V7`: video mẫu phục vụ F7 (hai summary versions xử lý sai thứ tự).
- `V9`: `has_audio=false`, F3 `PermanentError(NO_AUDIO)` ngay tại worker trong **mock fixture mode**.
- Mỗi test sử dụng video/job/message hoặc `test_run_id` mới; không phụ thuộc dữ liệu của ca trước.

## 8. RabbitMQ topology, ACK, retry, replay

### 8.1. Queue topology

- Exchange `summaries.exchange` durable/direct.
- Main queue `summaries` durable.
- Retry: `summaries.retry` (1s), `summaries.retry.3s`, `summaries.retry.9s` (durable TTL + DLX back to main). Các queue bổ sung tách theo TTL để tránh head-of-line blocking.
- DLQ `summaries.dlq` durable.
- Persistent messages (`deliveryMode=2`), publisher confirm, verify routing (`mandatory` + return handling), `prefetch(1)`, `noAck:false`.

**Message contract (chỉ cho V1–V3):**

```json
{
  "message_id": "M42",
  "job_id": "J42",
  "video_id": "yt:dQw4w9WgXcQ",
  "version": 2,
  "execution_mode": "V2",
  "correlation_id": "C42",
  "created_at": "2026-11-14T06:00:00Z",
  "options": { "language": "vi", "length": "short" }
}
```

`provider_mode` và `execution_mode` **đều đọc lại từ `jobs` DB**; `execution_mode` trên payload chỉ để quan sát/diagnostics, phải kiểm tra khớp với DB và không được quyết định logic chỉ từ payload. Message không chứa video/audio/transcript/API key.

### 8.2. At-least-once + Manual ACK

**Luồng thành công (V1–V3; V0 không dùng RabbitMQ/ACK):**

```text
RabbitMQ sends delivery (Unacked)
  → Worker atomic claim + persist attempt started
  → (real) yt-dlp / transcript / LLM; hoặc (test) Mock-LLM
  → BEGIN SQL transaction
       INSERT summaries (UNIQUE job_id)
       UPDATE jobs SET status='DONE'
       UPDATE attempts SET result='SUCCEEDED', finished_at=now()
    COMMIT
  → channel.ack(delivery)
```

**Không ACK trước commit.** `publisher confirm` (publisher → broker) **khác** `consumer ACK` (consumer → broker). Ở V1 worker dùng single attempt; ở V2/V3 áp dụng retry có giới hạn và DLQ/replay theo mode. Runtime V1 trên code V3 vẫn dùng đường thoát lỗi an toàn (không retry; terminal + lưu lý do/đưa DLQ nếu cấu hình đã có) để tránh hot-loop — đây là safety behavior của bản cuối, không khẳng định Git tag `v1` từng hỗ trợ đầy đủ DLQ/replay.

| Sự kiện | Xử lý | Khi nào ACK? |
|---|---|---|
| Success | DB transaction lưu summary/job/attempt | Sau COMMIT |
| Duplicate đã DONE | Không gọi LLM, ghi `DUPLICATE` | Sau COMMIT record duplicate |
| Transient còn retry | Ghi lỗi, publish retry với confirm | Chỉ sau ghi DB + xác nhận broker nhận bản retry |
| Permanent error | Ghi lỗi, DLQ, `DEAD_LETTERED` | Chỉ sau ghi DB + xác nhận broker nhận DLQ |
| Hết 4 attempts | `DEAD_LETTERED` + DLQ | Như trên |
| Crash trước ACK | Không ACK | Broker giao lại khi connection đóng |
| Broker publish/DB transaction lỗi | Không giả vờ thành công | Không ACK; sẽ recovery/redelivery có kiểm soát |

**Giới hạn kiến trúc:** DB commit + RabbitMQ publish retry/DLQ không atomic. Nếu crash đúng khoảng hở giữa hai hệ thống, vẫn có thể có trạng thái không nhất quán; không tuyên bố đã giải quyết hoàn toàn. Ở normal handoff dùng publisher confirms và thứ tự ghi an toàn nhất có thể; đặt reconciliation/outbox vào phần mở rộng, không lén thêm để che F6.

### 8.3. Retry policy

- `TransientError`: LLM `429`, LLM `5xx`, LLM timeout, mạng tạm thời, yt-dlp/network tạm lỗi — retry **1s, 3s, 9s**, tối đa **4 attempts**.
- `PermanentError`: YouTube URL invalid, video inaccessible/private, audio không có, transcript/audio không xử lý được theo giới hạn, input không hợp lệ — không retry, đưa DLQ. Một số lỗi `yt-dlp`/YouTube có thể khó phân biệt; map theo code/structured signal đã biết và ghi `UNKNOWN_EXTERNAL_ERROR` nếu không chắc, tránh parse thông điệp tự do một cách tùy tiện.
- Phân biệt lỗi trong **giai đoạn `FETCH_TRANSCRIPT`, `TRANSCRIBE_AUDIO`, `SUMMARIZE`** trong attempt/evidence, nhưng vẫn là một job với một ACK cuối.
- Không `nack(requeue=true)` nóng liên tục. Delay phải do queue/scheduler thực thi.
- F2/F4 dùng Mock-LLM control, không gọi API thật để ép lỗi.

### 8.4. DLQ và replay

- DLQ lưu đủ `message_id`, `job_id`, `correlation_id`, `error_type`, `error_code`, `attempt_count`.
- Replay **giữ nguyên `message_id`**, tăng `replay_generation`, chuyển job `DEAD_LETTERED → QUEUED`, log audit; không xóa lịch sử attempts cũ.
- **RabbitMQ không cho lookup ngẫu nhiên message theo `message_id` trong queue.** Admin consumer cần duyệt DLQ có kiểm soát, lấy đúng delivery, publish lại main + wait confirm rồi ACK chính message DLQ đó; bảo toàn các message khác, tránh consumer khác chạy song song.
- Retry budget 4 attempts áp trên **mỗi replay_generation**; global `attempt_no` vẫn tăng qua replay.

### 8.5. Crash markers

- `before_llm_call`: trước adapter Mock/Real LLM; F1.
- `after_llm_before_commit`: sau khi LLM đã trả kết quả, trước DB commit; F8.
- `after_commit_before_ack`: sau COMMIT, trước `channel.ack`; F5.
- **Marker bổ sung F6:** `after_job_commit_before_publish` trên API để tái hiện dual-write gap.
- F1/F5/F8 phải kill **process/container thật**, không ném exception giả.

## 9. Mock-LLM và test isolation

**Không bỏ Mock-LLM dù sản phẩm dùng LLM thật.** Đây là điểm cốt lõi để test H0–F8 có thể lặp lại.

- `SummarizerProvider` interface gồm `generate({job, transcript?, options})` hoặc adapter nhất quán.
- `RealLLMProvider` dùng OpenAI; `MockLLMProvider` gọi mock service.
- `provider_mode='real'` đặt từ API YouTube; `provider_mode='mock'` chỉ từ fixture/test-only flow. Worker chọn theo **DB**, không tin frontend hoặc message.
- `execution_mode` được validate từ API public, mặc định `V3`, và ghi vào job tại thời điểm tạo; worker thực hiện theo mode DB. Test driver gửi mode riêng, không đọc state từ UI. Không cho người dùng chọn mock bằng selector.
- Mock đáp ứng latency, fault sequence, call counter theo `job_id`, config theo `test_run_id` được tạo **trước** khi publish job.
- Test fixture mock **không chạy yt-dlp**, không tải audio, không gọi OpenAI; muốn test yt-dlp/parser thì có bộ offline fixture VTT riêng.
- Mock server giữ call counter bền qua worker crash; `F8` kiểm chứng từ mock-server side chứ không chỉ worker log.
- Real user summary khác mock output: UI không gắn nhãn “demo summary” khi thực sự đã dùng OpenAI và transcript.

## 10. V0 → V3: development milestones **và** execution mode theo job

### 10.1. Version Mode Selector trên trang YouTube Summarizer

- UI hiển thị **V0 | V1 | V2 | V3**, mặc định **V3**. Một dòng mô tả bên dưới thay đổi theo lựa chọn. Khi bấm *Tóm tắt video*, JavaScript gửi `execution_mode` trong JSON body của `POST /youtube/summaries`.
- Selector **chỉ điều khiển job mới**, không đổi các job đang `QUEUED`/đang chạy. Có thể tạo job V1 và job V3 cùng lúc; mỗi worker đọc mode của từng job từ PostgreSQL.
- Browser không đặt `provider_mode`; public URL luôn đi qua `real` transcript + Real LLM. Mock chỉ dành cho test driver.
- Đây là **runtime compatibility/demo mode trên code V3**, không phải hot-swap source code/checkout Git tag. Giữ Git tags `v0`, `v1`, `v2`, `v3` để chứng minh quá trình phát triển thực tế.

| Mode | Luồng người dùng | Phản hồi HTTP | Khi gặp lỗi | Đặc điểm để demo |
|---|---|---|---|---|
| **V0 — Synchronous** | API trực tiếp lấy transcript + gọi LLM + commit DB | **`200` khi xong**, không `202` | Báo lỗi qua HTTP, không queue/retry | Đo request latency / `B0` |
| **V1 — Async + ACK** | API publish → RabbitMQ → worker → LLM → commit → ACK | **`202` sau publisher confirm**, sau đó polling | **Không retry tự động**; record lỗi, kết thúc an toàn theo chính sách V1-compatible của code V3 | 2 workers, manual ACK, duplicate, versioning |
| **V2 — Retry + DLQ** | Như V1, có retry queues + DLQ + replay | **`202`**, polling | Transient: 1/3/9s, max 4 attempts; permanent → DLQ | F2/F3/F4 |
| **V3 — Crash recovery** | Như V2; bổ sung crash hooks/observability phục vụ test | **`202`**, polling | Giữ retry + DLQ của V2; **không tự kill worker với user request** | F1/F5/F6/F8 thông qua test scripts |

**Bảo đảm an toàn ở mode V1:** nếu xử lý lỗi trên runtime V3, không được cố `nack(requeue=true)` lặp vô hạn hoặc để message treo. Tối đa một lần xử lý rồi chuyển terminal theo error-handling fallback an toàn (có thể DLQ do hạ tầng V3 dùng chung), **không bật retry 1/3/9s, không expose replay như một tính năng V1**. Ghi rõ đây không phải bản chụp 1:1 của code tại Git tag `v1`; nếu cần chấm đúng bản lịch sử, checkout tag riêng.

**V0 và SLO:** vì synchronous phụ thuộc `yt-dlp` + LLM thật nên có thể chậm và bị HTTP timeout; response của V0 và V1 không so sánh công bằng trên video mạng biến động. Để đo baseline theo đề, dùng **cùng Mock-LLM + fixture/delay cố định**, chạy 5 lần và báo `B0` riêng. V0 không publish message, không `message_id` broker và không có consumer ACK.

### 10.2. Mode selector khác với version của bản tóm tắt

- `execution_mode` trong `jobs` là `V0`/`V1`/`V2`/`V3` và **không sửa sau khi job được tạo**.
- `jobs.version` là **summary version** tăng dần cho cùng `video_id`, **không phải execution mode**. Ví dụ job `V1` có `summary_version=4` vẫn hợp lệ.
- `provider_mode` (`real` hoặc `mock`) hoàn toàn độc lập với execution mode. `provider_mode` chỉ được server/test driver quyết định, không do UI public kiểm soát.
- Dashboard dùng **filter version** để xem kết quả theo `application_version`/`execution_mode`; không làm thay đổi mode global, không có chức năng restart services hay trigger crash từ browser.

### 10.3. Lộ trình Git tags và các case

| Git tag / mốc | Tính năng được hoàn thành | Tests/mốc chứng minh |
|---|---|---|
| `v0` | Đồng bộ + baseline Mock với 5 requests | B0 |
| `v1` | RabbitMQ, publisher confirm, 2 workers, manual ACK, idempotency, summary versioning | H0, H1, F7 |
| `v2` | Typed error, retry 1/3/9s, 4 attempts, DLQ, replay | F2, F3, F4 |
| `v3` | Crash markers, kill process, broker restart, observe dual-write gap và duplicate LLM calls; **UI runtime mode selector** | F1, F5, F6, F8 |

- Test script luôn chọn mode thích hợp **theo case** (`H0/H1/F7 → V1`, `F2/F3/F4 → V2`, `F1/F5/F6/F8 → V3`), không phụ thuộc mode mà người dùng đang chọn trên trang `/`.
- Dashboard hiển thị `application_version`, `execution_mode` và `summary_version` ở những vị trí thích hợp, tránh nhầm nghĩa.
- Bản V3 vẫn chạy lại các regression tests của V1/V2 trên **cùng codebase** bằng mode per-job.

## 11. Test matrix / expected results

> Mỗi test tạo dữ liệu mới, có `run_id`, `test_run_id`, message/job độc lập; snapshots phải chụp tại thời điểm có ý nghĩa. **PASS nghĩa là case chứng minh đúng điều đề yêu cầu, kể cả khi chứng minh một khoảng hở chưa khắc phục.**

| Case | Loại / Version | Setup | Expected assertions |
|---|---|---|---|
| **H0** | Auto / V1 | Fixture V1, Mock success | `POST /summaries` 202 sau confirm; `DONE`; 1 `SUCCEEDED`, 1 summary, 1 Mock call; ack. |
| **H1** | Demo / V1 | Giao lại logical message đã `DONE` | 1 summary duy nhất, **không gọi Mock thêm**, ghi `DUPLICATE`, ack. |
| **F1** | Demo / V3 | Kill worker tại `before_llm_call` | Unacked redelivery, worker khác chạy lại → `DONE`; crash/attempt records có bằng chứng. |
| **F2** | Auto / V2 | Mock trả `429 → 503 → 200` | 3 attempts, delay ~1s và ~3s, cuối cùng `DONE`, không busy-loop. |
| **F3** | Auto / V2 | Fixture V9 `has_audio=false` | Worker trả `PermanentError(NO_AUDIO)` ngay, **0 Mock calls theo thiết kế**, 1 attempt, `DEAD_LETTERED`, DLQ có 1 logical message, không retry. |
| **F4** | Auto / V2 | Mock trả 503 liên tục | 4 attempts, delay ~1/3/9s, DLQ/`DEAD_LETTERED`; test replay giữ `message_id` và giữ nguyên attempt history. |
| **F5** | Demo / V3 | Kill tại `after_commit_before_ack` | `DONE` vẫn còn trong DB, redelivery thành `DUPLICATE`, chỉ 1 summary và 1 Mock call. |
| **F6** | Demo / V3 | (a) Restart broker khi message persistent còn pending; (b) kill API giữa job commit và publish | (a) Message survives restart; (b) **job `QUEUED` nhưng không có message** — minh chứng dual-write gap, không che gap. |
| **F7** | Auto / V1 | 2 jobs cho cùng V7, version 2 xong trước version 1 | Current summary luôn là version **cao nhất đã `DONE`**, không bị phiên bản cũ ghi đè. |
| **F8** | Demo / V3 | Kill tại `after_llm_before_commit` | Redelivery, Mock có thể được gọi **2 lần**, chỉ một summary cuối cùng, evidence call counter. |

**Automated:** H0, F2, F3, F4, F7 (`pnpm test:auto`).  
**Demo scripts:** H1, F1, F5, F6, F8 (`pnpm test:demo`).  
**All:** `pnpm test:all` (auto trước, demo tuần tự, vì demo có restart/kill hạ tầng).

### 11.1. Bằng chứng bắt buộc theo case

- **PostgreSQL:** job status/version, summaries count, attempts/results/timestamps.
- **RabbitMQ:** main ready/unacked, retries 1s/3s/9s, DLQ count, message IDs và publisher confirm evidence.
- **Mock-LLM:** call count + fault sequence + request timestamps.
- **Process events:** PID/container ID, crash marker, signal/kill timestamp, restart/connection recovery.
- **Assertions:** Boolean từng điều kiện + expected/actual; timestamp tolerance cho retry (không assert chính xác từng ms).
- **F6/F8:** lưu cả khoảng hở/trùng gọi, không ép dashboard tô xanh bằng cách bỏ qua hiện tượng đó.

### 11.2. Evidence JSON schema [Bổ sung]

```json
{
  "run_id": "f2-20261114-001",
  "case_id": "F2",
  "application_version": "V2",
  "execution_mode": "V2",
  "provider_mode": "mock",
  "status": "PASS",
  "expected": { "attempt_count": 3, "status": "DONE" },
  "actual": {
    "attempt_count": 3,
    "llm_call_count": 3,
    "retry_delays_ms": [1008, 3032],
    "job_status": "DONE"
  },
  "assertions": [
    { "name": "three processing attempts", "passed": true },
    { "name": "job DONE", "passed": true }
  ],
  "evidence": {
    "job_id": "...",
    "message_id": "...",
    "db_snapshot": "...",
    "queue_snapshot": "...",
    "mock_snapshot": "...",
    "process_events": []
  }
}
```

`test-results/latest.json` tổng hợp các case; `test-results/runs/<run_id>/` chứa raw snapshots/logs. Dashboard chỉ hiển thị các artifacts đã có, chưa chạy là `NOT RUN`.

## 12. Repo structure

```text
broker-lab/
├── apps/
│   ├── api/
│   │   ├── public/
│   │   │   ├── index.html             # Trang 1: YouTube Summarizer
│   │   │   ├── dashboard.html         # Trang 2: Evidence Dashboard
│   │   │   ├── css/
│   │   │   │   ├── common.css
│   │   │   │   ├── summarizer.css
│   │   │   │   └── dashboard.css
│   │   │   └── js/
│   │   │       ├── summarizer.js        # Selector V0–V3 + submit/poll
│   │   │       ├── dashboard.js
│   │   │       └── api-client.js
│   │   └── src/
│   │       ├── routes/
│   │       │   ├── youtube.ts
│   │       │   ├── summaries.ts
│   │       │   ├── videos.ts
│   │       │   ├── evidence.ts
│   │       │   ├── replay.ts
│   │       │   └── health.ts
│   │       ├── services/
│   │       │   ├── job-service.ts
│   │       │   ├── execution-mode.ts    # V0 direct / V1–V3 async policy
│   │       │   └── publisher-service.ts
│   │       └── main.ts
│   ├── worker/
│   │   └── src/
│   │       ├── main.ts
│   │       ├── consumer.ts
│   │       ├── processor.ts
│   │       ├── mode-policy.ts           # V1 no retry / V2,V3 retry
│   │       ├── job-claim.ts
│   │       ├── transcript/
│   │       │   ├── yt-dlp-runner.ts
│   │       │   ├── youtube-metadata.ts
│   │       │   ├── subtitle-parser.ts
│   │       │   ├── audio-fallback.ts
│   │       │   └── transcript-cache.ts
│   │       ├── summarizers/
│   │       │   ├── summarizer-provider.ts
│   │       │   ├── openai-summarizer.ts
│   │       │   ├── mock-summarizer.ts
│   │       │   └── chunking.ts
│   │       ├── retry.ts
│   │       ├── dead-letter.ts
│   │       └── crash-markers.ts
│   └── mock-llm/
│       └── src/
│           ├── main.ts
│           ├── fault-engine.ts
│           └── call-counter.ts
├── packages/
│   ├── database/
│   │   ├── migrations/
│   │   ├── repositories/
│   │   └── seed.ts
│   ├── messaging/
│   │   ├── connection.ts
│   │   ├── topology.ts
│   │   ├── publisher.ts
│   │   └── contracts.ts
│   └── shared/
│       ├── types.ts
│       ├── errors.ts
│       └── schemas.ts
├── tests/
│   ├── automated/           # H0, F2, F3, F4, F7
│   ├── demos/               # H1, F1, F5, F6, F8
│   ├── fixtures/
│   │   ├── captions/        # Offline VTT/SRT parser tests
│   │   └── videos/
│   └── helpers/
├── test-results/
│   ├── latest.json
│   └── runs/
├── infra/
│   ├── docker-compose.yml
│   ├── Dockerfile.worker    # Node + Python/yt-dlp + ffmpeg
│   └── rabbitmq/
├── docs/
│   ├── test-matrix.md
│   └── evidence/
├── .env.example
├── .gitignore
├── pnpm-workspace.yaml
├── package.json
├── README.md
└── plan.md
```

## 13. Environment & deployment

### 13.1. `.env.example` (không commit secrets)

```dotenv
NODE_ENV=development
PORT=3000
DATABASE_URL=postgres://broker:broker@postgres:5432/brokerlab
RABBITMQ_URL=amqp://guest:guest@rabbitmq:5672

# Real mode (API key chỉ tồn tại ở backend/worker)
OPENAI_API_KEY=
OPENAI_SUMMARY_MODEL=gpt-6-luna
OPENAI_TRANSCRIBE_MODEL=gpt-transcribe
AUDIO_FALLBACK_ENABLED=true
MAX_YOUTUBE_DURATION_SEC=7200
MAX_TRANSCRIPT_CHARS=300000
MAX_LLM_CALLS_PER_JOB=12
MAX_AUDIO_TOTAL_MB=200
YTDLP_TIMEOUT_SEC=120

# Execution mode mặc định khi public API không truyền
DEFAULT_EXECUTION_MODE=V3

# Test mode
MOCK_LLM_URL=http://mock-llm:4001
TEST_RUNS_DIR=/app/test-results
```

**Lưu ý:** Ví dụ `DATABASE_URL`/RabbitMQ là credentials cho Docker network lab, không dùng ngoài môi trường demo; đổi secret nếu deploy. Docker publish ports chỉ trên `127.0.0.1`; mọi admin/fault endpoint cũng chỉ trong local network. Dùng healthchecks, restart policy hợp lý; lưu PostgreSQL/RabbitMQ data vào volumes.

### 13.2. Local commands (dự kiến sẽ implement)

```bash
cp .env.example .env
# Điền OPENAI_API_KEY để chạy user flow thật
pnpm install
pnpm docker:up
pnpm db:migrate
pnpm db:seed

# User application:
#   http://127.0.0.1:3000/
# Evidence dashboard:
#   http://127.0.0.1:3000/dashboard

pnpm test:auto
pnpm test:demo
pnpm test:all
```

`pnpm docker:up`, `db:migrate`… là **scripts dự kiến cần tạo**, chưa được xác nhận tồn tại trước khi code hoàn tất.

### 13.3. Bảo mật và vận hành tối thiểu

- Validate YouTube URL bằng `URL` parser + allowlist chính xác hostname; từ chối URL tùy ý, redirect đáng ngờ và playlist/batch để giảm SSRF và lạm dụng.
- Spawn yt-dlp **không shell**, gắn timeout, cap đầu ra/temp disk, giới hạn process concurrency.
- Pin `yt-dlp`/Node dependency versions trong Docker lock/build để test dễ tái lập; YouTube thay đổi thường xuyên, có tài liệu cập nhật yt-dlp.
- Không log raw API keys, không đưa secrets xuống HTML/JS, không lưu transcript/audio lâu hơn cần thiết, xoá files tạm khi hoàn thành/thất bại.
- Chỉ xử lý video người dùng được phép truy cập và sử dụng; không vượt hạn chế của nền tảng.
- Có budget/số lần thử để tránh retry làm tăng chi phí; chỉ bật real integration smoke tests khi operator chủ động cho phép.

## 14. Implementation phases / Definition of Done

### Phase 1 — Foundation + V0

- [ ] Init pnpm monorepo, Fastify API, PostgreSQL/RabbitMQ/mock Compose, SQL migrations.
- [ ] Build Mock-LLM deterministic, typed error contracts, seeded V1/V7/V9.
- [ ] V0 synchronous benchmark **5 requests** bằng Mock-LLM, lưu `B0`/raw evidence; V0 trả `200`, không publish/ACK.
- [ ] Tag Git `v0`.

**Done:** `B0` có số đo lặp lại được; API/DB/mock boot ổn định.

### Phase 2 — V1 Async broker + core YouTube

- [ ] Persistent messages, confirms/routing, 2 worker, manual ACK after DB commit.
- [ ] Job claim/lease, idempotency `UNIQUE(job_id)`, attempts, versioning, public GET APIs.
- [ ] Implement `POST /youtube/summaries`, validate URL, upsert video.
- [ ] `yt-dlp` metadata + captions, VTT parser, transcript persistence.
- [ ] Real LLM Responses API adapter, prompt, basic chunking + simple summary output.
- [ ] Trang `index.html`: URL, options, **Version Mode Selector V0–V3 mặc định V3**, V0 `200`/V1–V3 `202` + polling, summary/result/errors.
- [ ] Lưu `jobs.execution_mode` bất biến; route xử lý V0 trực tiếp, V1 async; đồng nhất `summary_version` trên mọi mode.
- [ ] H0/H1/F7 bằng MOCK fixtures; tag `v1`.

**Done:** ít nhất một YouTube video **có phụ đề truy cập được** được tóm tắt bằng LLM thật; H0/H1/F7 pass qua mock path.

### Phase 3 — V2 Retry/DLQ + no-caption fallback

- [ ] Implement typed errors, retry queues TTL 1/3/9s, max 4 attempts, DLQ, replay giữ `message_id`; **policy retry chỉ bật khi execution_mode V2/V3**.
- [ ] Implement audio-only fallback bằng yt-dlp + ffmpeg + `gpt-transcribe`, kiểm soát file 25 MB/chunk.
- [ ] Thêm UI trạng thái transcript/audio/LLM và lỗi rõ ràng.
- [ ] Automated F2/F3/F4, replay evidence; tag `v2`.

**Done:** no-caption video có audio được transcribe nếu dịch vụ cho phép; lỗi vĩnh viễn chuyển DLQ; F2/F3/F4 pass.

### Phase 4 — V3 Crash / recovery demos

- [ ] 3 crash markers + API dual-write marker; **crash injection chỉ kích hoạt qua test driver, không do chọn V3 trên UI**.
- [ ] Test driver thực sự `docker kill` process, redelivery + broker persistence, restart logic.
- [ ] H1/F1/F5/F6/F8 demo scripts và snapshots.
- [ ] Tag `v3`; regression toàn bộ automated tests.

**Done:** F1/F5/F6/F8 và khoảng hở F6/F8 được tái hiện, bằng chứng lưu được.

### Phase 5 — Evidence Dashboard + polish

- [ ] Trang `dashboard.html` (HTML/CSS/Vanilla JS), separate navigation; **filter version/run/case chỉ để xem evidence**.
- [ ] API evidence summaries, live metrics, test runs, case detail, timeline, artifacts.
- [ ] `NOT RUN`/`PASS`/`FAIL` minh bạch; thời gian, số attempts và Mock calls chuẩn.
- [ ] Responsive cơ bản, README hướng dẫn chạy, `.env.example`, scripts, evidence export.
- [ ] Chạy `pnpm test:all` và real-path smoke test **có chủ đích** với URL YouTube có captions.

**Done:** demo được 2 trang và xem evidence của H0/H1/F1–F8, có hướng dẫn vận hành/tái chạy.

## 15. Acceptance criteria cuối cùng

- [ ] `http://127.0.0.1:3000/` nhận **link YouTube**, có **selector V0–V3 (default V3)** và tóm tắt nội dung **transcript thực**, bằng **LLM thật**.
- [ ] Nếu caption có sẵn, chỉ tải subtitle/metadata; nếu không, audio fallback chạy qua ASR hoặc báo lỗi trung thực.
- [ ] Trang `/dashboard` **riêng biệt** hiển thị live health/queues và case-by-case evidence, filter version **không làm đổi mode xử lý**.
- [ ] UI dùng **HTML/CSS/JS thuần**, không React/Next.js, không upload video.
- [ ] `POST /youtube/summaries` nhận `execution_mode` theo job: V0 **200 sau synchronous processing** (không broker/ACK), V1–V3 **202 sau confirm**; mode bất biến, V1 không retry, V2/V3 có retry, V3 không crash thật khi user chạy bình thường.
- [ ] API yêu cầu Block 8 vẫn còn; `POST /summaries` async confirm rồi mới 202, fail 503 khi không confirm.
- [ ] At-least-once, manual ACK sau COMMIT; duplicate không tạo summary mới và không gọi Mock-LLM thêm khi job đã DONE.
- [ ] 2 workers, durable/persistent, publisher confirm, idempotency, version highest DONE.
- [ ] Retry 1s/3s/9s, tối đa 4 attempts; permanent → DLQ; replay giữ `message_id`.
- [ ] V0 có baseline 5 requests; tag `v0`–`v3` có acceptance rõ.
- [ ] Tất cả 10 case H0/H1/F1–F8 có test scripts, expected/actual và evidence kiểm chứng.
- [ ] F1/F5/F8 kill thật, F6 broker persistence + dual-write gap được báo cáo, F8 LLM có thể gọi lặp được báo cáo.
- [ ] Test runner không phụ thuộc YouTube/API thật và không phát sinh phí; real-mode smoke tests chạy riêng.
- [ ] Secrets chỉ phía server; YouTube URL validation, timeout, sandbox/resource limits và temporary-file cleanup.

---

## 16. Ghi chú về tính đúng đắn

1. **At-least-once không đồng nghĩa exactly-once:** commit trước ACK bảo toàn kết quả ở happy path/redelivery, nhưng LLM có thể bị gọi lặp khi crash trước commit.
2. **F6 là minh chứng giới hạn**, không phải bắt buộc sửa bằng outbox; phải báo cáo rõ orphaned job nếu API sập sau DB commit trước broker publish.
3. **Không tóm tắt “video” theo nghĩa hình ảnh:** hệ thống chỉ có text từ caption/audio transcript. Nội dung không có trong transcript sẽ không được biết.
4. **Không thể cam kết mọi link YouTube:** video private/geo-blocked, CAPTCHA, không captions và không audio khả dụng, rate limits… có thể thất bại.
5. **Minh chứng dashboard phải là dữ liệu thật từ test runner**; mock faults chủ động chỉ áp dụng cho chế độ test. Kết quả sản phẩm thực dùng transcript thật + API LLM thật.
6. **Provider model có thể thay đổi theo tài khoản/API:** giữ model trong env; không hardcode giá, hạn mức hay giả định tất cả account có cùng quyền truy cập.

7. **Version Selector chỉ áp dụng cho job mới:** không có global switch; UI V3 = bật tính năng theo policy, không cố ý crash worker khi người dùng tóm tắt. Git tags vẫn là phương tiện xem source code theo từng mốc.
