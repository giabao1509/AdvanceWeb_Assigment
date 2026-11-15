export class LabError extends Error {
  constructor(
    public code: string,
    message: string,
    public transient = false,
    public status = 422,
    public retryAfterMs?: number,
  ) {
    super(message);
    this.name = transient ? "TransientError" : "PermanentError";
  }
}
export function typedError(error: unknown): LabError {
  if (error instanceof LabError) return error;
  const e = (error || {}) as {
    status?: number;
    code?: string;
    name?: string;
    headers?: Headers | Record<string, string>;
  };
  const headers = e.headers;
  const value =
    headers &&
    ("get" in headers && typeof headers.get === "function"
      ? headers.get("retry-after")
      : (headers as Record<string, string>)["retry-after"]);
  const retryAfterMs = value
    ? /^\d+$/.test(value)
      ? Number(value) * 1000
      : Math.max(0, Date.parse(value) - Date.now()) || undefined
    : undefined;
  if (e.code === "40P01")
    return new LabError(
      "DB_DEADLOCK",
      "Database đã hủy transaction do deadlock. Đây là lỗi tạm thời, có thể thử lại.",
      true,
      503,
    );
  if (e.status === 429)
    return new LabError(
      "LLM_RATE_LIMITED",
      "Dịch vụ AI trả lỗi 429 do giới hạn truy cập.",
      true,
      503,
      retryAfterMs,
    );
  if (e.status && e.status >= 500)
    return new LabError(
      "LLM_SERVICE_UNAVAILABLE",
      `Dịch vụ AI trả lỗi HTTP ${e.status}. Đây là lỗi tạm thời từ nhà cung cấp.`,
      true,
      503,
      retryAfterMs,
    );
  if (
    error instanceof APIConnectionError ||
    [
      "ETIMEDOUT",
      "ECONNRESET",
      "ECONNREFUSED",
      "EAI_AGAIN",
      "UND_ERR_CONNECT_TIMEOUT",
    ].includes(e.code || "") ||
    e.name === "APIConnectionError" ||
    e.name === "APIConnectionTimeoutError" ||
    e.name === "TimeoutError" ||
    e.name === "AbortError"
  ) {
    return new LabError(
      "EXTERNAL_TEMPORARY",
      "Dịch vụ bên ngoài tạm thời không phản hồi.",
      true,
      503,
    );
  }
  if (e.status === 401)
    return new LabError(
      "LLM_AUTHENTICATION_FAILED",
      "API key không hợp lệ với provider đã chọn. Kiểm tra key và base URL.",
      false,
      502,
    );
  if (e.status === 403)
    return new LabError(
      "LLM_PERMISSION_DENIED",
      "API key chưa được cấp quyền dùng model hoặc dịch vụ này.",
      false,
      502,
    );
  if (e.status === 404)
    return new LabError(
      "LLM_MODEL_OR_ENDPOINT_NOT_FOUND",
      "Không tìm thấy model hoặc API endpoint. Kiểm tra tên model, base URL và Responses/Chat Completions.",
      false,
      502,
    );
  if (e.status === 400 || e.status === 422)
    return new LabError(
      "LLM_REQUEST_REJECTED",
      "Provider từ chối yêu cầu. Kiểm tra model và API protocol; yêu cầu không được tự retry.",
      false,
      502,
    );
  return new LabError(
    "UNKNOWN_EXTERNAL_ERROR",
    "Không thể hoàn tất xử lý. Xem mã lỗi và log cục bộ.",
    false,
    502,
  );
}
export function errorRecord(e: LabError) {
  return {
    type: e.name,
    code: e.code,
    message: e.message,
    ...(e.retryAfterMs ? { retry_after_ms: e.retryAfterMs } : {}),
  };
}
import { APIConnectionError } from "openai";
