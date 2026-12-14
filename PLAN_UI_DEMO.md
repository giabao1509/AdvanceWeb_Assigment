# Plan chỉnh nhãn, lịch sử và bố cục demo Block-09

Ngày: 19/11/2026. Branch: `Block-09`.

**Trạng thái: đã triển khai. Đã kiểm tra TypeScript, JS, tham chiếu HTML và API lịch sử. Các case dùng YouTube/LLM thật để người dùng manual test.**

## 1. Mục tiêu

Người chạy demo cần trả lời được ba câu hỏi ngay trên màn hình:

1. Mình đang xem lượt nào? Lượt đó đã xong hay còn chờ thao tác?
2. Hệ thống vừa làm gì, và dữ liệu hiện ra sao?
3. Cần bấm nút nào tiếp theo, vì sao?

Ưu tiên câu ngắn, nói rõ ai làm gì. Giữ tên outbox, inbox, webhook và các mã trạng thái ở nơi cần đối chiếu kỹ thuật. Phần đọc nhanh dùng tiếng Việt thông thường.

Phạm vi là trang demo và các API đọc dữ liệu phục vụ trang này. Giữ chức năng tóm tắt YouTube, cách gọi AI, retry, inbox/outbox, webhook và các điểm thử lỗi hiện có. Không sửa report, tài liệu kiến trúc, dữ liệu nghiệp vụ hoặc chạy lại case trong bước viết plan.

## 2. Những điểm đã thấy trong code hiện tại

- `/api/demo/workspace` chỉ trả tối đa 12 lượt gần nhất cho mỗi case. DB vẫn còn các lượt cũ, nhưng UI chưa có cách tải thêm.
- Lịch sử nằm trong dropdown “Lượt chạy của case”. Nhãn chủ yếu là “Đã hoàn tất”, “Đã kết thúc”, “Chưa kết thúc”; chưa nói được đang chờ gì.
- “Worker đã tạm dừng” dễ bị hiểu là container đã tắt. Thực tế, ở điểm thử lỗi, worker vẫn chạy và đang chờ người dùng bấm Kill.
- Tên case, tình huống, trạng thái và hướng dẫn xuất hiện ở nhiều chỗ. Danh sách bước hướng dẫn cũng lặp lại một phần timeline.
- Màn hình có cả lịch sử lượt chạy lẫn danh sách job/event trong phần giao nhận. Việc chọn nhầm ngữ cảnh dễ làm người xem mất phương hướng.
- Một số câu được tạo trong `demo-copy.ts`, một số nằm trong bộ tạo hướng dẫn, timeline và JS của UI. Cách gọi tên vì thế chưa thống nhất.

Các nhận xét trên đã được đối chiếu trực tiếp với source. Graph hiện chưa theo kịp các file demo mới.

## 3. Sửa nhãn theo đúng trạng thái

### 3.1. Phân biệt đang chờ với đã tắt

| Tình huống thực tế | Nhãn đề xuất | Dòng giải thích khi cần |
| --- | --- | --- |
| Worker đang chạy và chờ tại điểm thử lỗi | **Worker đang chờ bạn bấm Kill** | Case chủ động dừng ở bước này để bạn thử tắt đột ngột. |
| Đã gửi lệnh Kill nhưng chưa xác nhận xong | **Đang tắt worker…** | Chờ kiểm tra trạng thái dịch vụ. |
| Worker đã tắt, đang đọc lại DB | **Worker đã tắt. Đang kiểm tra dữ liệu.** | Chưa cho bấm bật lại đến khi đọc xong trạng thái cần kiểm tra. |
| Đã kiểm tra sau Kill và cần bật lại | **Chờ bạn bật lại worker** | Hiện ngắn gọn dữ liệu còn lại và nút bật đúng worker. |
| Worker đã bật lại, chưa làm xong | **Worker đang xử lý tiếp** | Nếu đang dùng kết quả AI cũ hoặc chờ nhận lại yêu cầu, nói rõ khi đã có dữ liệu xác nhận. |
| Worker 2 được tắt để phục vụ F1/F2 | **Worker 2 đang tắt để dễ xem kết quả thử lỗi** | Phân biệt với worker 1 đang chờ Kill. |
| Chưa đọc được trạng thái mới | **Chưa kết nối được để kiểm tra** | Giữ dữ liệu đã đọc và thời gian đọc; không tự kết luận worker đã tắt. |

