# PLAN — Lab đặt sân với MCP và WebMCP

## 1. Mục tiêu và phạm vi

Xây dựng ứng dụng đặt sân đơn giản, đủ yêu cầu lab. Dùng Codex trong VS Code để hỗ trợ viết code, **không tích hợp LLM hoặc Agent thật**. Thay lời gọi của Agent bằng mã kiểm thử, có nút bấm ngay trên website để trình diễn.

Yêu cầu từ [slide 15–16 của bài giảng](https://pub.nndkhoa9.win/webadv/w10/mcp-webmcp-interactive.html#15), diễn đạt lại:
- Website xem lịch, chỉnh lịch và xác nhận để lưu.
- MCP Server cung cấp công cụ tra cứu giờ còn trống.
- WebMCP tool trên trang đơn chuẩn bị bản nháp, không lưu lịch chính thức.
- Demo việc chuyển đơn trước khi xác nhận và việc khung giờ bị chiếm trước khi ghi.
- Nộp repository và README giải thích sáu quyết định thiết kế.

Demo Panel, cấu trúc API, stack và seed data dưới đây là lựa chọn triển khai của nhóm, không phải yêu cầu bắt buộc của giảng viên.

## 2. Stack và cấu trúc repo

- Frontend: React + Vite, JavaScript.
- Backend: Node.js + Express, JavaScript.
- Database: SQLite (ví dụ `better-sqlite3`), session cookie với `express-session`.
- MCP: SDK JavaScript/TypeScript, STDIO; chọn một phiên bản SDK tương thích và khóa dependency. Ví dụ bên dưới theo SDK v1 (`@modelcontextprotocol/sdk`).
- WebMCP: Browser API `document.modelContext` trên Chrome hỗ trợ. Không cần Chrome DevTools MCP hay extension để chạy test trong trang nếu có API khám phá/thực thi tool.
- Testing: Node.js test runner, test handler WebMCP và Demo Panel; không cần test framework nặng.
- Dùng npm workspaces hoặc một package.json gốc; có một lệnh `npm run dev` khởi động backend và Vite, proxy `/api` về backend để dùng cookie cùng origin. MCP Server do test client tự khởi động khi cần.

```text
booking-lab/
├── backend/
│   ├── server.js          # REST routes, session, demo routes
│   ├── db.js              # schema và reset/seed
│   ├── booking.service.js # nghiệp vụ chung
│   └── demo-mcp.js        # MCP Client dùng cho nút demo
├── mcp-server/
│   └── index.js           # MCP Server STDIO, tra_gio_trong
├── frontend/
│   ├── index.html
│   └── src/
│       ├── main.jsx
│       ├── App.jsx
│       ├── BookingForm.jsx
│       ├── DemoPanel.jsx
│       ├── webmcp.js      # handler và đăng ký tool
│       └── api.js
├── tests/
│   ├── backend.test.js
│   ├── mcp.test.js
│   └── webmcp.test.js
├── package.json
├── README.md
└── PLAN.md
```

## 3. Kiến trúc

```mermaid
flowchart TD
    A[Nút Test MCP] --> B[POST /api/demo/mcp]
    B --> C[MCP Client kiểm thử]
    C -->|STDIO tools/call| D[MCP Server: tra_gio_trong]
    D -->|GET /api/lich| E[Backend API]
    F[Nút Test WebMCP] --> G[WebMCP Browser API]
    G --> H[soan_doi_lich]
    H --> I[React Draft State]
    I --> J[Người dùng bấm Xác nhận]
    J -->|PUT /api/don/:id| E
    K[Nút Người khác đặt sân] --> L[Demo API]
    L --> M[Booking Service]
    E --> M
    M --> N[(SQLite)]
```

MCP Client kiểm thử thay Agent gửi yêu cầu MCP thật. WebMCP test harness thay Browser Agent gọi tool đã đăng ký. Hai luồng hoạt động độc lập; không bắt buộc phải gọi MCP trước WebMCP. Nút xác nhận là lối ghi chính thức của Minh, không tự bấm thay người dùng.

## 4. Phase 1 — Backend

### Database và dữ liệu mẫu

Ba bảng: `users(id, name)`, `courts(id, name)`, `bookings(id, user_id, court_id, date, start_time, status, version)`. Quy ước slot 60 phút vào giờ tròn; backend tính giờ kết thúc. Mỗi sân có slot từ 18:00 đến 21:00 (giờ bắt đầu 18, 19, 20). Thêm foreign key và unique index cho `(court_id, date, start_time)` với các đơn đang hiệu lực (`status = 'confirmed'`).

| Đơn | Chủ đơn | Sân | Ngày | Giờ | Version |
|---|---|---|---|---|---|
| DS-1042 | Minh | 3 | 2026-12-12 | 18:00 | 7 |
| DS-1050 | Minh | 2 | 2026-12-12 | 19:00 | 1 |
| DS-2001 | Nam | 2 | 2026-12-13 | 18:00 | 1 |

Đồng hồ demo: bắt đầu 2026-12-03 10:02, múi giờ Asia/Ho_Chi_Minh. Chọn giờ cố định để chạy lại demo bất kể ngày thực tế. Dùng database test/demo riêng. Khi demo xung đột, có thể hiển thị thời điểm 10:02 và 10:05 bằng đồng hồ demo; không cần chờ thật.

### API

| Method | Route | Chức năng |
|---|---|---|
| POST | `/api/login` | Đăng nhập demo Minh bằng tài khoản/test credential cố định, tạo session cookie |
| GET | `/api/me` | Xem người đang đăng nhập |
| GET | `/api/lich?ngay=...&tu_gio=...` | Lịch trống công khai, không trả dữ liệu cá nhân |
| GET | `/api/don` | Danh sách đơn của người đang đăng nhập |
| GET | `/api/don/:id` | Xem đơn thuộc quyền người dùng |
| PUT | `/api/don/:id` | Xác nhận đổi lịch |

Ví dụ `PUT /api/don/DS-1042`:

```json
{"san":1,"ngay":"2026-12-13","gio":"18:00","version":7}
```

Không nhận `userId` từ body để xác định quyền. Lấy danh tính từ session server. Demo credential chỉ dùng cục bộ, không triển khai công khai. Cookie HttpOnly, SameSite phù hợp; kiểm tra origin với các request ghi, bật Secure khi dùng HTTPS.

### Booking Service

- Validate ngày thật, giờ hợp lệ theo slot, sân tồn tại; không cho đổi sang thời điểm đã qua.
- Bắt đầu transaction ghi SQLite (ví dụ `BEGIN IMMEDIATE`). Đọc đơn và kiểm tra quyền sở hữu, trạng thái, version.
- Kiểm tra thời gian còn lại trước lịch hiện tại (quy tắc giả định 3 giờ trong bài giảng); giữ hằng số `MIN_RESCHEDULE_HOURS = 3` tại service, không sao chép ở frontend/tool.
- Kiểm tra slot đích còn trống, loại chính đơn đang đổi khỏi truy vấn xung đột. Cập nhật theo version, tăng version và commit; nếu lỗi thì rollback. Unique index là lớp bảo vệ cuối cùng.
- API tạo đơn giả lập cho Nam dùng cùng cơ chế kiểm tra slot/transaction, không sửa DB trực tiếp từ frontend.
- Kết quả: 200 thành công; 400 input sai; 401 chưa login; 403 sai quyền; 404 đơn không tồn tại; 409 `SLOT_UNAVAILABLE`, `VERSION_CONFLICT` hoặc trạng thái không hợp lệ; 422 `RESCHEDULE_TOO_LATE`.

## 5. Phase 2 — MCP Server thật + nút gọi MCP

### Tool contract

Tên: `tra_gio_trong`. Chỉ đọc, không giữ chỗ. Input `{ ngay, tu_gio }`, schema kiểm tra định dạng và giá trị hợp lệ. Handler gọi backend `GET /api/lich`, không truy cập trực tiếp SQLite. Output có `checked_at`, danh sách slot, ghi chú kết quả không giữ chỗ. `readOnlyHint: true` là mô tả hành vi, không phải cơ chế phân quyền.

Ví dụ output:

```json
{"checked_at":"2026-12-03T10:02:00+07:00","khung_gio_trong":[{"san":1,"gio":"18:00"}],"ghi_chu":"Không giữ chỗ"}
```

Đây là ví dụ rút gọn; khi chạy phải trả tất cả slot thỏa bộ lọc, không hardcode kết quả. MCP Server dùng STDIO; log vào stderr, không log tự do vào stdout.

### Nút Test MCP hoạt động thế nào?

Trình duyệt không tự chạy tiến trình Node/STDIO. Khi bấm nút, frontend gọi `POST /api/demo/mcp`. Backend chạy hàm test cố định, tạo MCP Client dùng `StdioClientTransport` để khởi động MCP Server, `listTools()` rồi `callTool()` và trả kết quả về giao diện. Không cần gõ lệnh MCP thủ công.

Ví dụ `backend/demo-mcp.js` (ESM, SDK v1, minh họa phần gọi client):

```js
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { fileURLToPath } from 'node:url';

export async function runMcpDemo({ ngay, tu_gio }) {
  const serverPath = fileURLToPath(new URL('../mcp-server/index.js', import.meta.url));
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [serverPath],
    env: { ...Object.fromEntries(Object.entries(process.env).filter(([, v]) => typeof v === 'string')) }
  });
  const client = new Client({ name: 'booking-demo', version: '1.0.0' });
  try {
    await client.connect(transport);
    const { tools } = await client.listTools();
    if (!tools.some(t => t.name === 'tra_gio_trong')) throw new Error('Tool không tồn tại');
    const result = await client.callTool({ name: 'tra_gio_trong', arguments: { ngay, tu_gio } });
    if (result.isError) throw new Error('MCP tool báo lỗi');
    return { tools: tools.map(t => t.name), result };
  } finally {
    await client.close();
  }
}
```

Khi triển khai, chỉ truyền env cần thiết (như `API_BASE_URL` và môi trường hệ điều hành cần để chạy Node), không chuyển bí mật không liên quan. Backend và MCP Server dùng chung cấu hình URL. Bổ sung timeout, dọn tiến trình kể cả khi kết nối lỗi, xử lý lỗi trên UI. Không nhận command, đường dẫn script hay tool name tùy ý từ client; không dùng shell. Express handler bất đồng bộ để backend vẫn phục vụ GET /lich từ MCP trong lúc chờ kết quả.

`tests/mcp.test.js` tái sử dụng `runMcpDemo()` để assert tool tồn tại, kết quả đúng và không ghi dữ liệu. Có thể chạy test khi frontend tắt để chứng minh MCP không phụ thuộc trang web.

## 6. Phase 3 — Frontend + WebMCP thật

### UI tối thiểu

Một trang React gồm bảng lịch, chọn đơn DS-1042/DS-1050, thông tin lịch chính thức + version, form bản nháp, nút Hủy và Xác nhận, Demo Panel và nhật ký. Hiển thị rõ lịch đã lưu khác lịch đang soạn.

State:

```js
const [booking, setBooking] = useState(null); // dữ liệu chính thức
const [draft, setDraft] = useState(null);     // bản nháp
// draft: { bookingId, baseVersion, san, ngay, gio }
```

### Tool `soan_doi_lich`

Input ví dụ:

```json
{"ma_don":"DS-1042","version":7,"san":1,"ngay":"2026-12-13","gio":"18:00"}
```

Handler validate input, đối chiếu mã đơn, version và ngữ cảnh phiên/trang đang mở; chỉ cập nhật `draft`. Không gọi PUT, không thay `booking`, không giữ chỗ. Trả kết quả `{ status: 'DRAFT_CREATED', saved: false }`. Tool làm thay đổi state, không phải thuần đọc.

Đăng ký tool bằng `document.modelContext.registerTool({name, description, inputSchema, execute, annotations}, {signal})` khi đơn đã tải và đúng phiên. Cleanup bằng AbortController khi đổi đơn, logout, unmount hoặc đổi version. Handler phải tự kiểm tra ngữ cảnh hiện tại để từ chối lời gọi cũ; việc unregister không tự hủy các callback đang chạy. Dùng chung hàm validate/soạn cho cả form và tool.

### Nút Test WebMCP hoạt động thế nào?

**Ưu tiên gọi WebMCP thật ngay trong trang** (không cần Agent hay Chrome DevTools MCP). Theo tài liệu Chrome hiện hành, code trong trang có thể khám phá tool bằng `getTools()` và gọi bằng `executeTool()` nếu browser hỗ trợ.

```js
export async function runWebMcpDemo(input) {
  const mc = document.modelContext;
  if (!mc?.getTools || !mc?.executeTool) {
    throw new Error('Trình duyệt chưa hỗ trợ gọi WebMCP trong trang');
  }
  const tools = await mc.getTools();
  const tool = tools.find(t => t.name === 'soan_doi_lich');
  if (!tool) throw new Error('Tool chưa được đăng ký cho đơn này');
  return await mc.executeTool(tool, input);
}
```

Đoạn code minh họa API nhận object (Chrome 155+ theo tài liệu thay đổi API); trên bản cũ cần kiểm tra signature và có thể cần JSON string. Kiểm tra browser ngay khi bắt đầu phát triển; dùng localhost/secure context và bật tính năng thử nghiệm WebMCP theo tài liệu Chrome nếu cần. Chờ đăng ký xong mới bật nút test. Hiển thị kết quả thực thi thật, không ghi PASS trước khi tool trả kết quả.

**Fallback nếu browser chưa hỗ trợ:** nút riêng `Test handler (mô phỏng)` gọi chính callback `execute` đã dùng để đăng ký tool, không viết lại handler. Hiển thị rõ `MOCK/HANDLER TEST – chưa kiểm thử Browser API`. Vẫn phải có code đăng ký WebMCP thật; fallback chỉ chứng minh logic bản nháp, không chứng minh WebMCP tích hợp thành công. Không tự chuyển sang mock khi lời gọi WebMCP thật báo lỗi nghiệp vụ.

### Xác nhận bản nháp

- Chuyển đơn/logout: xóa draft ngay, gỡ tool cũ, không hiển thị kết quả fetch cũ đến muộn.
- Xác nhận: kiểm tra draft thuộc đơn hiện tại; gửi PUT cùng `baseVersion`, khóa nút khi request đang chạy.
- Thành công: cập nhật booking từ response, xóa draft, refresh lịch.
- `SLOT_UNAVAILABLE`: giữ draft để chỉnh giờ, hiển thị lỗi, refresh lịch; lịch cũ không đổi.
- `VERSION_CONFLICT`: tải lại đơn, hủy/vô hiệu hóa draft cũ, yêu cầu soạn lại; không tự thay version rồi retry.

## 7. Phase 4 — Demo Panel (bấm nút thay chạy lệnh)

Panel chỉ hiển thị trong chế độ development/demo. Gợi ý bố cục:

```text
┌─ DEMO PANEL ──────────────────────────────────┐
│ WebMCP: Native / Handler test / Unsupported   │
│ [Test MCP: Tra giờ trống]                     │
│ [Test WebMCP: Soạn bản nháp]                   │
│ [A. Tạo bản nháp rồi chuyển đơn]               │
│ [B. Tạo bản nháp rồi để Nam đặt trước]          │
│ [Người khác đặt Sân 1, CN 18:00]               │
│ [Reset demo]                                 │
│ Nhật ký: request, tool result, version, lỗi    │
└───────────────────────────────────────────────┘
```

| Nút | Hành vi thật |
|---|---|
| Test MCP | POST `/api/demo/mcp` → client gọi MCP Server STDIO, hiển thị kết quả |
| Test WebMCP | Gọi `getTools()` + `executeTool()` với đơn đang mở và tham số mẫu; chỉ soạn draft |
| Test handler (mô phỏng) | Chỉ xuất hiện khi cần; kiểm thử callback, có nhãn rõ ràng |
| A. Chuyển đơn | Reset fixture nếu người dùng đồng ý, mở DS-1042, gọi WebMCP soạn, rồi chuyển DS-1050; assert draft cũ mất |
| B. Khung giờ bị chiếm | Reset fixture nếu người dùng đồng ý, gọi MCP tra cứu, WebMCP soạn DS-1042, gọi demo API để Nam đặt đúng slot; dừng trước xác nhận |
| Người khác đặt sân | POST `/api/demo/occupy` để backend tạo đơn Nam, cùng kiểm tra slot |
| Reset demo | POST `/api/demo/reset` reset DB test và clock, xóa state, tải lại đơn/lịch |

Các API demo chỉ bật khi `DEMO_MODE=true` và chạy local, yêu cầu session demo, kiểm tra origin; chỉ dùng DB fixture riêng. Không đưa endpoint reset/occupy vào production. MCP endpoint chỉ nhận tham số ngày/giờ, không cung cấp khả năng chạy lệnh tùy ý. Không cho chạy nhiều scenario song song, chặn nút khi đang chạy; reset chỉ khi không có thao tác đang chờ. Log theo kết quả thật.

### Kịch bản trình diễn

**Happy path:** Reset → Test MCP → Test WebMCP → kiểm tra lịch chính thức chưa đổi → tự bấm Xác nhận → lịch mới được lưu, version 7 thành 8.

**A – Chuyển đơn:** Bấm nút A → hệ thống tạo bản nháp DS-1042 rồi chuyển DS-1050 → draft bị hủy, nút xác nhận không thể lưu draft cũ. Thử gửi lại input chứa mã DS-1042 khi đang mở DS-1050: tool phải từ chối. Kiểm tra cả hai đơn chính thức không đổi. Có thể tách thành các nút bước để giảng viên quan sát.

**B – Slot bị chiếm:** Bấm nút B → MCP thấy Sân 1, 18:00 còn trống → WebMCP điền bản nháp → Nam đặt slot đó thành công trên backend → người dùng bấm Xác nhận → HTTP 409 `SLOT_UNAVAILABLE`; DS-1042 vẫn ở Sân 3, version 7. Draft giữ lại để chọn giờ khác. Nhật ký có thời điểm tra cứu và thời điểm ghi. Không giả lập 409 bằng điều kiện chỉ ở frontend.

## 8. Phase 5 — Tests và tiêu chí nghiệm thu

- [ ] Backend: đúng quyền, sai quyền, version cũ, vi phạm quy tắc 3 giờ, slot đã bị đặt.
- [ ] Hai request đồng thời đến cùng một slot: tối đa một thành công, không mất lịch cũ của request thất bại.
- [ ] MCP: `listTools`, `callTool`, kết quả thật khớp API, không ghi DB, frontend đóng vẫn chạy được bằng test script.
- [ ] WebMCP: đăng ký tool thật trên browser hỗ trợ; gọi qua API trong trang; draft đổi nhưng DB không đổi.
- [ ] Handler test: sai mã đơn/version, hủy draft khi chuyển đơn; phân biệt test handler với test tích hợp browser.
- [ ] Xác nhận: PUT thành công, version tăng đúng một; 409 hiển thị lỗi, giữ lịch cũ.
- [ ] Demo Panel: nút chạy được các tình huống, log thật, reset lặp lại được, không tự xác nhận lịch Minh.
- [ ] README có hướng dẫn khởi động, browser/version đã dùng, chế độ demo, các hạn chế và kết quả test thực tế.

## 9. Phase 6 — README và bàn giao

README trình bày sáu quyết định từ slide 16: mỗi mục có phương án chọn, phương án loại và hệ quả quan sát được.

| Quyết định | Chọn | Loại bỏ / minh chứng cần thu thập |
|---|---|---|
| Sở hữu dữ liệu | SQLite giữ lịch; React giữ draft gắn mã đơn/version | Không cho draft ghi DB; demo A |
| Quy tắc nghiệp vụ | Booking Service + transaction | Không kiểm tra riêng ở mỗi tool; demo B |
| Loại tool | MCP đọc, WebMCP sửa draft | Không tự lưu; so sánh trước/sau gọi tool |
| Quyền | Lịch trống public; thao tác đơn dùng session | Không tin userId của client; test sai quyền |
| Xung đột | Đọc lại dữ liệu khi ghi, 409 rõ nguyên nhân | Không tin snapshot; kiểm tra lịch cũ và draft |
| Coding agent | Codex viết code/test; nhóm chọn thiết kế và review | Ghi các sửa đổi thực tế, không bịa kết quả |

## 10. Thứ tự thực hiện (mục tiêu lab 120 phút)

| Giai đoạn | Phút dự kiến |
|---|---:|
| Backend + seed + transaction | 35 |
| MCP Server + MCP Client test | 20 |
| Frontend + WebMCP | 30 |
| Demo Panel | 15 |
| Kiểm thử, sửa lỗi và README | 20 |

Đây là phân bổ mục tiêu, không phải thời gian đã kiểm chứng. Kiểm tra hỗ trợ WebMCP từ đầu; nếu thiếu môi trường, ghi rõ giới hạn và dùng handler test để tiếp tục phát triển.

## 11. Cách chạy và yêu cầu cho Codex

Lần đầu cài dependency và khởi động project (có thể nhờ Codex chạy trong VS Code):

```bash
npm install
npm run dev
```

Các script trên là yêu cầu cần implement, không phải script đã có sẵn. Sau khi app mở, demo bằng nút trên UI; không cần chạy lệnh riêng cho từng tình huống. `npm test` vẫn nên có để kiểm thử tự động. MCP Server được test client tự khởi động/dọn dẹp.

**Yêu cầu Codex khi đọc PLAN.md:** thực hiện lần lượt các phase, giữ code đơn giản, không thêm LLM/Agent/Chrome DevTools MCP. Làm tool thật và gọi bằng test harness thật khi môi trường cho phép. Không dùng dữ liệu hardcode thay cho response API, không dựng kết quả PASS giả. Sau mỗi phase chạy test khả dụng và báo lỗi/giới hạn. Ưu tiên chức năng, tính nhất quán và khả năng demo trước trang trí giao diện. Không cần triển khai thêm tính năng ngoài phạm vi.

## Tài liệu tham khảo

- [Đề lab, slide 15](https://pub.nndkhoa9.win/webadv/w10/mcp-webmcp-interactive.html#15)
- [Quyết định thiết kế, slide 16](https://pub.nndkhoa9.win/webadv/w10/mcp-webmcp-interactive.html#16)
- [MCP SDK v1 – Client](https://ts.sdk.modelcontextprotocol.io/client.html)
- [WebMCP – Chrome for Developers](https://developer.chrome.com/docs/ai/webmcp/)
- [WebMCP API updates](https://developer.chrome.com/docs/ai/webmcp/updates)
- [WebMCP JavaScript tools – hướng dẫn getTools/executeTool và lifecycle](https://github.com/GoogleChrome/modern-web-guidance/blob/main/skills/modern-web-guidance/guides/webmcp/agentic-javascript-tools.md)

Plan này chưa triển khai hoặc chạy thử trên máy của nhóm. API WebMCP còn thay đổi theo phiên bản Chrome; kiểm tra tính tương thích thực tế trước khi demo.
