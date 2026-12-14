# Báo cáo Kiến trúc và Quyết định Thiết kế — Ứng dụng Đặt Sân với MCP và WebMCP

## Thông tin nhóm thực hiện

| Nhóm | MSSV | Họ và tên |
|---|---|---|
| 5 | 23127271 | Võ Ngọc Bích Trâm |
| 5 | 23127158 | Nguyễn Thanh Gia Bảo |
| 5 | 23127207 | Đặng Đăng Khoa |
| 5 | 23127006 | Trần Nguyễn Khải Luân |
| 5 | 23127179 | Nguyễn Bảo Duy |

## Video trình diễn

- **Video demo MCP (AI Agent kết nối MCP Server):** [https://youtu.be/CLdXLmnaR5k](https://youtu.be/CLdXLmnaR5k)
- **Video demo WebMCP (AI Extension trên trình duyệt):** [https://youtu.be/aq5n78LYGvw](https://youtu.be/aq5n78LYGvw)

---

## 1. Kiến trúc tổng quan

Nhóm xây dựng ứng dụng đặt sân dựa trên nguyên tắc mọi dữ liệu và quy tắc nghiệp vụ đều tập trung tại một máy chủ backend duy nhất. Từ máy chủ này, hệ thống phục vụ đồng thời ba cách tương tác khác nhau:

1. Người dùng thao tác trực tiếp trên trang web đặt sân.
2. Trợ lý AI chạy ngoài trình duyệt (như Codex, Claude Code hoặc Cursor) kết nối với hệ thống thông qua MCP Server.
3. Tiện ích AI chạy ngay trong trình duyệt (như WebMCP Agent) tương tác với trang web thông qua WebMCP.

### 1.1. Sơ đồ kiến trúc tổng quan

```mermaid
flowchart TD
    subgraph Browser["Trình duyệt web (localhost:5173)"]
        User["Người dùng (Minh)"]
        UI["Trang web đặt sân (React)"]
        WebMCP["Công cụ WebMCP trên trang\n- Xem lịch trống\n- Tạo đơn nháp"]
        Ext["Tiện ích AI trên trình duyệt\n(WebMCP Agent)"]

        User -->|Xem lịch, tạo đơn, bấm xác nhận| UI
        Ext -->|Gọi công cụ đã đăng ký| WebMCP
        WebMCP -->|Cập nhật danh sách đơn nháp| UI
    end

    subgraph External["Môi trường ngoài trình duyệt"]
        Agent["Trợ lý AI (Codex / Claude / Cursor)"]
        MCP["MCP Server\n- Xem lịch trống\n- Tạo đơn nháp"]
        Env["Tệp .env\n(Tài khoản demo của Minh)"]

        Agent -->|Giao tiếp MCP qua STDIO| MCP
        Env -.->|Cung cấp tài khoản đăng nhập| MCP
    end

    subgraph Server["Máy chủ Backend (127.0.0.1:3001)"]
        API["API dịch vụ đặt sân (Express)"]
        Service["Lớp xử lý nghiệp vụ\n(Kiểm tra quyền, giờ, phiên bản)"]
        DB[("Cơ sở dữ liệu SQLite\nLưu đơn chính thức và đơn nháp")]

        API --> Service
        Service --> DB
    end

    UI -->|Gửi yêu cầu kèm cookie phiên| API
    WebMCP -->|Gửi yêu cầu kèm cookie phiên| API
    MCP -->|Đăng nhập lấy phiên rồi gọi API| API
```

### 1.2. Giải thích sơ đồ

Hệ thống được chia thành ba khu vực chính với trách nhiệm rõ ràng:

- **Khu vực trình duyệt:** Trang web React hiển thị bảng lịch sân còn trống, biểu mẫu đặt sân mới và danh sách đơn của người dùng (tách rõ đơn nháp chờ xác nhận và đơn đã xác nhận). Ngay khi trang web mở lên, trang tự đăng ký hai công cụ WebMCP là `tra_gio_trong` và `dat_san_nhap` vào trình duyệt. Khi tiện ích WebMCP Agent gọi công cụ tạo đơn nháp, trang web dùng luôn phiên đăng nhập hiện tại của người dùng để gửi yêu cầu lên máy chủ, sau đó làm mới danh sách để đơn nháp hiện ra ngay trên màn hình.
- **Khu vực ngoài trình duyệt:** MCP Server chạy như một tiến trình độc lập để các trợ lý AI như Codex kết nối qua giao thức STDIO. MCP Server cũng cung cấp đúng hai công cụ `tra_gio_trong` và `dat_san_nhap`. Điểm quan trọng là MCP Server không mở trực tiếp tệp cơ sở dữ liệu mà luôn gọi qua API của máy chủ backend, đảm bảo mọi yêu cầu đều đi qua cùng một bộ kiểm tra.
- **Khu vực máy chủ backend và cơ sở dữ liệu:** Máy chủ Express quản lý phiên đăng nhập bằng cookie an toàn và chuyển mọi thao tác đọc, ghi về lớp xử lý nghiệp vụ trung tâm. Cơ sở dữ liệu SQLite lưu cả đơn đã xác nhận lẫn đơn nháp, nhưng chỉ áp dụng ràng buộc không trùng giờ cho những đơn đã xác nhận. Nhờ vậy, một đơn nháp có thể hiển thị trên giao diện để người dùng xem lại mà không chiếm chỗ của người khác.

### 1.3. Luồng xử lý khi khung giờ bị người khác đặt trước

```mermaid
sequenceDiagram
    participant AI as Trợ lý AI / Tiện ích trình duyệt
    participant Server as Máy chủ Backend và SQLite
    participant Minh as Người dùng (Minh)

    AI->>Server: Lúc 10:02, kiểm tra giờ trống ngày 2026-12-13
    Server-->>AI: Sân 1 lúc 18:00 còn trống (kèm ghi chú không giữ chỗ)

    AI->>Server: Lúc 10:02, tạo đơn nháp Sân 1 lúc 18:00 cho Minh
    Server-->>AI: Đã tạo đơn nháp (chưa xác nhận, chưa giữ chỗ)

    Note over Server: Lúc 10:05, Nam đặt chính thức Sân 1 lúc 18:00

    Minh->>Server: Minh mở web và bấm Xác nhận đặt sân
    Server-->>Minh: Từ chối với lỗi 409 vì Sân 1 lúc 18:00 đã có người đặt
```

Sơ đồ trên cho thấy hệ thống không bao giờ tin vào kết quả kiểm tra giờ trống ở thời điểm cũ. Khi Minh bấm nút xác nhận, máy chủ luôn kiểm tra lại trạng thái mới nhất trong cơ sở dữ liệu rồi mới quyết định cho lưu hay từ chối.

---

## 2. Sáu quyết định thiết kế kiến trúc

### Quyết định 1: Sở hữu dữ liệu đã lưu và bản nháp

> *Thành phần nào sở hữu lịch đã lưu, thành phần nào sở hữu bản nháp; bản nháp gắn với đối tượng nào và bị hủy khi nào?*

**Phương án nhóm chọn:**
Cơ sở dữ liệu SQLite là nơi duy nhất sở hữu lịch đặt sân chính thức. Trong bảng `bookings`, các đơn đã chốt mang trạng thái `confirmed` và chịu ràng buộc duy nhất theo sân, ngày và giờ bắt đầu (`WHERE status = 'confirmed'`). Đối với bản nháp, nhóm tách làm hai trường hợp rõ ràng:
- Khi trợ lý AI tạo một đơn đặt sân mới bằng công cụ `dat_san_nhap`, máy chủ lưu đơn đó trong SQLite với trạng thái `draft` và gắn với tài khoản của người dùng đang đăng nhập. Vì ràng buộc duy nhất chỉ áp dụng cho đơn `confirmed`, đơn nháp này không giữ chỗ và không làm thay đổi bảng lịch trống. Đơn nháp chỉ biến mất khi người dùng bấm nút hủy đơn nháp, hoặc chuyển sang `confirmed` khi người dùng bấm xác nhận.
- Khi người dùng muốn đổi giờ cho một đơn đã xác nhận, bản nháp đổi lịch chỉ nằm trong trạng thái tạm của giao diện React và gắn chặt với mã đơn cùng số phiên bản hiện tại. Bản nháp đổi lịch này sẽ bị xóa ngay lập tức khi người dùng chuyển sang xem đơn khác, đăng xuất, bấm hủy bản nháp, lưu thành công hoặc gặp lỗi lệch phiên bản.

**Phương án bị loại:**
Nhóm không cho phép bản nháp khóa tạm khung giờ trong cơ sở dữ liệu vì điều đó sẽ chặn người dùng khác đặt sân thật. Nhóm cũng không lưu bản nháp đổi lịch dùng chung cho cả trang mà không gắn mã đơn, vì người dùng có thể vô tình xác nhận nhầm thay đổi của đơn cũ sang đơn mới.

**Kết quả quan sát được khi trình diễn:**
Trong cả hai video demo, khi Codex hoặc WebMCP Agent tạo đơn nháp cho Sân 1, đơn nháp mới lập tức hiện ở mục "Đơn nháp chờ xác nhận" của Minh, nhưng ô Sân 1 trên bảng lịch công khai vẫn hiển thị là "Trống". Khi Minh đang soạn đổi lịch cho đơn `DS-1042` rồi bấm chuyển sang đơn `DS-1050`, phần bản nháp cũ biến mất ngay và lịch đã lưu của cả hai đơn vẫn giữ nguyên.

---

### Quyết định 2: Nơi kiểm tra quyền, phiên bản và khung giờ đặt

> *Kiểm tra quyền, phiên bản và khung giờ đặt ở đâu để giao diện và hai công cụ cho cùng kết quả?*

**Phương án nhóm chọn:**
Nhóm đặt toàn bộ logic kiểm tra tập trung tại một lớp nghiệp vụ duy nhất trên máy chủ (`backend/booking.service.js`). Mọi thao tác tạo đơn, xác nhận đơn nháp và đổi lịch đều chạy bên trong giao dịch ghi của SQLite (`BEGIN IMMEDIATE`). Tại đây, máy chủ kiểm tra ngày giờ hợp lệ, quyền sở hữu đơn, số phiên bản, quy tắc phải đổi lịch trước giờ đá ít nhất 3 tiếng (`MIN_RESCHEDULE_HOURS = 3`) và tình trạng trùng giờ. Cả giao diện web, MCP Server và WebMCP đều phải gọi về cùng một bộ API của máy chủ này.

**Phương án bị loại:**
Nhóm không cho MCP Server mở trực tiếp tệp SQLite để tự đọc ghi riêng, và cũng không viết lại các quy tắc như kiểm tra 3 tiếng hay kiểm tra trùng lịch ở giao diện hoặc ở từng công cụ AI.

**Kết quả quan sát được khi trình diễn:**
Khi tra cứu cùng một ngày, bảng lịch trên web, công cụ MCP và công cụ WebMCP luôn trả về danh sách khung giờ trống giống hệt nhau. Trong bài kiểm thử tự động gửi hai yêu cầu đổi lịch cùng lúc vào một khung giờ, máy chủ chỉ cho phép đúng một yêu cầu thành công, còn yêu cầu thứ hai nhận mã lỗi `409` và giữ nguyên lịch ban đầu.

---

### Quyết định 3: Phân loại công cụ chỉ đọc và công cụ thay đổi trạng thái

> *Công cụ nào chỉ đọc, công cụ nào thay đổi trạng thái; vì sao công cụ WebMCP và MCP không được tự lưu chính thức?*

**Phương án nhóm chọn:**
Nhóm cung cấp đúng hai công cụ giống nhau về mặt ý nghĩa trên cả MCP Server và WebMCP:
- Công cụ `tra_gio_trong` chỉ đọc dữ liệu lịch trống công khai và được khai báo là `readOnlyHint: true`. Công cụ này không làm thay đổi bất kỳ dữ liệu nào và luôn trả kèm ghi chú "Không giữ chỗ".
- Công cụ `dat_san_nhap` có thay đổi trạng thái vì nó tạo ra một đơn nháp mới, nên được khai báo là `readOnlyHint: false`. Tuy nhiên, công cụ này chỉ dừng lại ở bước ghi nháp và hoàn toàn không có quyền gọi API xác nhận chính thức.

Nhóm không cho phép công cụ AI tự lưu lịch chính thức vì việc đặt sân ảnh hưởng trực tiếp đến tài nguyên dùng chung và lịch sinh hoạt thật của người dùng. Nếu trợ lý AI hiểu nhầm ngày giờ hoặc dựa vào thông tin đã cũ, người dùng sẽ mất quyền kiểm soát. Việc tách riêng bước AI soạn nháp và bước người dùng tự bấm xác nhận đảm bảo con người luôn là người quyết định cuối cùng.

**Phương án bị loại:**
Nhóm không gắn nhãn chỉ đọc cho công cụ tạo đơn nháp, và không xây dựng công cụ `xac_nhan_dat_san` để tránh việc AI tự chốt lịch thay người dùng.

**Kết quả quan sát được khi trình diễn:**
Khi thử nghiệm trên trình duyệt với tiện ích WebMCP Agent, công cụ `tra_gio_trong` tự động chạy ngay lập tức mà không làm phiền người dùng. Ngược lại, khi yêu cầu đặt sân, tiện ích nhìn thấy cờ `readOnlyHint: false` của `dat_san_nhap` nên tự động hiện hộp thoại yêu cầu xác nhận (`Allow` / `Decline`). Sau khi người dùng bấm `Allow`, đơn mới vẫn chỉ ở trạng thái bản nháp và chỉ trở thành đơn chính thức khi người dùng tự bấm nút "Xác nhận đặt sân" trên trang web.

---

### Quyết định 4: Nguồn cấp quyền ở mỗi lối vào

> *Nguồn cấp quyền ở mỗi lối vào: phiên của trang, thông tin xác thực của MCP Server, hoặc không yêu cầu vì dữ liệu công khai.*

**Phương án nhóm chọn:**
Nhóm phân chia nguồn cấp quyền theo đúng đặc điểm kỹ thuật của từng lối vào:
- **Tra cứu lịch trống (`GET /api/lich`):** Lối vào này phục vụ dữ liệu công khai nên không yêu cầu đăng nhập. Tuy nhiên, phản hồi chỉ cho biết khung giờ nào còn trống và tuyệt đối không trả về mã đơn hay tên người đã đặt.
- **Trang web và WebMCP (`dat_san_nhap`):** Cả hai chạy trong cùng một tab trình duyệt nên dùng trực tiếp cookie phiên đăng nhập (`HttpOnly`, `SameSite=Lax`) mà người dùng đã có sau khi đăng nhập tài khoản Minh. Nhờ vậy, tiện ích AI trên trình duyệt không cần biết mật khẩu của Minh.
- **MCP Server (`dat_san_nhap`):** Vì MCP Server chạy ngoài trình duyệt và không có sẵn cookie của người dùng, nhóm đặt tài khoản demo cục bộ trong tệp `.env`. Khi trợ lý AI gọi `dat_san_nhap`, MCP Server đọc tệp `.env` để đăng nhập với máy chủ, nhận cookie phiên thật rồi mới gửi yêu cầu tạo đơn nháp.

Tại máy chủ backend, mọi thao tác xem hoặc sửa đơn đều lấy danh tính từ phiên đăng nhập trên server chứ không tin thông tin người dùng gửi lên từ phía client.

**Phương án bị loại:**
Nhóm không cho phép client tự gửi kèm `userId` trong nội dung yêu cầu để mạo danh người khác, không mở công khai API tạo đơn nháp, và không dựa vào nhãn `readOnlyHint` để bảo mật.

**Kết quả quan sát được khi trình diễn:**
Trong kiểm thử, mọi yêu cầu đọc danh sách đơn khi chưa đăng nhập đều bị chặn với mã lỗi `401`. Khi Minh cố truy cập hoặc sửa đơn `DS-2001` của Nam (kể cả khi gửi kèm `userId: "nam"`), máy chủ từ chối với mã lỗi `403`. Trên trình duyệt, nếu Minh bấm đăng xuất thì công cụ `dat_san_nhap` của WebMCP lập tức báo lỗi chưa đăng nhập, trong khi `tra_gio_trong` vẫn hoạt động bình thường.

---

### Quyết định 5: Dữ liệu đọc lại lúc ghi và cách giao diện phản hồi khi bị từ chối

> *Dữ liệu nào được đọc lại lúc ghi; giao diện hiển thị gì khi lần ghi bị từ chối và trạng thái bản nháp sau đó?*

**Phương án nhóm chọn:**
Mỗi khi người dùng bấm xác nhận đơn nháp hoặc xác nhận đổi lịch, máy chủ mở giao dịch ghi và đọc lại trực tiếp từ SQLite toàn bộ thông tin mới nhất của đơn hiện tại (chủ sở hữu, trạng thái, số phiên bản, lịch đang giữ) cùng các đơn đã xác nhận tại khung giờ đích.
- Nếu khung giờ đích đã có người khác đặt trước, máy chủ trả về lỗi `409 SLOT_UNAVAILABLE`. Giao diện hiển thị thông báo lỗi rõ ràng, tự làm mới bảng lịch trống để hiện trạng thái "Đã đặt", đồng thời giữ lại bản nháp để người dùng hủy hoặc chọn giờ khác mà không làm mất lịch cũ.
- Nếu đơn đã bị thay đổi trước đó làm lệch số phiên bản, máy chủ trả về lỗi `409 VERSION_CONFLICT`. Giao diện tải lại dữ liệu mới nhất của đơn, xóa bản nháp cũ và yêu cầu người dùng soạn lại.

**Phương án bị loại:**
Nhóm không tin vào ảnh chụp lịch trống đã lấy từ vài phút trước để ghi đè vào cơ sở dữ liệu. Khi gặp lỗi lệch phiên bản, giao diện cũng không tự động lấy số phiên bản mới rồi âm thầm gửi lại yêu cầu thay người dùng.

**Kết quả quan sát được khi trình diễn:**
Trong tình huống Nam đặt trước Sân 1 vào lúc 10:05 sau khi Minh đã có bản nháp từ lúc 10:02, lần bấm xác nhận của Minh nhận về thông báo lỗi `409` trên màn hình. Bảng lịch bên trái cập nhật ô Sân 1 thành "Đã đặt", còn bản nháp vẫn ở nguyên đó để Minh xử lý tiếp và các đơn đã xác nhận trước đó của Minh không bị ảnh hưởng.

---

### Quyết định 6: Phân công với Coding Agent và các điều chỉnh thực tế của nhóm

> *Phần việc giao cho coding agent, phần việc nhóm tự quyết định; các chỗ nhóm sửa mã do agent sinh ra vì lệch thiết kế.*

**Phương án nhóm chọn:**
Nhóm tự quyết định kiến trúc tổng thể, phạm vi tính năng, cách xác thực cho từng lối vào và trực tiếp chạy kiểm thử trên trình duyệt cũng như với Codex. Nhóm giao cho coding agent phần viết mã khung cho backend, MCP Server, giao diện React và bộ kiểm thử tự động.

Trong quá trình kiểm tra thực tế, nhóm phát hiện nhiều điểm mã do agent sinh ra chưa phù hợp với thiết kế hoặc gây bất tiện khi sử dụng nên đã yêu cầu chỉnh sửa lại:
1. **Gỡ bỏ bảng điều khiển mô phỏng (Demo Panel):** Ban đầu agent tạo thêm một bảng chứa nhiều nút bấm tự động với văn phong kỹ thuật khá rối mắt. Nhóm nhận thấy mục tiêu bài lab là trình diễn bằng AI Agent và AI Extension thật nên đã bỏ hoàn toàn bảng này, chuyển giao diện về đúng một trang đặt sân tự nhiên.
2. **Bổ sung đủ hai công cụ cho cả MCP và WebMCP:** Phiên bản đầu chỉ có tra giờ trống ở MCP và soạn đổi lịch ở WebMCP. Nhóm điều chỉnh để cả hai phía đều có đủ `tra_gio_trong` và `dat_san_nhap`, đồng thời tạo tệp `.env` để MCP có thể đăng nhập thay Minh khi tạo đơn nháp.
3. **Thống nhất mã đơn đặt sân:** Khi chạy thử, đơn nháp ban đầu có mã dạng `NHAP-9632`. Sau khi Minh bấm xác nhận, đơn đã chuyển sang mục "Đơn đã xác nhận" nhưng vẫn giữ chữ `NHAP-` gây khó hiểu. Nhóm đã sửa lại để mọi đơn đều dùng chung mã `DS-xxxx` và chỉ phân biệt bằng trạng thái.
4. **Tạo cấu hình MCP dùng chung cho mọi máy:** Thay vì chỉ cấu hình đường dẫn tuyệt đối trên một máy cá nhân, nhóm thêm các tệp `.mcp.json`, `.codex/config.toml` và `.vscode/mcp.json` dùng đường dẫn tương đối để ai tải mã nguồn về cũng chạy lại được ngay.
5. **Xử lý lỗi tương thích giữa trình duyệt mới và tiện ích WebMCP:** Khi kiểm thử thực tế với tiện ích WebMCP Agent, tiện ích truyền tham số dưới dạng chuỗi văn bản trong khi phiên bản Chromium mới yêu cầu kiểu đối tượng (`object`), gây ra lỗi không gọi được công cụ. Nhóm đã bổ sung một lớp chuyển đổi tương thích ngắn gọn trong `frontend/src/webmcp.js` và hỗ trợ cả `document.modelContext` lẫn `navigator.modelContext`, giúp tiện ích chạy ổn định cả hai công cụ.
6. **Chuyển sang `node:sqlite` tích hợp sẵn:** Trên phiên bản Node.js v26.13.1, nhóm dùng mô-đun SQLite có sẵn thay cho thư viện ngoài để tránh lỗi biên dịch trên Windows mà vẫn giữ nguyên đầy đủ giao dịch và chỉ mục duy nhất.

**Phương án bị loại:**
Nhóm không giữ nguyên mã nguồn do agent tạo ra khi phát hiện trải nghiệm chưa tốt hoặc sai lệch với hành vi mong muốn, và không ghi nhận kết quả thành công khi chưa chạy kiểm chứng thực tế.

**Kết quả quan sát được khi trình diễn:**
Toàn bộ 9 bài kiểm thử tự động đều vượt qua (`npm test` đạt 9/9), bản dựng giao diện hoàn tất không lỗi, trợ lý AI kết nối thành công với MCP Server và tiện ích WebMCP Agent hoạt động trơn tru trên trình duyệt thật như trong hai video trình diễn.

---

## 3. Tóm tắt kết quả kiểm thử

| Hạng mục | Cách kiểm thử | Kết quả |
|---|---|---|
| API Backend và giao dịch SQLite | `npm run test:backend` | **5/5 đạt** (kiểm tra phân quyền, phiên bản, quy tắc 3 tiếng, gửi đồng thời, vòng đời đơn nháp) |
| MCP Server qua STDIO (tắt frontend) | `npm run test:mcp` | **2/2 đạt** (tra giờ trống không ghi DB; đặt nháp bằng `.env` không giữ chỗ) |
| Vòng đời công cụ WebMCP | `npm run test:webmcp` | **2/2 đạt** (đăng ký, thực thi, từ chối khi chưa đăng nhập và hủy đăng ký) |
| Trình diễn thực tế trên trình duyệt | Edge/Chrome cùng tiện ích WebMCP Agent | **Đạt** (đăng ký đủ 2 công cụ, hiện hộp thoại duyệt cho `dat_san_nhap` và hiển thị đơn nháp trên web) |
| Đóng gói giao diện | `npm run build` | **Đạt** (biên dịch sạch, không lỗi) |
