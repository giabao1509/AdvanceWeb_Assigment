# Chạy và theo dõi kiểm thử

Khởi động bằng `pnpm.cmd docker:up`, mở <http://localhost:3000/dashboard>.

Dashboard có ba vùng: **Ca kiểm thử** bên trái, **Messages** ở giữa, **Mong đợi / Đã ghi nhận** bên phải. Trên điện thoại, ba vùng chuyển thành các tab. Menu **Lọc phiên bản** nằm trên header; chọn phiên bản chỉ lọc dữ liệu đang xem.

## Chạy một ca

1. Chọn ca bên trái. Đọc **Điều cần xảy ra** bên phải trước khi chạy. Các bước lúc này là **Chờ đối chiếu**.
2. Mở **Cấu hình chạy** để chọn video YouTube có phụ đề và giới hạn lời gọi AI thật. Dashboard dùng key mặc định của server; key riêng vẫn nhập ở trang tóm tắt.
3. Bấm **Chạy ca này**, hoặc **Chạy bộ 8 ca** để chạy bộ tự động. H1 gửi 20 yêu cầu; bộ mặc định cần tối thiểu 26 lời gọi thành công với video ngắn. Giới hạn tính cả lời gọi lỗi, retries và replay; video dài có thể cần nhiều lần gọi hơn.
4. Theo dõi message xuất hiện trong bảng. Bấm một dòng để xem **Đã ghi nhận**: tình trạng, số lượt xử lý, số lời gọi AI thật, lỗi cụ thể và diễn biến theo thời gian. Bản tóm tắt và mã đối chiếu nằm trong phần có thể mở thêm.
5. Khi runner hoàn tất, các bước mong đợi được đối chiếu với kết quả kiểm tra thực tế. **Đúng như mong đợi** chỉ xuất hiện khi có đủ kiểm chứng; trạng thái công việc hoàn thành không tự làm ca đạt. F3 có thể đạt dù message **Cần xử lý lỗi**, vì đó chính là hành vi cần kiểm tra.

F2 mặc định chèn `429 → 429`, chờ khoảng 1 rồi 3 giây, sau đó gọi AI thật. Biến thể F2_MIXED dùng `429 → 503`. F4 chèn lỗi để kiểm tra hết lượt thử và gửi lại; F3/NO_TRANSCRIPT chèn lỗi đầu vào và không gọi AI. Giao diện ghi rõ lỗi kiểm thử, tách khỏi lời gọi provider thật. Không còn dịch vụ Mock-LLM hoặc câu trả lời giả để đánh dấu thành công.

Refresh chỉ đọc dữ liệu, khôi phục ca/lần chạy/message từ URL và PostgreSQL. Nó không gửi lại lệnh chạy, lưu lịch sử hoặc xử lý lại. Một lượt tự động hoặc lưu lịch sử được chạy tại một thời điểm; API restart giữa lượt chạy sẽ đánh dấu gián đoạn. Ca thất bại dừng các ca tiếp theo, nhưng vẫn giữ các công việc đã gửi để theo dõi.

## Xem lịch sử và quản lý message

Bấm **Lịch sử** để gồm cả dữ liệu đã lưu, rồi chọn **Lần chạy**. Bộ lọc trạng thái, tên video hoặc mã message áp dụng trong phạm vi đang xem. Giờ hiển thị theo Việt Nam; đưa chuột lên thời gian để xem cả ngày.

**Lưu lần chạy này** chỉ lưu ca đang chọn. Tại **Tất cả messages**, **Lưu tất cả hoạt động** áp dụng cho hoạt động hiện tại. Thao tác lấy các delivery lỗi đã kết thúc ra khỏi DLQ và ẩn công việc khỏi bảng mặc định; giữ kết quả, lịch sử và yêu cầu chưa gửi được để đối chiếu. Nó từ chối nếu còn công việc/lease/delivery đang hoạt động và không purge toàn bộ broker. Nếu gặp message không xác định, thao tác dừng và trả lại message.

**Thử xử lý lại** chỉ có ở lỗi tạm thời đủ điều kiện trên V2/V3, giữ cùng Message ID và lịch sử. Lỗi vĩnh viễn, đặc biệt video thiếu phụ đề, không có thao tác này. Giới hạn gọi AI vẫn áp dụng. Công việc đã lưu vào lịch sử không được gửi lại từ màn hình này.

Các trạng thái là diễn biến được ứng dụng ghi nhận, không phải thao tác lấy từng delivery từ RabbitMQ. Menu **Hệ thống sẵn sàng** có số liệu tổng của broker và tình trạng kết nối khi cần kiểm tra sâu. Xem [ý nghĩa trạng thái message](message-viewer.md).

## Demo hạ tầng

Chọn B0, F1, F5, F6 hoặc F8 rồi mở **Cách chạy demo**. B0 đo năm yêu cầu trực tiếp. F1/F5/F6/F8 dừng/khởi động tiến trình Docker thật, nên chạy từng demo trong terminal, không chạy đồng thời với ca tự động hoặc yêu cầu khác. Ví dụ:

```powershell
pnpm.cmd exec tsx tests/demos.ts F1 --allow-paid
```

Sau demo, bấm **Lịch sử**, chọn lần chạy tương ứng và xem bước đã đối chiếu cùng diễn biến dừng/khởi động thật. Giao diện không có endpoint thực thi shell hoặc Docker tùy ý.

## Kiểm chứng và giới hạn truy cập

`pnpm.cmd test:all` kiểm tra kiểu, unit, BYOK, API, message, lưu riêng lần chạy và UI; không tạo nội dung AI. `pnpm.cmd exec tsx scripts/human-dashboard-smoke.ts` xem lại evidence API thật đã lưu, kiểm tra đối chiếu và desktop/mobile; cần dữ liệu lần nghiệm thu tương ứng trong DB và `test-results/runs`.

Kiểm chứng có phí: `pnpm.cmd exec tsx scripts/real-lab-smoke.ts --allow-paid` chạy H0/F2/F4 qua UI, giới hạn một lời gọi thật mỗi lượt rồi dọn message. Thêm `--negative-only` để chạy F3/NO_TRANSCRIPT không generation. `pnpm.cmd test:dashboard --allow-paid` chạy toàn bộ tám ca tự động và biến thể.

Thao tác quản lý chỉ bật khi `LAB_TEST_ENABLED=true`, có token nội bộ, truy cập localhost/127.0.0.1 cùng origin và header `X-Lab-Action: 1`. Browser không cần nhận hoặc nhập token. UI đọc danh mục và mong đợi từ API; kết quả đến từ jobs/events/calls và assertions của runner, không gán sẵn PASS.
