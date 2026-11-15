# Một ứng dụng, hai tab

Mở <http://127.0.0.1:3000/>. Đường dẫn `/dashboard` cũ chuyển sang tab **Demo & messages** của cùng ứng dụng.

## Tóm tắt video

Nhập URL YouTube rồi bấm **Tóm tắt video**. Tab này chỉ có link, ngôn ngữ/độ dài và kết quả, không hiện mẫu hoặc lịch sử. Các lần chạy vẫn tự lưu và xem lại trong tab Demo.

Nút **Phiên bản & API** trên header dùng chung cho hai tab: chọn phiên bản, giới hạn lời gọi và kết nối AI mặc định hoặc key riêng. Chọn mẫu dùng phiên bản cố định của mẫu; chọn link riêng khôi phục phiên bản bạn đã chọn trước đó. Key riêng chỉ giữ trong bộ nhớ khi đang nhập, được xóa khỏi ô sau khi gửi và không lưu trong trình duyệt.

Muốn chạy dữ liệu mẫu, mở **Demo & messages** rồi chọn đúng một mẫu. Link, phiên bản và số yêu cầu được điền theo mẫu; chọn mẫu chưa chạy hoặc gọi AI. Không có nút chạy cả bộ. Bảng dưới là các mẫu chạy thông thường, cũng nằm trong tab Demo:

| Mẫu | Dữ liệu và hành vi |
| --- | --- |
| B0 | Một video có phụ đề, xử lý trực tiếp, không message qua broker. |
| H0 | Một video ngắn có phụ đề, một yêu cầu qua hàng đợi. |
| H1 | Cùng video có phụ đề, 20 yêu cầu thật. Có thể phát sinh ít nhất 20 lời gọi AI. |
| F2 | Video có phụ đề; chèn hai lỗi 429 có nhãn trước provider để quan sát retry. Lần thành công gọi API thật. |
| F3 | `aqz-KE-bpKQ`: tại lần kiểm tra metadata thật ngày 16/11/2026, video có âm thanh nhưng không có subtitles/automatic captions. Ứng dụng kiểm tra lại YouTube thật, không gán lỗi giả hoặc đổi thành lỗi âm thanh. Nếu video thay đổi thì hiển thị đúng kết quả mới. |
| F4 | Video có phụ đề; chèn 503 đến hết 4 lượt. Bấm **Gỡ lỗi 503 của mẫu**, rồi chủ động bấm **Thử xử lý lại message**. Gỡ lỗi không tự replay. |
| F7 | Hai phiên bản cùng video có phụ đề, bản mới hoàn tất trước; kết quả hiện tại chọn bản mới nhất. |

Nguồn dữ liệu mẫu nằm trong `packages/shared/src/workspace.ts`. Video thiếu transcript là lỗi vĩnh viễn `NO_TRANSCRIPT`, không retry và không gọi AI. Lỗi YouTube 403/429/private/xác minh truy cập và lỗi provider được phân biệt theo dữ liệu nhận được; không dùng chúng để kết luận video không có âm thanh hay phụ đề.

Nếu YouTube trả 429, hệ thống dùng cache phụ đề nếu có hoặc chờ tối thiểu 60 giây trước lượt tiếp theo ở V2/V3; thời điểm chờ hiện cạnh lỗi. Không cần bấm gửi lại liên tục. Chi tiết ở [xử lý lỗi YouTube](youtube-errors.md).

## Demo & messages

Tab này có form gửi yêu cầu và bốn service card: **API**, **RabbitMQ**, **Worker 1**, **Worker 2**. Nút **Dừng** dừng tiến trình thật; nút **Khởi động** chỉ chạy khi bạn bấm. Các nút độc lập, không có trình chạy từng bước và không tự bật service khác sau khi dừng.

Mở **Theo dõi message** ở đầu tab để xem số đang chờ, đang được bộ xử lý giữ, chờ thử lại và dừng vì lỗi. Chọn nhóm yêu cầu để xem video, mã message rút gọn, bước gần nhất và thời gian; bấm tên video để mở lần chạy. Số lượng lấy từ broker thật, danh sách là diễn biến đã ghi nhận trong DB, không lấy/trả delivery khỏi queue. Danh sách chỉ tải khi đang mở; có thể thu lại bất cứ lúc nào.

**Lịch sử lần chạy** ở cuối tab cũng thu gọn mặc định, gồm cả link gửi từ tab tóm tắt. Mở rồi chọn lần chạy để xem lại link, kết quả hoặc lỗi. Chuyển tab giữ link đang nhập và lần đang xem trong bộ nhớ; refresh dùng Run/Request ID, không gửi lại yêu cầu.