Áp dụng cho cả worker tóm tắt, relay và worker thư viện. Khi cần thao tác, ghi đúng tên dịch vụ, ví dụ “Relay đang chờ bạn bấm Kill”. Giữ chữ **Kill** trên nút để phân biệt với thao tác dừng thông thường; giải thích ngắn một lần: “Kill là tắt đột ngột để thử lỗi”.

Điều kiện hiển thị phải dựa trên đúng lượt chạy, job và process liên quan. Kết quả xác nhận container đã tắt phải được ưu tiên hơn heartbeat marker còn sót lại vài giây. Sau khi process khởi động lại, marker của lần chạy process trước không được tiếp tục hiện như đang chờ Kill.

### 3.2. Rà tiếng Việt và gom cách viết

- Viết theo thứ tự: **hệ thống đã làm gì → dữ liệu ra sao → bạn cần làm gì**.
- Ví dụ: “Worker đã bị tắt. Chưa có bản tóm tắt mới. Kết quả AI vẫn còn để dùng lại.”
- Dùng nhất quán “yêu cầu”, “bản tóm tắt”, “sự kiện kết quả”, “thư viện”, “lần gửi”.
- Đổi “Trước / sau crash” thành **“Trước / sau khi tắt”**; đổi các tiêu đề còn dùng từ máy nếu không cần thiết.
- Không ghi “đã cập nhật thư viện” khi chỉ mới nhận HTTP thành công hoặc lưu inbox.
- Không ghi “đã kiểm tra xong” chỉ vì job có bản tóm tắt. Nếu thiếu bước kiểm tra, nói rõ thiếu bước nào.
- Dùng mẫu câu từ dữ liệu có cấu trúc cho các trạng thái chính. Thu hẹp cách thay từ tự động trong chuỗi cũ; không sửa tên video, nội dung AI, thông báo gốc của nhà cung cấp, payload hoặc mã định danh.
- Cập nhật cách hiển thị các lượt đã lưu bằng phiên bản câu chữ mới, giữ nguyên số liệu và thời điểm cũ. Không dựng lại dữ liệu chưa từng được ghi nhận.
- Kiểm tra UTF-8 để không có chữ mất dấu, ký tự thay thế hoặc chuỗi dấu hỏi do lỗi mã hóa.

### 3.3. Sửa lỗi mất dấu tiếng Việt, bắt đầu từ nhãn F3

Đã xác nhận trong `packages/shared/src/block09.ts`, nhãn F3 hiện là **“Relay d?ng sau khi th? vi?n ?? nh?n”**. Đây là lỗi mã hóa làm mất chữ, cần sửa riêng với việc viết lại câu cho dễ hiểu.

- Nhãn F3 đề xuất: **“Relay bị tắt sau khi thư viện đã nhận kết quả”**.
- Rà tên và mô tả của toàn bộ H0–F10, nhãn nút, trạng thái và thông báo; kiểm tra ở ô chọn case, lịch sử, tiêu đề lượt chạy và timeline.
- Giữ UTF-8 từ file nguồn đến nội dung server trả về. Khi dùng script sửa chữ trên Windows, đặt đúng mã hóa khi truyền dữ liệu qua PowerShell; tránh chuyển tiếng Việt thành dấu `?` trước khi ghi file.
- Với các lượt cũ đã lưu nhãn lỗi, lấy nhãn đúng theo `case_id` và cập nhật phiên bản câu chữ. Không đoán chữ đã mất từ dấu `?`, không tạo lượt chạy mới và không thay dữ liệu kiểm tra đã lưu.
- Chỉ rà và sửa các chuỗi do UI tạo. Không thay hàng loạt dấu `?` trong URL, tên video, nội dung AI hoặc dữ liệu gửi/nhận.

## 4. Thêm mục “Lịch sử lượt chạy”

### 4.1. Cách mở và bố cục

Đặt nút **Lịch sử lượt chạy** cạnh ô chọn case. Mở thành một khung bên cạnh trên desktop, chiếm màn hình phù hợp trên điện thoại. Có nút đóng rõ ràng; đóng lịch sử sẽ trở lại đúng phần đang xem.

