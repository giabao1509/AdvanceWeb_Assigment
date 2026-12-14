import type {
  DataComparison,
  ComparisonColumn,
} from "../../../packages/shared/src/demo-guide.js";

type Run = { case_id: string; detail: Record<string, any> };
type Snapshot = {
  at: string;
  jobs: any[];
  inboxes: any[];
  library: any;
  receiver_ok: boolean;
  attempts: any[];
};
const unknown = "Chưa kiểm tra được";
const names: Record<string, string> = {
  dispatch: "Dispatch outbox",
  summary: "Bản tóm tắt",
  outbox: "Result outbox",
  webhook: "Gửi webhook",
  inbox: "Inbox Thư viện",
};
const targets: Record<string, string> = {
  dispatch: "dispatch",
  summary: "generation",
  outbox: "outbox",
  webhook: "webhook",
  inbox: "inbox",
};
const purposes: Record<string, string> = {
  dispatch: "Gửi yêu cầu vào RabbitMQ",
  summary: "Kết quả AI được lưu trong DB",
  outbox: "Gửi kết quả sang Thư viện",
  webhook: "Phản hồi của lần gửi HTTP",
  inbox: "Nhận và xử lý kết quả",
};
const stages: Record<string, string> = {
  at_marker: "Khi chờ Kill",
  crash: "Sau Kill",
  recovery: "Worker phục hồi",
  results: "Đã lưu kết quả",
  dead: "Đã hết lượt gửi tự động",
  replay_done: "Sau khi gửi lại",
  delivery_error: "Khi ghi nhận lần gửi lỗi",
  connection_retry: "Sau khi tự gửi lại",
  receiver_waiting: "Đã nhận, chưa xử lý",
  newer: "Bản mới đến trước",
  older: "Sau khi bản cũ đến",
  applied: "Thư viện cập nhật",
  probe_tampered: "Sau khi sửa nội dung",
  probe_signature: "Sau chữ ký sai",
  probe_old: "Sau thời gian quá cũ",
  probe_future: "Sau thời gian tương lai",
  probe_duplicates: "Sau khi gửi trùng",
  probe_conflict: "Sau nội dung xung đột",
};
export function buildComparison(run: Run, current: Snapshot): DataComparison {
  const identities = current.jobs.length
    ? current.jobs
    : (run.detail.job_ids || []).map((id: string) => ({ id }));
  const rows = identities.flatMap((j: any) =>
    Object.keys(names).map((phase) => ({
      id: j.id + ":" + phase,
      label: names[phase]!,
      description: purposes[phase],
      target: targets[phase]!,
      job_id: j.id,
      version: j.version,
    })),
  );
  rows.push({
    id: "library",
    label: "Bản trong Thư viện",
    description: "Phiên bản và số lần cập nhật",
    target: "inbox",
    job_id: undefined,
    version: undefined,
  });
  const column = (
    id: string,
    title: string,
    data: any,
    live = false,
  ): ComparisonColumn => {
    const values: Record<string, string> = {};
    for (const identity of identities) {
      const j = data.state?.find((item: any) => item.id === identity.id);
      const i = j?.event_id
        ? data.inboxes?.find((item: any) => item.event_id === j.event_id)
        : null;
      const attempts =
        data.attempts?.filter((item: any) => item.event_id === j?.event_id) ||
        [];
      const attempt = attempts.at(-1);
      const value: Record<string, string> = {
        dispatch:
          j?.dispatch_status === "SENT"
            ? "Đã gửi vào RabbitMQ"
            : j?.dispatch_status === "PENDING"
              ? "Chờ gửi vào RabbitMQ"
              : unknown,
        summary:
          j?.has_summary === true
            ? "Đã lưu"
            : j?.has_summary === false
              ? "Chưa lưu"
              : unknown,
        outbox: j?.event_id
          ? {
              PENDING: "Đã tạo, chờ gửi",
              DELIVERED: "Đã giao",
              DEAD: "Đã dừng gửi tự động",
            }[j.delivery_status as string] || "Đã tạo; chưa rõ trạng thái gửi"
          : j?.event_id === null
            ? "Chưa tạo"
            : unknown,
        webhook:
          j?.delivery_status === "DELIVERED"
            ? "Đã nhận xác nhận thành công"
            : attempt
              ? ({
                  STARTED: "Đang gửi, chưa lưu xác nhận",
                  UNKNOWN: "Chưa rõ lần gửi trước thành công hay chưa",
                  RETRYABLE:
                    j?.delivery_status === "DEAD"
                      ? "Gửi lỗi; đã hết lượt thử tự động"
                      : "Lần gửi lỗi, chờ thử lại",
                  REJECTED: "Bị từ chối",
                  ACKNOWLEDGED: "Đã nhận xác nhận thành công",
                }[attempt.outcome as string] || attempt.outcome) +
                (attempt.http_status ? ` · HTTP ${attempt.http_status}` : "")
              : Array.isArray(data.attempts)
                ? "Chưa có lần gửi"
                : unknown,
        inbox:
          data.receiver_ok === false
            ? unknown
            : i
              ? (i.status === "PROCESSED"
                  ? i.applied === false
                    ? "Đã xử lý; giữ bản đang có"
                    : "Đã nhận và xử lý"
                  : "Đã nhận, chờ xử lý") +
                (i.duplicate_count
                  ? ` · thêm ${i.duplicate_count} bản sao`
                  : "")
              : data.receiver_ok === true && Array.isArray(data.inboxes)
                ? "Chưa nhận"
                : unknown,
      };
      if (id.startsWith("probe_") && data.statuses)
        value.webhook = `Phép thử trả HTTP ${data.statuses.join(", ")}`;
      else if (id === "at_marker" && data.http_status)
        value.webhook += ` · HTTP ${data.http_status}`;
      if (
        !live &&
        id === "at_marker" &&
        data.transaction?.state === "uncommitted"
      ) {
        if (run.case_id === "F1") value.summary = "Đang lưu dở, chưa lưu xong";
        if (run.case_id === "F7") value.inbox = "Đang xử lý dở, chưa lưu xong";
      }
      if (
        id === "crash" &&
        data.ok &&
        run.case_id === "F1" &&
        j?.has_summary === false
      )
        value.summary = "Chưa lưu; phần làm dở đã bị hủy";
      if (
        id === "crash" &&
        data.ok &&
        run.case_id === "F7" &&
        i?.status === "RECEIVED"
      )
        value.inbox = "Chờ xử lý lại; phần làm dở đã bị hủy";
      for (const phase of Object.keys(names))
        values[identity.id + ":" + phase] = value[phase]!;
    }
    values.library =
      data.receiver_ok === false || data.library === undefined
        ? unknown
        : data.library
          ? `v${data.library.version} · đã cập nhật ${data.library.applied_count} lần`
          : "Chưa có bản tóm tắt";
    return {
      id,
      title,
      at: data.observed_at || data.at,
      current: live,
      values,
      note:
        !data.state && !live
          ? "Lượt cũ chưa lưu đủ dữ liệu từng khâu ở mốc này. " +
            (data.text || "")
          : undefined,
    };
  };
  const observations = run.detail.guide_observations || {};
  const keys =
    run.case_id === "F9"
      ? ["results", "newer", "older"]
      : ["F1", "F2", "F3", "F7"].includes(run.case_id)
        ? ["at_marker", "crash", "recovery", "applied"]
        : [
            "results",
            "delivery_error",
            "connection_retry",
            "dead",
            "replay_done",
            "receiver_waiting",
            "applied",
            ...Object.keys(stages).filter((key) => key.startsWith("probe_")),
          ];
  const columns = keys
    .filter((key) => observations[key])
    .map((key) => column(key, stages[key]!, observations[key]));
  columns.sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  columns.push(
    column("current", "Hiện tại", { ...current, state: current.jobs }, true),
  );
  return { rows, columns };
}
