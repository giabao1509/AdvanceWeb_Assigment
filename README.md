# briefly. — Tóm tắt video YouTube

Nhập link YouTube, chọn ngôn ngữ và độ dài, rồi đọc bản tóm tắt từ phụ đề của video. Ứng dụng dùng API AI thật, với cấu hình mặc định của hệ thống hoặc API key riêng.

Dự án minh họa hai cách xử lý một tác vụ mất thời gian: **Đồng bộ** và **Qua hàng đợi**. Tab Demo cho phép quan sát message, thử lỗi và tự dừng/bật dịch vụ để xem hệ thống phục hồi.

> Chỉ đọc transcript/phụ đề, không nhận dạng giọng nói từ audio. Video không có transcript sẽ báo lỗi cụ thể và không tự thử lại.

## 1. Chuẩn bị

- Windows, Docker Desktop đang dùng Linux containers.
- Node.js 24 và pnpm 9.15.4. Nếu chưa có pnpm: `npm install -g pnpm@9.15.4`.
- Kết nối Internet tới YouTube và nhà cung cấp AI tương thích Responses hoặc Chat Completions.

## 2. Cấu hình API

Nếu chưa có `.env`, sao chép `.env.example` thành `.env`. Điền key và kiểm tra ba thông tin đi cùng key: địa chỉ dịch vụ, model, kiểu API. Ví dụ cấu hình River của dự án:

```dotenv
OPENAI_API_KEY=điền_key_của_bạn
OPENAI_BASE_URL=https://api.river.ai/v1
OPENAI_SUMMARY_MODEL=deepseek-ai/DeepSeek-V4.1-Flash
LLM_API_STYLE=responses
```

Tên biến `OPENAI_API_KEY` cũng giữ key của provider tương thích; không có nghĩa mọi key đều thuộc OpenAI. Key phải đúng dịch vụ đã chọn.

Giữ `LAB_TEST_ENABLED=true` và `LAB_TEST_TOKEN` để dùng Demo. `CREDENTIAL_ENCRYPTION_KEY` được sinh khi khởi động lần đầu; giữ nguyên để đọc được key riêng của các công việc còn chờ. Không đưa `.env` vào Git.

Có thể để trống key mặc định, sau đó chọn **Xử lý & API → API key của tôi** trên giao diện. Key riêng không lưu trong trình duyệt. [Chi tiết cấu hình provider](docs/providers.md).

## 3. Khởi động

**Cách nhanh trên Windows:** mở `start.bat`. Script cài dependencies, chuẩn bị `.env`, dựng container và mở ứng dụng khi sẵn sàng. Lần đầu có thể lâu hơn vì phải tải image.

**Hoặc chạy bằng PowerShell tại thư mục dự án:**

```powershell
pnpm.cmd install --frozen-lockfile
pnpm.cmd docker:up
```

Mở **http://127.0.0.1:3000/**. Bản chạy đầy đủ có API, bộ phục vụ giao diện/điều khiển demo, hai worker, PostgreSQL và RabbitMQ. Database được tạo bảng và nạp dữ liệu mẫu khi API khởi động.

Kiểm tra khi trang chưa mở được:

```powershell
docker compose --env-file .env -f infra/docker-compose.yml ps
docker compose --env-file .env -f infra/docker-compose.yml logs --tail 60 api operator worker-1 worker-2
```

Dừng bằng `pnpm.cmd docker:down`. Lệnh này giữ volume chứa dữ liệu, không tự xóa lịch sử. Sau khi đổi `.env`, chạy lại `pnpm.cmd docker:up` để container nhận cấu hình mới.

## 4. Dùng ứng dụng

1. Ở tab **Tóm tắt video**, dán link, chọn tiếng Việt/English và độ dài.
2. Mở **Xử lý & API** trên header nếu cần đổi cách xử lý hoặc API key.
3. Bấm **Tóm tắt video**. Link mẫu ngắn: https://www.youtube.com/watch?v=JnfBXjWm7hc.
4. Xem kết quả/lỗi cạnh link. Mỗi lần chạy tự lưu; mở lại ở **Demo & messages → Lịch sử lần chạy**.

| Cách xử lý | Bạn sẽ thấy gì? |
| --- | --- |
| **Đồng bộ — SYNC** | Request chờ đến khi có kết quả hoặc lỗi. Không có message trong broker; thất bại được lưu là FAILED. |
| **Qua hàng đợi — QUEUE** | Request được tiếp nhận trước, worker xử lý phía sau và trang cập nhật tiến độ. HTTP 202 chưa có nghĩa là tóm tắt thành công. |

Mặc định là Qua hàng đợi. Case mẫu tự chọn chế độ và đầu vào theo yêu cầu của case. Số bản tóm tắt 1, 2, 3 là lịch sử kết quả, khác với hai cách xử lý trên.

## 5. Chạy demo và đọc message

