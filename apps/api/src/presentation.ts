import { scenarios } from "../../../packages/shared/src/scenarios.js";
type Row = Record<string, any>;
export const statusLabels: Record<string, string> = {
  waiting: "Chờ xử lý",
  processing: "Đang xử lý",
  retrying: "Chờ thử lại",
  attention: "Cần xử lý lỗi",
  done: "Hoàn thành",
  unconfirmed: "Chưa xác nhận gửi",
};
export function activityStatus(row: Row) {
  if (row.status === "DONE") return "done";
  if (["FAILED", "DEAD_LETTERED"].includes(row.status)) return "attention";
  if (row.stage === "RETRY_WAIT") return "retrying";
  if (row.is_processing) return "processing";
  if (!row.published_at && !Number(row.attempt_count))
    return row.execution_mode === "SYNC" ? "waiting" : "unconfirmed";
  return "waiting";
}
export function caseIdFor(runId: unknown) {
  if (typeof runId !== "string") return null;
  return (
    Object.keys(scenarios).find((id) => runId.startsWith(`${id}-`)) || null
  );
}
export function workerLabel(id: string) {
  if (id === "api-v0") return "Xử lý trực tiếp";
  if (id === "worker-1") return "Bộ xử lý 1";
  if (id === "worker-2") return "Bộ xử lý 2";
  return "Bộ xử lý";
}
export function humanError(code: string | null | undefined) {
  const known: Record<string, string> = {
    NO_AUDIO: "Video không có âm thanh. Đã dừng và không tự thử lại.",
    NO_TRANSCRIPT:
      "Video không có phụ đề. Cần chọn video khác; lỗi này không được tự thử lại.",
    EXTERNAL_TEMPORARY:
      "Dịch vụ bên ngoài đang bận hoặc kết nối tạm thời gặp lỗi.",
    LLM_RATE_LIMITED: "Dịch vụ AI trả lỗi 429 do giới hạn truy cập.",
    LLM_SERVICE_UNAVAILABLE: "Dịch vụ AI trả lỗi máy chủ (HTTP 5xx).",
    PROVIDER_DNS_TEMPORARY:
      "Kết nối mạng tới dịch vụ AI đang gặp lỗi tạm thời.",
    PROVIDER_DNS_FAILED:
      "Không tìm được địa chỉ dịch vụ AI. Cần kiểm tra kết nối và cấu hình.",
    LLM_AUTHENTICATION_FAILED:
      "Key AI không được chấp nhận. Cần cập nhật cấu hình trước khi gửi yêu cầu mới.",
    LLM_PERMISSION_DENIED: "Key AI chưa có quyền dùng dịch vụ hoặc model này.",
    LLM_MODEL_OR_ENDPOINT_NOT_FOUND:
      "Không tìm thấy model hoặc địa chỉ dịch vụ AI đã chọn.",
    OPENAI_KEY_MISSING: "Chưa có key AI để xử lý yêu cầu.",
    CREDENTIAL_EXPIRED:
      "Key riêng đã hết hạn. Cần gửi yêu cầu mới với key còn hiệu lực.",
    LAB_CALL_BUDGET_LIMIT: "Đã hết số lượt gọi AI cho phép của lần chạy này.",
    LLM_BUDGET_LIMIT: "Yêu cầu đã chạm giới hạn số lượt gọi AI.",
    LLM_OUTPUT_INCOMPLETE: "AI chưa trả về bản tóm tắt hoàn chỉnh.",
    VIDEO_DURATION_LIMIT:
      "Video quá dài, đang phát trực tiếp hoặc chưa xác định được thời lượng.",
    YTDLP_TIMEOUT: "Lấy phụ đề mất quá nhiều thời gian.",
    DB_DEADLOCK: "Database hủy transaction do deadlock; có thể thử lại.",
    MISSING_JOB_ID: "Message thiếu job_id; không thể xác định công việc.",
    INVALID_MESSAGE: "Message không khớp với công việc đã lưu.",
    YOUTUBE_RATE_LIMITED:
      "YouTube đang giới hạn truy cập phụ đề (429). Cần chờ trước khi thử lại; chưa thể kết luận video thiếu transcript.",
    YOUTUBE_BUSY:
      "Đang chờ yêu cầu lấy phụ đề khác hoàn tất để tránh truy cập trùng.",
    YOUTUBE_NETWORK_TEMPORARY: "Kết nối tới YouTube tạm thời bị gián đoạn.",
    PUBLISH_UNCONFIRMED: "Yêu cầu đã lưu nhưng chưa xác nhận gửi vào hàng đợi.",
    LEGACY_MOCK_JOB: "Đây là công việc của bộ kiểm thử cũ, chỉ giữ để tra cứu.",
    LAB_DISABLED:
      "Bộ kiểm thử đã tắt. Yêu cầu này được dừng để tránh gọi AI ngoài dự kiến.",
  };
  if (code?.startsWith("LAB_INJECTED_"))
    return `Tình huống kiểm thử: dịch vụ tạm lỗi (${code.split("_").at(-1)}). Lỗi được chèn trước khi gọi AI.`;
  return (
    known[code || ""] ||
    "Chưa thể hoàn tất yêu cầu. Cần kiểm tra kết nối hoặc cấu hình trước khi tiếp tục."
  );
}
export function verdict(result: Row | null, executionStatus?: string) {
  if (!result)
    return {
      status: executionStatus === "INTERRUPTED" ? "INTERRUPTED" : "PENDING",
      label:
        executionStatus === "INTERRUPTED"
          ? "Lần chạy bị gián đoạn"
          : "Chưa có kết luận",
      tone: "neutral",
      description:
        "Chỉ kết luận sau khi có đủ dữ liệu để đối chiếu các điều kiện.",
    };
  if (result.provider_mode !== "real")
    return {
      status: "HISTORICAL",
      label: "Báo cáo từ bộ kiểm thử cũ",
      tone: "neutral",
      description:
        "Kết quả này dùng dữ liệu mock trước đây; không xác nhận hoạt động API thật hiện tại.",
    };
  const valid =
    result.case_id === "B0"
      ? result.samples?.length === 5 &&
        result.samples.every(
          (s: Row) =>
            s.http_status === 200 &&
            s.job?.status === "DONE" &&
            s.job?.message_id === null,
        )
      : result.assertions?.length > 0 &&
        !!scenarios[result.case_id] &&
        scenarios[result.case_id].steps.every((s) =>
          s.assertions.every((i) => result.assertions[i]?.passed === true),
        ) &&
        result.assertions.every((a: Row) => a.passed === true);
  const passed = result.status === "PASS" && valid;
  return {
    status: passed ? "PASS" : "FAIL",
    label: passed ? "Đúng như mong đợi" : "Khác mong đợi",
    tone: passed ? "positive" : "danger",
    description: passed
      ? "Các điều kiện cần chứng minh đã được xác nhận."
      : "Có điều kiện chưa được đáp ứng. Xem diễn biến và phần đối chiếu bên dưới.",
  };
}
export function comparison(caseId: string, result: Row | null) {
  const scenario = scenarios[caseId];
  if (!scenario) return [];
  const conclusion = verdict(result);
  return scenario.steps.map((s) => {
    let state = "pending";
    if (conclusion.status === "HISTORICAL") state = "historical";
    else if (result && caseId === "B0")
      state = conclusion.status === "PASS" ? "confirmed" : "mismatch";
    else if (result) {
      const assertions = s.assertions.map((i) => result.assertions?.[i]);
      if (assertions.some((a) => a?.passed === false)) state = "mismatch";
      else if (assertions.length && assertions.every((a) => a?.passed === true))
        state = "confirmed";
    }
    return {
      expected: s.text,
      state,
      label: {
        pending: "Chờ đối chiếu",
        confirmed: "Đã xác nhận",
        mismatch: "Chưa đáp ứng",
        historical: "Báo cáo cũ",
      }[state],
    };
  });
}
export function timeline(
  jobs: Row[],
  attempts: Row[],
  events: Row[],
  calls: Row[],
  replays: Row[],
) {
  const items: Row[] = [];
  const add = (
    id: string,
    at: unknown,
    text: string,
    description = "",
    tone = "neutral",
  ) => {
    if (at) items.push({ id, at, text, description, tone });
  };
  const eventMap: Record<string, string> = {
    PUBLISH_CONFIRMED: "Yêu cầu đã được gửi vào hàng đợi",
    SUMMARY_COMMITTED: "Bản tóm tắt đã được lưu",
    ACK_SENT: "Đã xác nhận với bộ phân phối",
    DUPLICATE_COMMITTED: "Nhận lại message đã xong; giữ nguyên kết quả",
    DLQ_CONFIRMED: "Message đã được chuyển vào danh sách lỗi",
    LAB_WAIT_FOR_NEWER_VERSION: "Bản cũ đang chờ bản mới hoàn tất",
    INVALID_MESSAGE: "Có message không khớp với yêu cầu đã lưu",
  };
  for (const j of jobs)
    add(
      `created-${j.id}`,
      j.created_at,
      "Yêu cầu đã được lưu",
      j.execution_mode === "SYNC"
        ? "Xử lý trực tiếp, không đưa qua hàng đợi."
        : "",
    );
  for (const a of attempts) {
    add(
      `start-${a.id}`,
      a.started_at,
      a.worker_id === "api-v0"
        ? "Bắt đầu xử lý trực tiếp"
        : `${workerLabel(a.worker_id)} nhận việc${a.redelivered ? " được giao lại" : ""}`,
      `Lượt xử lý ${a.attempt_no}.`,
    );
    if (a.finished_at && !["DUPLICATE", "SUCCEEDED"].includes(a.result))
      add(
        `finish-${a.id}`,
        a.finished_at,
        a.result === "CRASHED"
          ? "Bộ xử lý đã dừng trước khi xác nhận xong"
          : `Lượt ${a.attempt_no} gặp lỗi ${a.error_code === "DB_DEADLOCK" ? "deadlock database" : a.error_code?.includes("429") || a.error_code === "LLM_RATE_LIMITED" ? "429" : a.error_code?.includes("503") ? "503" : ""}`.trim(),
        a.result === "CRASHED"
          ? "Công việc có thể được giao lại."
          : humanError(a.error_code),
        "attention",
      );
  }
  for (const c of calls) {
    add(`call-${c.id}`, c.request_started_at, "Gửi yêu cầu đến AI thật");
    if (c.request_finished_at)
      add(
        `response-${c.id}`,
        c.request_finished_at,
        c.outcome === "SUCCEEDED"
          ? "AI đã trả về nội dung tóm tắt"
          : `Lời gọi AI chưa thành công${c.http_status ? ` (${c.http_status})` : ""}`,
        c.outcome === "SUCCEEDED" ? "" : humanError(c.outcome),
        c.outcome === "SUCCEEDED" ? "positive" : "attention",
      );
  }
  for (const e of events) {
    if (e.event === "RETRY_CONFIRMED")
      add(
        `event-${e.id}`,
        e.created_at,
        "Đã lên lịch thử lại",
        `Dự kiến chờ ${Number(e.detail?.delay_ms || 0) / 1000} giây trước lượt tiếp theo.`,
        "attention",
      );
    else if (e.event === "LAB_FAULT_INJECTED")
      add(
        `event-${e.id}`,
        e.created_at,
        "Tạo tình huống lỗi để kiểm thử",
        e.detail?.http_status
          ? `Chèn lỗi ${e.detail.http_status} trước lời gọi AI; chưa gửi yêu cầu đến dịch vụ AI ở bước này.`
          : humanError(e.detail?.code),
        "attention",
      );
    else if (e.event === "TRANSCRIPT_CACHE_HIT")
      add(
        `event-${e.id}`,
        e.created_at,
        "Dùng lại phụ đề đã lấy gần đây",
        "Không gửi thêm yêu cầu phụ đề tới YouTube.",
      );
    else if (e.event === "YOUTUBE_FETCH_STARTED")
      add(`event-${e.id}`, e.created_at, "Đang lấy phụ đề từ YouTube");
    else if (e.event === "DLQ_CONFIRMED")
      add(
        `event-${e.id}`,
        e.created_at,
        e.detail?.reason === "RETRIES_EXHAUSTED"
          ? `Đã hết ${e.detail.attempt_count} lượt xử lý, chuyển vào hàng đợi lỗi`
          : "Lỗi vĩnh viễn, chuyển vào hàng đợi lỗi",
        humanError(e.detail?.error_code),
        "attention",
      );
    else if (e.event === "CRASH_MARKER")
      add(
        `event-${e.id}`,
        e.created_at,
        "Đã đến điểm dừng của bài demo",
        "Đang chờ thao tác dừng tiến trình thật.",
        "attention",
      );
    else if (eventMap[e.event])
      add(
        `event-${e.id}`,
        e.created_at,
        eventMap[e.event],
        "",
        e.event === "DLQ_CONFIRMED"
          ? "attention"
          : e.event === "SUMMARY_COMMITTED"
            ? "positive"
            : "neutral",
      );
  }
  for (const r of replays)
    add(
      `replay-${r.id}`,
      r.triggered_at,
      r.outcome === "CONFIRMED"
        ? "Đã gửi lại cùng message để xử lý"
        : "Đã yêu cầu xử lý lại message",
      r.outcome === "UNCONFIRMED"
        ? "Chưa xác nhận được việc gửi lại."
        : "Lịch sử các lượt trước được giữ nguyên.",
      "attention",
    );
  return items.sort(
    (a, b) =>
      new Date(a.at).getTime() - new Date(b.at).getTime() ||
      a.id.localeCompare(b.id),
  );
}
