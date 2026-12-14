# Hệ thống Đặt Sân với MCP và WebMCP

Ứng dụng web đặt sân minh họa kiến trúc kết hợp **REST Backend + SQLite**, **MCP Server (STDIO)** dùng với AI Agent bên ngoài trình duyệt (Codex, Claude Code, Cursor, Gemini CLI...) và **WebMCP (`document.modelContext` / `navigator.modelContext`)** dùng với AI Extension ngay trên trình duyệt.

Cả **MCP Server** và **WebMCP** đều cung cấp đủ **2 công cụ**:
1. **`tra_gio_trong`** (`readOnlyHint: true`): Tra cứu các khung giờ còn trống theo ngày và giờ bắt đầu tối thiểu. Chỉ đọc dữ liệu công khai, không giữ chỗ.
2. **`dat_san_nhap`** (`readOnlyHint: false`): Tạo một đơn đặt sân mới ở trạng thái **bản nháp (`draft`)**, **không xác nhận** và **không giữ chỗ**. Người dùng phải tự mở website và bấm **Xác nhận đặt sân** để giữ khung giờ chính thức.

---

## 1. Cấu trúc thư mục

```text
.
├── backend/
│   ├── db.js              # Schema SQLite (node:sqlite), partial unique index, seed & demo clock
│   ├── booking.service.js # Nghiệp vụ chung, BEGIN IMMEDIATE transaction, MIN_RESCHEDULE_HOURS = 3
│   └── server.js          # Express REST API, express-session cookie, kiểm tra Origin
├── mcp-server/
│   └── index.js           # MCP Server STDIO cung cấp `tra_gio_trong` và `dat_san_nhap` (đọc .env)
├── frontend/
│   ├── index.html
│   ├── vite.config.js     # Dev server http://localhost:5173, proxy /api -> http://127.0.0.1:3001
│   └── src/
│       ├── main.jsx
│       ├── App.jsx        # Trang đặt sân, bảng lịch trống, danh sách đơn nháp & đã xác nhận
│       ├── BookingForm.jsx# Xác nhận/hủy đơn nháp và đổi lịch cho đơn đã xác nhận
│       ├── webmcp.js      # Đăng ký `tra_gio_trong` và `dat_san_nhap` qua WebMCP + lớp tương thích
│       ├── api.js
│       └── styles.css
├── tests/
│   ├── backend.test.js    # Kiểm thử phân quyền, version, quy tắc 3 giờ, đơn nháp, đồng thời
│   ├── mcp.test.js        # Kiểm thử MCP STDIO (2 tool + xác thực từ .env) khi frontend tắt
│   └── webmcp.test.js     # Kiểm thử đăng ký/gọi/hủy 2 tool WebMCP qua AbortController
├── .env                   # Cấu hình cục bộ cho MCP Server (API_BASE_URL, DEMO_USER, DEMO_PASSWORD)
├── .env.example           # Mẫu file .env cho người clone dự án
├── .mcp.json              # Cấu hình MCP chuẩn chung (Claude Code, Cursor, Gemini CLI...)
├── .codex/config.toml     # Cấu hình MCP cấp dự án cho OpenAI Codex
├── .vscode/mcp.json       # Cấu hình MCP cho VS Code / GitHub Copilot
├── package.json
├── Report.md              # Báo cáo kiến trúc & 6 quyết định thiết kế (Markdown)
├── Report.html            # Báo cáo kiến trúc & 6 quyết định thiết kế (HTML độc lập)
└── README.md
```

---

## 2. Cài đặt và khởi chạy

### Yêu cầu môi trường
- **Node.js** >= 22.5 (đã kiểm thử trên **Node.js v26.13.1**, sử dụng SQLite tích hợp `node:sqlite`).
- **Trình duyệt**: Google Chrome / Microsoft Edge phiên bản hỗ trợ WebMCP (`document.modelContext` hoặc `navigator.modelContext`).

### Bước 1: Cài đặt thư viện và kiểm tra `.env`

```bash
npm install
```

Nếu chưa có file `.env` ở thư mục gốc, sao chép từ `.env.example`:

```env
API_BASE_URL=http://127.0.0.1:3001
DEMO_USER=minh
DEMO_PASSWORD=minh123
```

