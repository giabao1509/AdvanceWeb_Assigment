# Adapter LLM và API key riêng

`OPENAI_API_KEY` là tên biến giữ key mặc định; provider có thể là OpenAI hoặc dịch vụ tương thích. Endpoint/model/API protocol là ba cấu hình độc lập, không suy đoán provider từ chuỗi key.

```dotenv
OPENAI_BASE_URL=https://api.river.ai/v1
OPENAI_SUMMARY_MODEL=deepseek-ai/DeepSeek-V4.1-Flash
LLM_API_STYLE=responses
OPENAI_API_KEY=
```

Adapter Responses dùng `responses.create(..., store:false)`, adapter Chat Completions dùng `chat.completions.create`. Cả hai tắt retry tự động của SDK; RabbitMQ policy quyết định retry theo mode. Không tự đổi protocol/model khi provider từ chối vì có thể phát sinh lần gọi ngoài ý muốn.

Header **Xử lý & API** → dùng cấu hình website hoặc key riêng. Key riêng phải kèm base URL, model và protocol. Presets: OpenAI, River, DeepSeek, SiliconFlow, OpenRouter. Endpoint tùy chỉnh phải có exact hostname trong `LLM_ALLOWED_HOSTS`, dùng HTTPS, phân giải về IP Internet công khai; không theo HTTP redirect. Không gửi key mặc định của server tới endpoint do browser chọn: BYOK bắt buộc key riêng.

`jobs.llm_config` snapshot model/endpoint/protocol và nguồn credential tại thời điểm tạo, bất biến bằng trigger. API key không nằm trong options, RabbitMQ, public GET, artifacts hay browser storage. Key riêng mã hóa AES-256-GCM với AAD là Job ID; `CREDENTIAL_ENCRYPTION_KEY` 32 byte sinh bởi `pnpm env:setup`, cùng dùng ở API và hai workers. Giữ key mã hóa ổn định qua restart để đọc được jobs còn chờ. Credential hết hạn sau 24 giờ, cleanup định kỳ; xóa ngay trong transaction hoàn thành job. Luồng replay sau khi hết hạn sẽ báo `CREDENTIAL_EXPIRED`, cần yêu cầu mới với key riêng.

Đây là lab loopback không đăng nhập. Không đưa dịch vụ lên Internet như một hệ thống lưu key nhiều người dùng. Nếu triển khai ngoài máy, cần HTTPS và mô hình người dùng/quyền truy cập phù hợp; phần đó nằm ngoài phạm vi bài này.

Lỗi `401`/`403`/`404`/`400` từ provider được map thành mã cấu hình/quyền/protocol cụ thể và permanent. Với QUEUE, `429`, `5xx` và timeout được retry theo lịch 1/3/9 giây, tối đa 4 lượt xử lý; hết lượt thì vào DLQ với lý do `RETRIES_EXHAUSTED`. SYNC trả lỗi và lưu FAILED, không tạo message. Raw provider error có thể chứa dữ liệu nhạy cảm nên không được trả/log nguyên khối.

Nguồn protocol: [OpenAI Responses](https://developers.openai.com/api/docs/guides/text), [River inference](https://docs.river.ai/guides/inference/), [River controls](https://docs.river.ai/guides/inference-controls/), [DeepSeek](https://api-docs.deepseek.com/), [SiliconFlow](https://docs.siliconflow.cn/docs/api/chat-completions-post), [OpenRouter](https://openrouter.ai/docs/api_reference/overview).
