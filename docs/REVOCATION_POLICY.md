# Policy thu hồi

## 1. Alice/Bob gỡ consent

AS yêu cầu session và CSRF hợp lệ. Trong transaction: đánh dấu consent và mọi refresh family/token của cặp user + taxi-web revoked. Full từ chối refresh tiếp theo bằng 400 `invalid_grant`. Baseline cố ý chưa enforce cờ revoked khi gọi trực tiếp token endpoint.

Access token còn hạn vẫn được Wallet API nhận tới **exp ban đầu**, vì consent revoke không ghi grant vào denylist. Tối đa còn phần thời gian chưa dùng của TTL 120 giây. Đây là policy của resource API, khác với trạng thái liên kết trong sản phẩm Taxi.

### Đồng bộ trạng thái Taxi — cập nhật 29/10/2026

- Taxi gọi `POST /internal/grant-status` tại AS qua kênh server có client secret. AS tra hash refresh token, user/client/consent/family và thời hạn; chỉ trả `active`, `revoked` hoặc `expired`. Request này không cấp hay xoay token, không sửa consent hoặc gia hạn TTL, không trả credential cho browser.
- `/api/state`, xác nhận intent, tạo booking và worker thanh toán kiểm lại grant. Nếu biết quyền bị thu hồi, Taxi xóa vault và lưu `revoked`; quyền hết hạn là `expired`. UI hiển thị cần liên kết lại, không tiếp tục dùng access token cũ để thanh toán qua Taxi. Hành vi sản phẩm này áp dụng cả hai mode; baseline AS vẫn có lỗi refresh trong phép thử trực tiếp.
- UI đồng bộ khi mở tab Ví/Đặt chuyến, quay lại cửa sổ và mỗi 5 giây khi trang hiển thị. Thao tác ví thất bại vẫn đọc lại state. Vì vậy revoke không cần chờ access token hết hạn mới cập nhật nhãn.
- AS không phản hồi: trả trạng thái `unavailable`, giữ nguyên vault đã lưu, không khẳng định grant còn active hay đã revoke. Mutation mới bị chặn 503; AS hoạt động lại thì kiểm lại, không tự unlink hoặc refresh để kiểm tra.
- Không hủy ngược giao dịch đã hoàn tất hoặc bảo đảm hủy một request đã vượt bước kiểm quyền ngay trước khi revoke. Chuyến confirmed giữ nguyên; retry cùng key vẫn không tạo thêm charge.

Evidence mới kiểm hai ranh giới riêng: giữ access token trước revoke để gọi trực tiếp Wallet API vẫn 200 đến exp, direct refresh tại AS là 400 ở secure / 200 ở baseline; trong khi Taxi đã hiện revoked và từ chối dùng liên kết ở cả hai mode. Không dùng kết quả UI để suy ra access token đã bị resource server thu hồi tức thì.

## 2. Code bị dùng lại

AS trước tiên kiểm đúng client, redirect và verifier, rồi mới nhận diện replay để không cho request sai binding thu hồi grant người khác. Replay đúng binding:

1. Ghi grant_id vào `revocations.sqlite.revoked_grants`.
2. Thu hồi mọi refresh family phát từ code đó.
3. Commit rồi trả 400 `invalid_grant`.
4. Wallet API tra store read-only sau verify JWT; token cùng grant nhận 401 ngay trên các request kiểm tra sau commit.

AS dùng SQLite ATTACH, main/store là file thật, `journal_mode=DELETE`, `synchronous=FULL`; không WAL. API lỗi đọc store → 503, không fail open. Đây là thiết kế một host, không phải distributed introspection. Không đảo ngược charge đã hoàn tất trước thu hồi.

## 3. Refresh reuse

Kiểm đúng client, family/consent/hạn rồi mới xem used_at. Token cũ xuất hiện lại → revoke cả family và grant, commit rồi trả invalid_grant. Token mới cùng family cũng không dùng được nữa. Token đưa bởi client khác bị từ chối mà không phá family hợp lệ.

Hai refresh đồng thời có một winner; request còn lại được coi là reuse và thu hồi family. Vì vậy Taxi serialize mọi refresh theo user, kể cả đường web và job. Không blind-retry refresh sau network timeout; yêu cầu liên kết lại nếu không xác định được kết quả rotation.

## Giới hạn

Một worker Taxi, một AS process và một API process mỗi mode. Có evidence HTTP song song; chưa chứng minh power-loss/multi-process transaction trên mọi filesystem. Chia sẻ revocation DB chỉ phù hợp lab cùng máy; production cần AS được kiểm chứng và cơ chế thu hồi phân tán có SLA rõ ràng.