File `.env` này được `mcp-server/index.js` tự động đọc khi AI Agent gọi tool `dat_san_nhap` để đăng nhập lấy session cookie từ Backend (tạo đơn nháp cho tài khoản Minh mà không cần người dùng gõ mật khẩu vào khung chat).

### Bước 2: Khởi động ứng dụng

```bash
npm run dev
```

- **Backend API:** `http://127.0.0.1:3001` (tự động tạo `backend/demo.sqlite` và nạp dữ liệu mẫu khi chưa có DB).
- **Frontend:** `http://localhost:5173` (proxy `/api` về backend để dùng session cookie cùng origin).
- **Khôi phục DB sạch ban đầu:** Tắt server, xóa file `backend/demo.sqlite`, rồi chạy lại `npm run dev`.

### Tài khoản demo và dữ liệu mẫu

| Tên đăng nhập | Mật khẩu | Vai trò / Mục đích sử dụng | Đơn đặt sân có sẵn |
|---|---|---|---|
| `minh` | `minh123` | Tài khoản chính dùng trên web và cấu hình mặc định trong `.env` cho MCP Server | `DS-1042` (Sân 3, 2026-12-12 18:00, v7)<br>`DS-1050` (Sân 2, 2026-12-12 19:00, v1) |
| `nam` | `nam123` | Tài khoản phụ dùng để kiểm thử phân quyền (403) và tình huống người khác đặt trước khung giờ (409) | `DS-2001` (Sân 2, 2026-12-13 18:00, v1) |

- **Đồng hồ hệ thống mặc định:** `2026-12-03 10:02` (múi giờ `Asia/Ho_Chi_Minh`).
- **Khung giờ mỗi sân (Sân 1, Sân 2, Sân 3):** `18:00–19:00`, `19:00–20:00`, `20:00–21:00`.

### Chạy kiểm thử tự động & build

```bash
npm test          # Chạy toàn bộ backend.test.js, mcp.test.js, webmcp.test.js
npm run build     # Build production bundle bằng Vite
```

---

## 3. Bắt buộc bật WebMCP trên Chrome / Edge để dùng AI Extension

Để trình duyệt kích hoạt `document.modelContext` (hoặc `navigator.modelContext`) và cho phép AI Extension (như **WebMCP Agent** hoặc **Model Context Tool Inspector**) phát hiện và gọi 2 tool `tra_gio_trong`, `dat_san_nhap`:

1. Mở **Google Chrome** (hoặc **Microsoft Edge**) phiên bản hỗ trợ WebMCP.
2. Truy cập địa chỉ sau trên thanh URL:
   ```text
   chrome://flags/#enable-webmcp-testing
   ```
   *(trên Edge vào `edge://flags` và tìm **`WebMCP`**).*
3. Chuyển mục **WebMCP for testing** sang **Enabled**, sau đó bấm **Relaunch** để khởi động lại trình duyệt.
4. Truy cập ứng dụng tại **`http://localhost:5173`** (secure context) và đăng nhập bằng **`minh` / `minh123`**.
5. Quan sát góc trên bên phải thanh tiêu đề hiển thị nhãn xanh:
   **`WebMCP: Đã đăng ký 2 công cụ (document.modelContext)`** (hoặc `navigator.modelContext`).
6. Mở AI Extension hỗ trợ WebMCP (ví dụ **WebMCP Agent**) trên tab đang mở:
   - Hỏi: *"Kiểm tra giờ trống ngày 2026-12-13 từ 18:00"* → Extension tự gọi `tra_gio_trong` (`readOnlyHint: true`).
   - Yêu cầu: *"Đặt sân 1 ngày 2026-12-13 lúc 18:00"* → Extension gọi `dat_san_nhap` (`readOnlyHint: false`) và hiển thị hộp thoại **Approval required (Allow / Decline)** → bấm **Allow** → đơn nháp mới xuất hiện ngay trong mục **Đơn nháp chờ xác nhận** trên trang web.
   - Người dùng kiểm tra lại và tự bấm **Xác nhận đặt sân** trên website để lưu chính thức.

---

## 4. Kết nối MCP Server với AI Agent bất kỳ (tái hiện được trên mọi máy)

Dự án đi kèm sẵn 3 file cấu hình dùng **đường dẫn tương đối** để ai sau khi `git clone` đều kết nối được ngay:

