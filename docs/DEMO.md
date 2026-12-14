# Demo sản phẩm Taxi / Wallet

## Đặt chuyến

1. Chạy `npm.cmd run dev`, mở full security tại `http://localhost:5103`.
2. Chọn Bến Thành → sân bay, ngày mai lúc 12:00, bấm Xem giá. Mặc định 45.000đ, gồm giá cơ bản và phụ phí 0đ. Đổi sang 08:00 và xem giá lại: 60.000đ. Server tính và lưu báo giá 10 phút.
3. Xác nhận & thanh toán. Đăng nhập Taxi bằng `alice / Taxi-alice-2026!` nếu cần; kiểm tra lại giá rồi bấm xác nhận.
4. Lần đầu cần liên kết, đăng nhập Wallet bằng `alice / Alice-demo-2026!` rồi Đồng ý liên kết. App tiếp tục intent đã xác nhận; chỉ báo thành công sau charge thật.
5. Đặt thêm chuyến khác: dùng lại quyền ví, không cần consent mới. Mở Chuyến của tôi để xem giá đã chốt, giờ đón và trạng thái từ DB.
6. Ví của tôi có số dư, liên kết/cấp lại quyền và đường dẫn quản lý quyền tại AS. Thiếu số dư hoặc lỗi thanh toán không hiện Đã xác nhận.

Thử đặt trùng: giữ nguyên tài khoản, hai điểm và ngày/giờ của chuyến vừa thanh toán, lấy báo giá mới và xác nhận. App trả đúng mã vé/chuyến cũ, thông báo không trừ thêm tiền; số dư và số booking không tăng. Đổi giờ từ 08:00 sang 08:30 hoặc đổi ngày sẽ là chuyến khác. Nếu chuyến cũ đang chờ/lỗi thanh toán, mở chuyến cũ để xử lý thay vì tạo thêm.

## Preset và case

- Mở Kiểm thử → chọn giờ thường/cao điểm/ban đêm/tuyến khác → Điền vào form. Preset chưa đặt chuyến; người dùng xem giá và xác nhận qua cùng API sản phẩm.
- Sáu case protocol có nút Chạy HTTP thật; kết luận lấy từ status/body thực. Grant kiểm thử độc lập với grant đặt chuyến. M2M baseline có thể trừ 1.000đ của ví Alice; chỉ chạy trên dữ liệu local phù hợp.
- Đổi baseline/full để so sánh cùng request; hai mode có data/session riêng. Đổi mode không sao chép hoặc tự thanh toán chuyến đang điền.

## Chi tiết kỹ thuật

Chỉ mở tab khi cần. Chọn thao tác gần đây hoặc chuyến đã lưu, xem Request / Response và Sequence diagram. Bấm mũi tên để đọc payload đã che, Escape đóng popup. Phần job/nhật ký hiện trạng thái, số lượt xử lý và dữ liệu thuộc tài khoản hiện tại; không gom log toàn cục của user khác.

Nút Gửi lại cùng chuyến dùng đúng ticket/trip/key, charge duplicate không trừ tiền thêm. Trong sản phẩm, nút thử thanh toán lại chỉ hiện cho chuyến lỗi hoặc chưa xác định thanh toán.

## Job sau logout

Lấy báo giá → mở Kiểm thử → Xác nhận báo giá & lên lịch thanh toán → cấp quyền nếu cần. Sau khi đã lưu chuyến chờ thanh toán, đăng xuất Taxi. Chờ access token hết hạn thật; worker refresh/charge bằng grant đã được cấp. Đăng nhập lại và xem Chuyến của tôi; mở kỹ thuật để xem `active_taxi_sessions=0` và refresh trước charge. Quote hết hạn sau khi đã tạo job không làm giá chuyến thay đổi.

Gỡ quyền tại AS rồi quay lại tab Taxi: Ví của tôi chuyển “Quyền đã bị gỡ — cần liên kết lại”, số dư cũ được bỏ, trước hoặc trong vòng polling 5 giây. Bấm Cập nhật số dư vẫn bị chặn và giữ nhãn đúng. Liên kết lại mở consent thật; cấp quyền thành công mới trở lại Đã liên kết.

AS ngừng hoạt động thì UI hiện chưa xác minh được quyền, không khẳng định ví còn liên kết hoặc đã bị gỡ. AS phục hồi thì kiểm lại; kiểm state không xoay token. Access token cũ gọi trực tiếp Wallet API vẫn theo policy TTL đã công bố, nhưng Taxi dừng dùng grant đã biết revoked. Đăng xuất Taxi tự nó không thu hồi grant.

## Giới hạn và kiểm tra

Để bắt đầu lại trên UI: đăng nhập → Kiểm thử → Reset dữ liệu mode này. Đọc phạm vi rồi Hủy hoặc Xác nhận reset. Supervisor tự dừng/reset/khởi động lại ba service; chờ thông báo hoàn tất và đăng nhập lại. Ví Alice/Bob về 1.000.000đ, không còn chuyến/job/liên kết/consent cũ; mode bên kia giữ nguyên. Nút không reset khi đang xử lý thanh toán/case. Không dùng CLI xóa DB trong lúc service đang giữ file.

Một người mỗi chuyến, chọn điểm có sẵn, chưa có bản đồ/tài xế/hủy/hoàn tiền. Giá và ví là dữ liệu local; không dùng tiền thật. HTTP loopback theo phạm vi bài.

`npm.cmd test` và `npm.cmd run test:e2e` tự khởi động app trên DB/cổng riêng. `npm.cmd run evidence:submission` thu bằng chứng có TTL thật. Các kết quả mới và giới hạn nghiệm thu ghi trong `PROGRESS.md`.
