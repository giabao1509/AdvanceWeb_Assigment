# Quyết định và giới hạn

- **HTTP loopback** theo yêu cầu mới của người dùng. Không có TLS và cookie Secure; không triển khai thành dịch vụ công khai. ES256 bảo vệ tính xác thực token, không mã hóa đường truyền.
- **Node 22.17.1 hiện có** đã chạy được, thay cho mục tiêu Node 24 ban đầu. Lockfile ghi phiên bản dependency thật. Một package root và TypeScript shared modules thay workspaces/packages riêng để chạy bài gọn hơn.
- **HTML/CSS/JS không framework**, không CDN. UI ưu tiên đặt chuyến; lịch chuyến đang mở cập nhật 4 giây. Diagnostics chỉ tải khi mở tab; không thêm SPA/build pipeline.
- **Opaque SQLite sessions** là adapter ngắn cho lab, random SID lưu hash, rotate sau login, HttpOnly/SameSite và CSRF. Không dùng JWT trong cookie hoặc tự viết OAuth client. Taxi dùng openid-client; script tấn công được phép gọi HTTP trực tiếp.
- **Baseline/full cùng nguồn hiện tại**, mode cố định lúc process start, data/key/cookies riêng. Có kết quả so sánh policy chạy thật; không tuyên bố có commit lịch sử baseline-only trước khi viết secure implementation.
- **JWT offline + local revocation lookup** giải quyết code replay với TTL ngắn. Đây là shared filesystem coupling có chủ đích; không phải kiến trúc microservice đa host.
- **SQL trực tiếp, transaction ngắn** giúp đọc được điều kiện consume/rotate/charge. Một process mỗi service; evidence race qua HTTP không thay chứng minh multi-process/power-loss.
- **Một worker, lock theo user** tránh refresh song song. Jobs bền vững; retry charge giữ idempotency key. Không bảo đảm distributed exactly-once; crash giữa refresh và lưu vault có thể cần link lại.
- **Taxi và Wallet có tài khoản seed riêng**, đều kiểm mật khẩu Argon2id và session. Không còn tự gán identity Alice. Dashboard đọc ví/lịch sử charge qua API Bearer theo sub/client; không công khai danh sách ví hoặc route `/lab/*`. Log/trace nội bộ cần xác thực giữa service. Mật khẩu seed vẫn được ghi trong trang hướng dẫn phục vụ bài thực hành.
- **Liên kết ví một lần, dùng lại grant** theo quyết định 29/10/2026. Intent nhận báo giá 10 phút gắn user/session; dùng quyền hiện hữu hợp lệ hoặc chuyển AS để cấp lại. Deny không tạo booking/charge. Snapshot giá/giờ giữ nguyên khi retry; chưa có bản đồ, inventory ghế hoặc điều phối xe.
- **Kiểm trạng thái grant phía server** qua AS, độc lập với refresh và policy resource-token TTL. Taxi dừng dùng liên kết đã biết revoked ở cả hai mode; baseline AS vẫn cho thấy lỗi refresh khi gọi trực tiếp. AS không truy cập được thì trạng thái chưa xác minh và chặn mutation mới, giữ vault để kiểm lại khi phục hồi. Đổi lại, xác nhận/thanh toán phụ thuộc AS đang sẵn sàng dù access token có thể chưa hết hạn.
- **Kiểm chứng tập trung ở ranh giới nghiệp vụ.** Kiểm giá/giờ và migration độc lập; smoke/browser dùng app trên DB/cổng riêng, attack cases và evidence TTL thật. Chưa kiểm HA, MFA, load/soak, multi-host, HSM/KMS, toàn bộ malformed JWT hoặc power-loss.
- Rate limit là in-memory theo process; database/demo có thể tăng dần qua các lượt chạy. Dùng reset:demo khi muốn bắt đầu lại. Không xem các lần chạy local là chứng nhận production.

Ưu tiên tiếp theo nếu mở rộng: thay AS lab bằng sản phẩm đã kiểm chứng; TLS; quản lý/rotate key và secret; revocation events hoặc introspection; distributed refresh coordination; tách diagnostic surface khỏi production API.