- **`.codex/config.toml`**: dành cho **OpenAI Codex** (CLI và VS Code extension).
- **`.mcp.json`**: chuẩn chung cho **Claude Code, Cursor, Gemini CLI** và các Agent hỗ trợ `mcpServers`.
- **`.vscode/mcp.json`**: dành cho **VS Code / GitHub Copilot** (dùng `${workspaceFolder}`).

Nếu Agent của bạn yêu cầu đăng ký bằng lệnh CLI:

```bash
# OpenAI Codex
codex mcp add booking_lab --env API_BASE_URL=http://127.0.0.1:3001 -- node mcp-server/index.js

# Claude Code
claude mcp add booking_lab -e API_BASE_URL=http://127.0.0.1:3001 -- node mcp-server/index.js

# Gemini CLI
gemini mcp add booking_lab -e API_BASE_URL=http://127.0.0.1:3001 node mcp-server/index.js
```

Nếu không dùng IDE, bạn vẫn có thể kiểm thử MCP Server trực quan bằng MCP Inspector chính chủ:

```bash
npm run dev:backend
npx @modelcontextprotocol/inspector node mcp-server/index.js
```

### Luồng kiểm chứng nhanh với AI Agent (MCP)
1. Chạy `npm run dev` và đăng nhập Minh tại `http://localhost:5173`.
2. Hỏi Agent: *"Dùng tool `tra_gio_trong` kiểm tra giờ trống ngày 2026-12-13 từ 18:00."* → Trả về 8 khung giờ trống (Sân 2 lúc 18:00 đã bị Nam đặt) kèm ghi chú `"Không giữ chỗ"`.
3. Yêu cầu Agent: *"Đóng vai Minh đặt Sân 1 ngày 2026-12-13 lúc 18:00."* → Agent gọi `dat_san_nhap` (đăng nhập bằng `.env`), tạo đơn nháp `DS-xxxx` (`status: 'draft'`).
4. Chuyển sang tab trình duyệt `http://localhost:5173` → trang tự làm mới và hiển thị ngay đơn nháp `DS-xxxx` ở mục **Đơn nháp chờ xác nhận**, trong khi ô Sân 1 lúc 18:00 trên bảng lịch vẫn **Trống**. Người dùng tự bấm **Xác nhận đặt sân** để giữ sân chính thức.

---

## 5. Kết quả kiểm thử thực tế & Quan sát

- **`npm test` (Node.js v26.13.1, Windows): 9/9 PASS**
  - `tests/backend.test.js`: 5/5 PASS (lịch công khai không lộ dữ liệu cá nhân, 401/403/404/400, đổi lịch v7→v8, `VERSION_CONFLICT`, quy tắc 3 giờ `422`, `SLOT_UNAVAILABLE` `409`, 2 request đồng thời cùng slot, vòng đời đơn nháp `draft` → `confirmed` và lỗi `409` khi bị chiếm trước).
  - `tests/mcp.test.js`: 2/2 PASS (STDIO thật với 2 tool `tra_gio_trong` & `dat_san_nhap` khi frontend tắt, đăng nhập qua `.env`, tạo đơn nháp không giữ chỗ).
  - `tests/webmcp.test.js`: 2/2 PASS (đăng ký & gọi cả 2 tool trên `document.modelContext` và `navigator.modelContext`, từ chối khi chưa đăng nhập, cleanup qua `AbortController`).
- **`npm run build`: PASS** (Vite build thành công).
- **Kiểm thử thực tế trên trình duyệt (Edge/Chrome + extension WebMCP Agent):**
  - Trình duyệt đăng ký thành công 2 công cụ vào `document.modelContext`.
  - Phát hiện sự khác biệt chữ ký API giữa extension (`executeTool` truyền chuỗi JSON) và Chromium mới (`executeTool` yêu cầu `object`) → đã bổ sung bộ chuyển đổi tương thích nhẹ trong `frontend/src/webmcp.js`, giúp extension gọi thành công cả 2 tool.
  - Khi extension gọi `dat_san_nhap`, do có `readOnlyHint: false`, extension tự động bật hộp thoại `Approval required (Allow / Decline)` — minh họa trực quan cơ chế human-in-the-loop.

Xem phân tích chi tiết kiến trúc và **6 quyết định thiết kế** tại [Report.md](Report.md) hoặc [Report.html](Report.html).