Bạn có thể dừng service khi job đang chạy. Mỗi lần chỉ một thao tác hạ tầng được nhận; refresh không gửi lại thao tác. **Khôi phục tất cả** là thao tác chủ động bật các service và bỏ điểm giữ còn mở, không lưu hay xóa kết quả.

| Ca | Cách tự trình diễn |
| --- | --- |
| F1 | Có thể dừng Worker 2 trước. Gửi yêu cầu với điểm giữ trước lời gọi AI; xem worker nào đang giữ message rồi tự dừng worker đó. Message về hàng đợi. Tự bật một worker để quan sát nhận lại và hoàn thành. |
| F5 | Gửi yêu cầu, giữ sau khi lưu trước xác nhận. Tự dừng worker đang giữ, rồi tự bật worker để nhận lại; bản tóm tắt giữ nguyên và không gọi AI thêm. |
| F8 | Gửi yêu cầu, giữ sau khi AI trả lời trước lúc lưu. Tự dừng worker rồi tự bật để thấy trường hợp gọi AI lần nữa, cuối cùng vẫn một summary. |
| F6 | Tự dừng hai worker, gửi 5 yêu cầu. Tự dừng RabbitMQ, gửi thêm 1 yêu cầu để xem lỗi publish thật. Tự khởi động RabbitMQ và workers để hoàn tất 5 yêu cầu đã gửi. Sau đó chọn điểm giữ trước khi API gửi, gửi 1 yêu cầu, tự dừng API và quan sát công việc chưa publish; tự bấm khởi động API để thấy nó không được tự gửi lại. |

Các điểm giữ chỉ giúp chọn đúng thời điểm để thao tác, không giả lập kill hoặc kết quả AI. Nếu muốn tiếp tục mà không dừng tiến trình, bấm **Tiếp tục xử lý** ở yêu cầu đang giữ.

Giao diện do gateway độc lập phục vụ ở cổng 3000, API chỉ nằm trong mạng Docker. Vì vậy API có thể dừng hẳn trong khi trang, lịch sử và nút khởi động vẫn hoạt động. Không có tự khởi động API sau lệnh dừng. Gateway chỉ điều khiển bốn service cố định của project lab, không nhận shell hoặc Docker arguments tùy ý. Quyền thao tác được kiểm tra ở gateway và chuyển nội bộ có token; không đưa token vào browser.

## Lịch sử, bản tóm tắt và lỗi

Lần chạy được ghi vào PostgreSQL ngay lúc tiếp nhận, trước khi gọi AI. Không cần bấm lưu, kể cả khi bị lỗi hoặc API dừng giữa chừng. Bảng hiển thị 100 lần gần nhất của từng tab; dữ liệu cũ vẫn được giữ trong DB.

Chọn một dòng để thấy **link YouTube đã gửi**, thời gian, trạng thái và bản tóm tắt cạnh nhau. Lần có nhiều yêu cầu cho phép chọn từng yêu cầu. Nếu lỗi, vùng kết quả hiển thị đúng mã và thông báo lỗi của lần đó. Refresh khôi phục theo Run/Request ID từ URL, không gửi lại yêu cầu.

Trong tab demo, số message chờ/đã giao/chờ retry/DLQ lấy từ broker thật. Bảng message và timeline là các diễn biến ứng dụng đã ghi nhận, không phải thao tác lấy rồi trả message khỏi queue. Không dùng snapshot broker khi cập nhật trang.

Lịch sử được lưu độc lập với việc dọn queue sau kiểm thử. Công cụ kiểm thử nội bộ có thể dọn delivery đã terminal, nhưng không xóa jobs, summaries, orphan hoặc các lần chạy khỏi lịch sử.

## Kiểm chứng của lập trình viên

`pnpm.cmd test:all`: kiểu, unit, BYOK, contracts, audit, service controls và UI; không generation. Service controls kiểm tra dừng API thật, trang vẫn truy cập được và API chỉ khởi động khi có lệnh riêng.

`pnpm.cmd test:workspace:real --allow-paid` kiểm chứng các mẫu trên tab tóm tắt bằng browser. `pnpm.cmd demo:verify-ui --allow-paid` bấm những nút service độc lập như người dùng và quan sát DB/broker/provider thật. Hai lệnh này chỉ là công cụ kiểm chứng, không được ứng dụng gọi khi người dùng gửi video hoặc bấm service.
