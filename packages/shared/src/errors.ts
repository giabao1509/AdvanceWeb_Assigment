export class LabError extends Error {
  constructor(public code: string, message: string, public transient = false, public status = 422) {
    super(message); this.name = transient ? 'TransientError' : 'PermanentError';
  }
}
export function typedError(error: unknown): LabError {
  if (error instanceof LabError) return error;
  const e = error as { status?: number; code?: string; name?: string };
  if (e.status === 429 || (e.status && e.status >= 500) || ['ETIMEDOUT', 'ECONNRESET', 'ECONNREFUSED'].includes(e.code || '') || e.name === 'TimeoutError' || e.name === 'AbortError') {
    return new LabError('EXTERNAL_TEMPORARY', 'Dịch vụ bên ngoài tạm thời không phản hồi.', true, 503);
  }
  if (e.status === 401 || e.status === 403 || e.status === 404) return new LabError('PROVIDER_CONFIGURATION', 'Kiểm tra API key, quyền truy cập và model trong cấu hình server.', false, 502);
  return new LabError('UNKNOWN_EXTERNAL_ERROR', 'Không thể hoàn tất xử lý. Xem mã lỗi và log cục bộ.', false, 502);
}
export function errorRecord(e: LabError) { return { type: e.name, code: e.code, message: e.message }; }