Lịch sử có bộ lọc **Tất cả case / chọn case** và **Tất cả / Đang dở / Đã xong / Có lỗi hoặc thiếu bước / Đã kết thúc sớm**. Các lượt chưa xong được nhận biết rõ và dễ tìm, kể cả sau khi reload hoặc mở lại trang. Có phân trang hoặc nút “Xem thêm”; không bị giới hạn ở 12 lượt như hiện tại.

Mỗi mục chỉ cần:

- Case và tên video hoặc link YouTube.
- Thời gian bắt đầu, phiên bản; F9 ghi rõ có hai yêu cầu trong cùng một lượt.
- Trạng thái ngắn và việc đang chờ, nếu có.
- Nút **Mở lại** cho lượt đã xong hoặc **Tiếp tục** cho lượt còn làm tiếp được.

Ví dụ:

```text
F1 · [Tên video] · v27
19/11, 20:58 · Đang dở
Chờ bạn bật lại Worker tóm tắt 1
[Tiếp tục]
```

### 4.2. Ý nghĩa trạng thái lịch sử

| Trạng thái | Khi nào dùng |
| --- | --- |
| Đang chuẩn bị | Lượt đã được tạo, chưa chuẩn bị xong hoặc chưa phát yêu cầu. |
| Đang xử lý | Hệ thống đang làm tiếp, chưa cần người dùng bấm gì. |
| Chờ bạn thao tác | Cần Kill, bật worker, gỡ lỗi HTTP, gửi lại hoặc điều khiển thứ tự giao bản mới/bản cũ. Hiện thêm đúng việc cần làm. |
| Đã xong | Đã hoàn tất các bước kiểm tra của case. |
| Có lỗi | Có lỗi khiến case chưa tiếp tục được; nêu lỗi ngắn gọn. |
| Chưa kiểm tra đủ | Có kết quả cuối nhưng thiếu dữ liệu ở một bước cần kiểm tra. |
| Đã kết thúc sớm | Người dùng đã kết thúc hướng dẫn và đặt lại dịch vụ trước khi kiểm tra xong. |
| Chưa rõ trạng thái | Lượt cũ thiếu thông tin hoặc hiện chưa đọc được trạng thái. Không gán nhầm thành “Đang xử lý”. |

Lịch sử cần phân biệt **job đã xong** với **case đã kiểm tra xong**. Một lượt có thể có summary nhưng vẫn thiếu bước kiểm tra sau Kill.

### 4.3. Mở lại và tiếp tục

- Bấm một lượt chỉ mở dữ liệu và hướng dẫn của lượt đó. Không tạo job mới, gọi AI, bật/tắt worker hoặc gỡ lỗi.
- Nếu cần bật worker để làm tiếp, người dùng bấm nút bật trong phần hướng dẫn sau khi mở lượt.
- Đổi case, đóng khung lịch sử hoặc reload không kết thúc lượt đang dở.
- Giữ nguyên quy tắc một tình huống lỗi hoạt động tại một thời điểm. Có thể xem lịch sử case khác trong lúc đó.
- Khi đang xem lượt khác, hiện một dòng nhỏ “F1 còn dang dở” kèm nút quay lại. Khi đã xem chính lượt đó, bỏ dòng nhắc trùng này.
- Lượt đã kết thúc sớm chỉ được xem lại; không gọi nút mở lại là “Tiếp tục”. Chạy lại case phải tạo một lượt mới riêng.
- Giữ lựa chọn bản ghi, tab và phần đang mở khi dữ liệu cập nhật. Không đưa người dùng ra khỏi lịch sử họ đang đọc.

### 4.4. Dữ liệu và API dự kiến

- Giữ `block09_runs.id` làm mã lượt; danh sách không phụ thuộc vào dữ liệu lưu trong browser.
- Mở rộng API hiện có hoặc thêm `GET /api/demo/history` với lọc case, trạng thái và phân trang. Chốt tên khi triển khai.
- Sắp xếp ổn định theo thời gian và ID; ưu tiên cursor để không trùng hoặc mất dòng khi có lượt mới.
- Trả metadata cần cho danh sách: mã lượt, case, video, thời gian, các job/version, trạng thái và việc đang chờ. Chỉ tải timeline, payload và snapshot khi mở một lượt.
- Trạng thái của lượt đang dở dùng dữ liệu job, hướng dẫn, marker và tình trạng dịch vụ phù hợp. Lượt đã xong dùng dữ liệu đã lưu; không tính lại kết quả lịch sử từ trạng thái thư viện hiện tại.
- Không kiểm tra Docker riêng cho từng dòng lịch sử cũ. Chỉ cập nhật trạng thái sống ở những lượt thực sự còn hoạt động.
- Lọc và giới hạn trang ở server; kiểm tra tham số đầu vào. Không trả API key hoặc credential.