Vào **Demo & messages**, chọn **một** mẫu rồi chạy. Các case thông thường tự xử lý sau khi gửi; F4 cần chủ động gỡ lỗi rồi gửi lại. F1/F5/F8/F6 có điểm giữ để bạn tự bấm **Dừng/Khởi động** dịch vụ thật. Chỉ chạy một demo hạ tầng tại một thời điểm; kết thúc bằng **Khôi phục tất cả**.

- **Theo dõi message:** số lượng hiện tại trong broker và bước gần nhất của từng yêu cầu. “Bộ xử lý đang giữ” là message chưa được xác nhận xong, không phải một queue khác.
- **Dữ liệu và lịch sử xử lý:** công việc, từng lượt xử lý, lời gọi AI thật và dữ liệu trước/sau khi gửi lại message.
- **Lịch sử lần chạy:** mở lại link và kết quả. Bản mới nhất đã hoàn thành được ưu tiên; bản cũ có ngày giờ và nút **Xem bản mới nhất**.

Có **5 queue**: `summaries`, `summaries.retry`, `summaries.retry.3s`, `summaries.retry.9s`, `summaries.dlq`. Lỗi tạm thời được thử tối đa **4 lượt**, chờ **1 → 3 → 9 giây** giữa các lượt. Thành công thì dừng sớm. DLQ giữ lỗi vĩnh viễn và lỗi tạm thời đã hết lượt; message ở đó không tự chạy tiếp.

**Từng case, ảnh UI, kiến trúc, API và đánh đổi kỹ thuật:** [Report.md](Report.md) · [Report.html](Report.html). Bản HTML mở trực tiếp, không cần chạy ứng dụng.

## 6. Kiểm chứng dành cho người phát triển

Chạy khi Docker đã sẵn sàng, tuần tự với các demo hạ tầng:

```powershell
pnpm.cmd test:all
```

Bộ này dùng unit/fixture có nhãn và PostgreSQL/RabbitMQ thật, không gọi AI để tạo summary. Có kiểm tra dừng/bật API thật nên không chạy giữa một demo đang thực hiện.

Kiểm chứng UI với API thật, chọn case cụ thể:

```powershell
pnpm.cmd test:workspace:real --allow-paid H0 F2 F4 F7
pnpm.cmd demo:verify-ui --allow-paid
```

Lệnh thứ hai kiểm chứng F1/F5/F8/F6 bằng thao tác UI tự động. Đây là công cụ của người phát triển; người thuyết trình làm các bước bằng tay trong Report. H1 gửi 20 jobs, có thể phát sinh từ 20 lời gọi AI. F2/F4 chèn lỗi kiểm thử trước provider, bước thành công gọi provider thật. Ứng dụng không có dịch vụ Mock-LLM.

[Bằng chứng bản hai chế độ](docs/evidence/two-modes/README.md) ghi rõ phạm vi và kết quả đã kiểm chứng; evidence cũ là lịch sử phiên bản trước.

Khi chỉnh `Report.md`, tạo lại HTML bằng `python scripts/render-report.py`. Kiểm tra nội dung, sơ đồ và bố cục bằng `node scripts/check-report.mjs` (cần Chromium của Playwright).

## 7. Khi gặp vấn đề

| Hiện tượng | Cách xử lý |
| --- | --- |
| Không mở được trang | Mở Docker Desktop, chạy lại `start.bat`; kiểm tra cổng 3000 và container. |
| API/worker vẫn dừng sau demo | Bấm **Khôi phục tất cả**; ứng dụng không tự bật dịch vụ bạn đã dừng. |
| Không có transcript | Chọn video có phụ đề. Ứng dụng không tải audio để thay thế. |
| YouTube trả 429 | Đây là giới hạn truy cập phụ đề, không phải thiếu transcript. Hệ thống thử theo lịch chung; nếu hết lượt, chờ giới hạn giảm rồi chủ động xử lý lại khi đủ điều kiện. |
| Key/model/endpoint bị từ chối | Kiểm tra đúng provider, key, model và Responses/Chat Completions; sửa cấu hình rồi tạo yêu cầu mới. |
| Chưa xuất hiện bản tóm tắt | Xem trạng thái, lỗi và lịch sử xử lý; không kết luận chỉ từ số message bằng 0. |
| Build lỗi chứng chỉ trong mạng có CA riêng | Đặt `BUILD_CA_FILE` trỏ đến file CA công khai rồi build lại; không tắt kiểm tra TLS. |

### Nâng cấp từ dữ liệu V0–V3 cũ

Chỉ dùng khi cần xóa dữ liệu cũ để chuyển sang hai chế độ. Lệnh dưới **xóa lịch sử và message của lab local**, giữ `.env`; không cần chạy khi khởi động thông thường:

```powershell
docker compose --env-file .env -f infra/docker-compose.yml stop api operator worker-1 worker-2
pnpm.cmd exec tsx scripts/reset-lab-state.ts --confirm-reset
pnpm.cmd docker:up
```