## 5. Bỏ hoặc gộp những phần lặp thông tin

| Hiện tại | Đề xuất |
| --- | --- |
| Dropdown “Lượt chạy của case” | Thay bằng mục lịch sử riêng; tránh hai cách chọn cùng một lượt. |
| Banner lượt đang dở luôn lặp trạng thái trong hướng dẫn | Chỉ hiện khi đang xem lượt khác. |
| Tiêu đề trang, tên case, tình huống và trạng thái lặp nhiều lần | Một tiêu đề case/lượt đang xem; phần mô tả và mục tiêu mở khi cần. |
| Danh sách “Các bước của case” lặp lại timeline và hướng dẫn | Bỏ danh sách tiến độ riêng. Giữ mục tiêu ngắn trong mô tả case và hướng dẫn cho bước hiện tại. Dữ liệu bước vẫn dùng nội bộ để điều khiển case. |
| `guide-path` bị ẩn nhưng vẫn được tạo/cập nhật | Xóa phần UI và renderer không còn dùng sau khi kiểm tra tham chiếu. |
| Nhiều dòng timeline cùng báo một việc đã lưu xong | Gộp thành một mục có các chi tiết bên trong khi cùng job, cùng lần xử lý và cùng ý nghĩa. Giữ mã bản ghi gốc ở phần kỹ thuật. Không gộp chỉ vì chúng có thời gian gần nhau. |
| Hướng dẫn hiện toàn bộ số liệu giống tab trước/sau | Phần đọc nhanh giữ 1–2 kết quả quan trọng và nút tiếp theo; tab trước/sau giữ dữ liệu so sánh đầy đủ. |
| Danh sách job/event trong giao nhận lặp vai trò tìm lượt | Lịch sử dùng để chọn lượt; giao nhận chỉ xem các job thuộc lượt đang chọn. F9 vẫn có cách chọn giữa hai phiên bản. |
| Tiêu đề AI, trạng thái AI và kết quả tóm tắt xuất hiện nhiều lần | Gộp vào một mục “Chi tiết AI và bản tóm tắt”, đóng mặc định. |
| Nút kết thúc/đặt lại dễ bị dùng thay cho tiếp tục | Đưa vào phần thao tác thêm; khi case bị kẹt thì hướng dẫn rõ. Giữ nguyên khả năng phục hồi, không tự thực hiện khi đổi case. |

Không khôi phục mục “Theo dõi quá trình chạy” đã bỏ. Không thêm bảng checklist mong đợi/thực tế riêng.

## 6. Bố cục sau khi chỉnh

```text
[Chọn case]                         [Lịch sử lượt chạy]

F1 · Worker dừng khi đang lưu kết quả
[Mô tả tình huống ▸]

Worker tóm tắt 1 đang chờ bạn bấm Kill
Case giữ worker ở đây để thử tắt đột ngột khi đang lưu.
[Kill Worker tóm tắt 1]

[Diễn biến] [Trước / sau khi tắt] [Giao nhận]
Nội dung của một tab đang chọn

▸ Chi tiết AI và bản tóm tắt
▸ Thông tin kỹ thuật và điều khiển dịch vụ
```

- Chưa chạy lượt nào: hiện mô tả case và cấu hình để bắt đầu.
- Đang chạy hoặc đang xem lịch sử: cấu hình tạo lượt mới đóng lại; thao tác tiếp theo nằm ở chỗ dễ thấy.
- Timeline giữ thứ tự thời gian, có đường nối. Một mục nói một việc, mở thêm khi cần dữ liệu.
- Giữ các tab outbox, webhook, inbox để xem riêng; Tổng quan vẫn hiển thị từ lúc có job, không đòi hỏi result event.
- Các phần mở rộng giữ trạng thái qua polling và reload. Khi người dùng chọn xem một mốc cũ, phần đó không tự chuyển sang dữ liệu mới.

## 7. Thứ tự triển khai dự kiến

1. Sửa lỗi mã hóa tiếng Việt, trước hết là nhãn F3; sau đó chuẩn hóa trạng thái, nhãn chờ Kill / chờ bật lại và rà cách diễn đạt.
2. Thêm API lịch sử có phân trang và trạng thái đầy đủ, giữ các lượt cũ và lượt đang dở.
3. Thêm khung lịch sử, nối việc mở lại/tiếp tục với đúng mã lượt; thay dropdown lịch sử cũ.
4. Gộp hoặc bỏ các phần lặp như bảng trên, giữ điều khiển case và các tab xem dữ liệu cần thiết.
5. Cập nhật cách trình bày các lượt cũ, giữ nguyên sự kiện, thời gian, nội dung AI và payload.
6. Kiểm tra code, đọc lại dữ liệu đã lưu, cập nhật riêng dịch vụ cần thiết sau khi được yêu cầu triển khai.

Các file dự kiến liên quan:

- `apps/operator/src/main.ts`: API danh sách/lịch sử.
- `apps/operator/src/demo-guide.ts`: trạng thái và hành động cần làm tiếp.
- `apps/operator/src/demo-observation.ts`, `demo-copy.ts`: câu hiển thị từ dữ liệu đã lưu.
- `packages/shared/src/demo-guide.ts`, `block09.ts`: kiểu dữ liệu và mô tả case.
- `apps/api/public/index.html`, `js/app.js`, `css/app.css`: lịch sử, bố cục và phần mở rộng.

Chỉ cân nhắc migration/index khi cách đọc lịch sử thực sự cần; không tạo bảng lịch sử thứ hai để sao chép `block09_runs`.

## 8. Điều kiện nghiệm thu

1. Worker đang chạy và chờ ở marker hiện “đang chờ bạn bấm Kill”, không hiện như container đã tắt.
2. Sau Kill, nhãn chuyển đúng sang đang kiểm tra dữ liệu hoặc chờ bật lại; không dùng marker cũ để báo vẫn chờ Kill.
3. Lịch sử hiển thị được lượt đang dở, đã xong, có lỗi, thiếu bước và đã kết thúc sớm; có cách tải các lượt cũ hơn giới hạn hiện tại.
4. Đang dở F1 → chuyển xem F9 → mở lịch sử → tiếp tục F1: vẫn là cùng run/job, không có yêu cầu tóm tắt hoặc lời gọi AI mới.
5. Reload hoặc mở URL của một lượt vẫn xem được dữ liệu và hướng dẫn của lượt đó từ DB.
6. Mở lượt cũ không đổi dữ liệu thực tế hoặc số liệu tại các thời điểm đã lưu. Không lấy dữ liệu hiện tại để điền vào phần quá khứ còn thiếu.
7. Một lượt F9 có hai job vẫn là một lượt trong lịch sử; chọn được từng phiên bản khi xem giao nhận.
8. Tổng quan có dữ liệu khi dispatch đã gửi nhưng chưa có result event, đặc biệt ở F1.
9. Không còn dropdown/danh sách bước/tiêu đề lặp cùng ý nghĩa sau khi đã thay bằng lịch sử và timeline.
10. Không có liên kết chết đến phần đã bỏ. Trạng thái mở/đóng, lượt đang chọn và mốc đang xem không bị polling làm mất.
11. Nhãn F3 có dấu đúng ở ô chọn case, lịch sử và lượt đã lưu; không còn chuỗi “Relay d?ng sau khi th? vi?n ?? nh?n”. Rà tương tự với các case và nhãn khác. Câu đọc nhanh không cần giải thích thêm các cụm như “đã commit đọc từ kết nối khác”.
12. Kiểm tra TypeScript, cú pháp JS, định dạng, tham chiếu HTML/JS và đọc lại các lượt đã lưu. Không tự tạo case hoặc gọi LLM để test; phần chạy case thật để người dùng manual test như đã thống nhất.

Đã cập nhật riêng Operator/UI; giữ nguyên worker, dữ liệu nghiệp vụ và report. Đã đọc thử lịch sử: 20 lượt ở trang đầu, 9 lượt ở trang tiếp theo, không trùng mã lượt; lọc F3 trả đúng nhãn có dấu. Chưa chạy lại case hay gọi LLM để kiểm thử.
