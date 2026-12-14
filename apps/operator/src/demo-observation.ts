import { pool } from "../../../packages/database/src/db.js";
import type {
  GuideView,
  RunObservation,
  StateCheckpoint,
  TraceEntry,
} from "../../../packages/shared/src/demo-guide.js";
import {
  describeRecorded,
  GUIDE_COPY_REVISION,
  plainCopy,
  stepGoals,
} from "./demo-copy.js";

type State = {
  at: string;
  jobs: any[];
  inboxes: any[];
  library: any;
  receiver_ok: boolean;
  markers: any[];
  attempts: any[];
};
type Run = { id: string; case_id: string; detail: Record<string, any> };
const statusText: Record<string, string> = {
  QUEUED: "chưa hoàn tất",
  DONE: "đã hoàn tất",
  FAILED: "đã dừng do lỗi",
  DEAD_LETTERED: "đã chuyển sang xử lý lỗi",
  PENDING: "chờ gửi",
  DELIVERED: "đã giao",
  DEAD: "đã hết lượt hoặc bị từ chối",
  RECEIVED: "đã nhận, chờ xử lý",
  PROCESSED: "đã xử lý",
};
const writeText: Record<string, string> = {
  summary_inserted: "Thêm bản tóm tắt.",
  job_done: "Đổi trạng thái yêu cầu thành hoàn tất.",
  outbox_inserted: "Tạo sự kiện để gửi kết quả.",
  library_updated: "Cập nhật bản mới trong thư viện.",
};
const eventText: Record<string, [string, string]> = {
  DISPATCH_PUBLISH_STARTED: [
    "Dispatcher bắt đầu gửi yêu cầu",
    "Yêu cầu đã lưu được gửi tới RabbitMQ.",
  ],
  DISPATCH_PUBLISH_CONFIRMED: [
    "RabbitMQ xác nhận nhận yêu cầu",
    "Dispatcher đã nhận publisher confirm; worker có thể nhận message để xử lý.",
  ],
  DISPATCH_PUBLISH_FAILED: [
    "Chưa gửi được yêu cầu",
    "Dispatcher ghi nhận lỗi và có thể thử gửi lại message đã lưu.",
  ],
  YOUTUBE_FETCH_STARTED: [
    "Worker bắt đầu lấy phụ đề",
    "Worker đang lấy phụ đề từ YouTube.",
  ],
  TRANSCRIPT_CACHE_HIT: [
    "Worker dùng phụ đề đã lưu",
    "Dùng lại phụ đề đã lưu, không tải lại từ YouTube.",
  ],
  LLM_RESULT_REUSED: [
    "Worker dùng lại kết quả AI đã lưu",
    "Worker dùng kết quả AI còn lưu trong DB để làm tiếp.",
  ],
  SUMMARY_COMMITTED: [
    "Worker đã lưu xong kết quả",
    "Đã lưu bản tóm tắt, đánh dấu hoàn tất và tạo sự kiện kết quả.",
  ],
  DUPLICATE_COMMITTED: [
    "Worker nhận lại yêu cầu đã hoàn tất",
    "Yêu cầu này đã xong, nên worker dùng kết quả đã lưu.",
  ],
  ACK_SENT: [
    "Worker đã gửi ACK cho RabbitMQ",
    "Worker báo cho RabbitMQ biết đã xử lý xong yêu cầu.",
  ],
  PROCESSING_ERROR: [
    "Worker gặp lỗi xử lý",
    "Xem mã lỗi trong chi tiết mốc này.",
  ],
  RETRY_CONFIRMED: [
    "Đã lên lịch xử lý lại",
    "Yêu cầu được đưa vào hàng đợi để thử lại.",
  ],
  DLQ_CONFIRMED: [
    "Đã chuyển message vào DLQ",
    "Yêu cầu lỗi được giữ trong hàng đợi DLQ.",
  ],
};
const outcomeText: Record<string, string> = {
  STARTED: "Đã bắt đầu gửi; chưa lưu kết quả lần gửi này.",
  ACKNOWLEDGED: "Đã nhận phản hồi thành công từ thư viện.",
  UNKNOWN:
    "Relay đã bật lại nhưng chưa biết lần trước đã gửi thành công hay chưa.",
  RETRYABLE: "Lần gửi này bị lỗi. Hệ thống sẽ thử lại nếu còn lượt.",
  REJECTED: "Thư viện từ chối yêu cầu này. Hệ thống không tự gửi lại lỗi này.",
};
const stamp = (v: unknown) => (v instanceof Date ? v.toISOString() : String(v));
function checkpoint(id: string, title: string, data: any): StateCheckpoint {
  const jobs = data.state || [];
  const lines: string[] = jobs.flatMap((j: any) => [
    `Bản v${j.version} ${statusText[j.status] || j.status}. ${j.has_summary ? "Đã có bản tóm tắt" : "Chưa có bản tóm tắt"}; ${j.event_id ? "đã có sự kiện kết quả" : "chưa có sự kiện kết quả"}.`,
    j.result_prepared
      ? "Kết quả AI vẫn còn để dùng lại."
      : "Chưa có kết quả AI để dùng lại.",
  ]);
  if (data.http_status) {
    const last = data.attempts?.at(-1);
    lines.unshift(
      `Thư viện đã trả HTTP ${data.http_status}. Bên gửi ${last?.outcome === "ACKNOWLEDGED" ? "đã" : "chưa"} lưu xác nhận gửi thành công.`,
    );
  }
  if (data.receiver_ok === false)
    lines.push("Lúc này chưa kết nối được thư viện để kiểm tra.");
  else if (data.library !== undefined) {
    lines.push(
      data.library
        ? `Thư viện đang giữ v${data.library.version}; đã cập nhật ${data.library.applied_count} lần.`
        : "Thư viện chưa có bản tóm tắt cho video này.",
    );
    for (const i of data.inboxes || [])
      lines.push(
        `Inbox ${statusText[i.status] || i.status}; nhận thêm ${i.duplicate_count} bản sao; ${i.applied == null ? "chưa cập nhật thư viện" : i.applied ? "đã cập nhật bản này" : "giữ bản đang có"}.`,
      );
  }
  const tx = data.transaction;
  const transaction = tx
    ? [
        ...(tx.writes || [])
          .map((key: string) => writeText[key])
          .filter(Boolean),
        tx.state === "uncommitted"
          ? "Các thay đổi này chưa được lưu xong. Nếu tắt worker lúc này, chúng sẽ bị hủy."
          : "Đã lưu xong các thay đổi này.",
        ...(tx.outbox_written === false
          ? ["Worker chưa tạo sự kiện gửi kết quả."]
          : []),
        ...(tx.inbox_processed_written === false
          ? ["Worker chưa đánh dấu inbox đã xử lý."]
          : []),
      ]
    : undefined;
  return { id, title, at: data.observed_at || data.at, lines, transaction };
}

export function presentGuide(guide: GuideView, run: Run): GuideView {
  const o = run.detail.guide_observations || {};
  guide.copy_revision = GUIDE_COPY_REVISION;
  guide.title = plainCopy(guide.title);
  guide.message =
    guide.status === "complete"
      ? "Các bước kiểm tra đều cho kết quả đúng dự kiến."
      : plainCopy(guide.message);
  for (const step of guide.steps) {
    step.title = plainCopy(step.title);
    step.expected =
      stepGoals[step.id] ||
      (step.id.startsWith("probe_")
        ? "Yêu cầu sai nhận HTTP 401; inbox không lưu sự kiện này."
        : plainCopy(step.expected));
    step.observed = o[step.id]
      ? describeRecorded(step.id, o[step.id])
      : plainCopy(step.observed);
    if (step.action) {
      step.action.label = plainCopy(step.action.label);
      if (step.action.reason)
        step.action.reason = plainCopy(step.action.reason);
    }
  }
  const obs = guide.observation;
  if (!obs) return guide;
  obs.headline = plainCopy(obs.headline);
  obs.lines = obs.lines.map(plainCopy);
  obs.checkpoints = [
    o.at_marker &&
      checkpoint("marker", "Khi hệ thống chủ động giữ worker", o.at_marker),
    o.crash && checkpoint("crash", "Sau khi Kill", o.crash),
    o.recovery && checkpoint("recovery", "Sau khi bật lại", o.recovery),
  ].filter(Boolean) as StateCheckpoint[];
  for (const entry of obs.timeline) {
    entry.title = plainCopy(entry.title);
    if (entry.id.startsWith("marker:")) {
      entry.title = "Hệ thống chủ động giữ worker để bạn thử Kill";
      const detail = plainCopy(entry.description);
      entry.description = detail.startsWith("Case này chủ động")
        ? detail
        : "Case này chủ động giữ worker tại đây để bạn bấm Kill và kiểm tra khả năng phục hồi. " +
          detail;
    }
    if (entry.id === "observation:kill")
      entry.title = "Bạn đã bấm Kill để thử tắt đột ngột";
    entry.description =
      entry.id.startsWith("observation:") && o[entry.id.slice(12)]
        ? describeRecorded(entry.id.slice(12), o[entry.id.slice(12)])
        : /^(job|llm-start|llm-end):/.test(entry.id)
          ? entry.description
          : plainCopy(entry.description);
    entry.actor = plainCopy(entry.actor);
  }
  const setup = run.detail.demo_setup;
  if (setup?.at && !obs.timeline.some((entry) => entry.id === "demo-setup")) {
    const notes = [
      setup.worker_2_stopped &&
        "Chủ động tắt worker tóm tắt 2 để worker 1 xử lý một mình, dễ quan sát.",
      setup.relay_paused &&
        "Chủ động giữ relay chưa gửi kết quả; sẽ cho gửi tiếp ở bước sau của case.",
      setup.library_worker_stopped &&
        "Chủ động tắt worker thư viện để xem kết quả đã nhận vào inbox nhưng chưa được xử lý.",
    ].filter(Boolean);
    if (notes.length) {
      obs.timeline.push({
        id: "demo-setup",
        at: setup.at,
        actor: "Hệ thống · thiết lập case",
        title: "Chủ động dừng để tạo tình huống demo",
        description: notes.join(" "),
        facts: [["Lý do", "Thiết lập của case, không phải sự cố"]],
        tone: "info",
      });
      obs.timeline.sort(
        (a, b) =>
          new Date(a.at).getTime() - new Date(b.at).getTime() ||
          a.id.localeCompare(b.id),
      );
    }
  }
  const relevant =
    o.recovery ||
    (o.crash && !o.restarted ? o.crash : !o.crash ? o.at_marker : null);
  if (relevant) {
    const cp = checkpoint("current", "", relevant);
    obs.lines = run.case_id === "F7" ? cp.lines.slice(2) : cp.lines.slice(0, 2);
    if (relevant === o.at_marker && relevant.transaction) {
      const waiting =
        guide.steps[guide.current]?.action?.id === "kill" &&
        guide.steps[guide.current]?.action?.enabled;
      obs.headline = !waiting
        ? "Dữ liệu lúc hệ thống chủ động giữ worker"
        : relevant.transaction.state === "uncommitted"
          ? `${guide.steps[guide.current]?.action?.label.replace(/^Kill\s+/, "") || "Worker"} đang chờ bạn bấm Kill`
          : `Đã lưu kết quả; ${guide.steps[guide.current]?.action?.label.replace(/^Kill\s+/, "") || "worker"} đang chờ bạn bấm Kill`;
      if (
        !waiting &&
        guide.status === "running" &&
        guide.process_running === false
      )
        obs.headline = "Worker đã tắt. Đang kiểm tra dữ liệu.";
      obs.lines.push(
        relevant.transaction.state === "uncommitted"
          ? "Worker đang lưu dở. Xem tab Đối chiếu dữ liệu để so sánh dữ liệu."
          : "Kết quả đã được lưu trước khi hệ thống giữ worker để thử Kill.",
      );
    }
    if (relevant === o.crash) {
      const next = guide.steps[guide.current]?.action;
      obs.headline =
        next?.id === "restart"
          ? next.label.replace(/^Bật lại /, "Chờ bạn bật lại ")
          : "Worker đã tắt. Đang kiểm tra dữ liệu.";
      if (relevant.ok && ["F1", "F7"].includes(run.case_id))
        obs.lines.push(
          "Phần đang lưu dở đã bị hủy. Dữ liệu đã lưu trước đó vẫn còn.",
        );
    }
    if (relevant === o.recovery)
      obs.headline = "Worker đã chạy lại; kết quả vẫn đầy đủ";
  }
  if (guide.status === "complete") obs.headline = "Đã chạy xong case";
  if (
    guide.status === "running" &&
    o.restarted &&
    !o.recovery &&
    guide.process_running
  )
    obs.headline = "Worker đang xử lý tiếp";
  if (guide.status === "cancelled") obs.headline = "Đã kết thúc lượt chạy này";
  obs.timeline = obs.timeline.filter(
    (e) =>
      !(
        e.id.startsWith("log:") &&
        e.title === "Worker đã lưu xong kết quả" &&
        obs.timeline.some(
          (other) => other.id.startsWith("event:") && other.job_id === e.job_id,
        )
      ),
  );
  return guide;
}

export async function buildRunObservation(
  run: Run,
  state: State,
  guide: GuideView,
): Promise<RunObservation> {
  const ids = run.detail.job_ids || [];
  const [jobs, dispatches, events, processing, calls, logs, inboxTimes] =
    await Promise.all([
      pool.query(
        `SELECT j.id,j.message_id,j.version,j.created_at,j.options,v.canonical_url,v.title,
      char_length(s.content) AS summary_length,left(s.content,320) AS summary_preview
      FROM jobs j JOIN videos v ON v.id=j.video_id LEFT JOIN summaries s ON s.job_id=j.id WHERE j.id=ANY($1::text[]) ORDER BY j.version`,
        [ids],
      ),
      pool.query(
        "SELECT job_id,message_id,status,payload,created_at,sent_at,attempts,last_error FROM job_dispatch_outbox WHERE job_id=ANY($1::text[])",
        [ids],
      ),
      pool.query(
        "SELECT event_id,job_id,body_hash,raw_body,created_at,delivered_at,status,replay_round FROM outbox_events WHERE job_id=ANY($1::text[])",
        [ids],
      ),
      pool.query(
        "SELECT id,job_id,attempt_no,worker_id,redelivered,started_at,result FROM processing_attempts WHERE job_id=ANY($1::text[]) ORDER BY id",
        [ids],
      ),
      pool.query(
        "SELECT id,job_id,provider,model,http_status,outcome,request_started_at,request_finished_at,input_tokens,output_tokens FROM llm_invocations WHERE job_id=ANY($1::text[]) ORDER BY id",
        [ids],
      ),
      pool.query(
        "SELECT id,job_id,event,worker_id,created_at,detail->>'error_code' AS error_code FROM process_events WHERE job_id=ANY($1::text[]) ORDER BY id DESC LIMIT 150",
        [ids],
      ),
      // Receiver timestamps are supplied by its own HTTP response, never inferred from sender HTTP success.
      Promise.resolve(state.inboxes),
    ]);
  const timeline: TraceEntry[] = [];
  const push = (entry: TraceEntry) => timeline.push(entry);
  const context = (jobId: string) => {
    const j = jobs.rows.find((j) => j.id === jobId);
    return [
      ["Job", jobId],
      ["Phiên bản", String(j?.version ?? "—")],
    ] as [string, string][];
  };
  for (const j of jobs.rows)
    push({
      id: `job:${j.id}`,
      at: stamp(j.created_at),
      actor: "API",
      title: "Đã lưu yêu cầu tóm tắt",
      description: `Video ${j.title || j.canonical_url}; phiên bản ${j.version}. Yêu cầu đã được lưu để gửi qua broker.`,
      facts: [...context(j.id), ["Message", j.message_id]],
      data: { youtube_url: j.canonical_url, options: j.options },
      target: "dispatch",
      job_id: j.id,
    });
  for (const d of dispatches.rows) {
    if (d.sent_at)
      push({
        id: `dispatch:${d.job_id}`,
        at: stamp(d.sent_at),
        actor: "Dispatcher → RabbitMQ",
        title: "Broker đã xác nhận message",
        description: `Message đã được gửi tới queue summaries; dispatcher ghi nhận ${d.attempts} lượt gửi.`,
        facts: [
          ...context(d.job_id),
          ["Message", d.message_id],
          ["Queue", "summaries"],
        ],
        data: d.payload || undefined,
        target: "dispatch",
        job_id: d.job_id,
      });
  }
  for (const p of processing.rows)
    push({
      id: `processing:${p.id}`,
      at: stamp(p.started_at),
      actor: p.worker_id,
      title: p.redelivered
        ? "Worker nhận lại message từ broker"
        : "Worker nhận message để xử lý",
      description: `Lượt xử lý ${p.attempt_no}${p.redelivered ? "; RabbitMQ đánh dấu đây là message giao lại" : ""}.`,
      facts: [...context(p.job_id), ["Lượt xử lý", String(p.attempt_no)]],
      target: "progress",
      job_id: p.job_id,
    });
  for (const c of calls.rows) {
    push({
      id: `llm-start:${c.id}`,
      at: stamp(c.request_started_at),
      actor: "Worker → AI",
      title: "Đã bắt đầu gọi AI",
      description: `Gửi yêu cầu tới ${c.provider}, model ${c.model}.`,
      facts: context(c.job_id),
      target: "generation",
      job_id: c.job_id,
    });
    if (c.request_finished_at)
      push({
        id: `llm-end:${c.id}`,
        tone: c.outcome === "SUCCEEDED" ? "success" : "danger",
        at: stamp(c.request_finished_at),
        actor: "AI → Worker",
        title:
          c.outcome === "SUCCEEDED"
            ? "AI đã trả kết quả thành công"
            : "Lời gọi AI đã kết thúc",
        description: `${c.provider} / ${c.model}; HTTP ${c.http_status || "chưa ghi nhận"}; kết quả ${c.outcome || "chưa xác định"}.`,
        facts: [
          ...context(c.job_id),
          [
            "Token vào / ra",
            `${c.input_tokens ?? "—"} / ${c.output_tokens ?? "—"}`,
          ],
        ],
        target: "generation",
        job_id: c.job_id,
      });
  }
  for (const log of logs.rows) {
    const text = eventText[log.event];
    if (
      !text ||
      log.event === "DISPATCH_PUBLISH_CONFIRMED" ||
      (log.event === "SUMMARY_COMMITTED" &&
        events.rows.some((e) => e.job_id === log.job_id))
    )
      continue;
    push({
      id: `log:${log.id}`,
      at: stamp(log.created_at),
      actor: log.worker_id,
      title: text[0],
      description: text[1],
      facts: [
        ...context(log.job_id),
        ...(log.error_code
          ? [["Lỗi", log.error_code] as [string, string]]
          : []),
      ],
      target: "progress",
      job_id: log.job_id,
    });
  }
  for (const m of state.markers) {
    const pending = m.detail.transaction;
    const descriptions: Record<string, string> = {
      after_job_update_before_outbox:
        "Worker đang lưu dở bản tóm tắt. Chưa tạo sự kiện gửi kết quả.",
      after_sender_commit_before_response:
        "Kết quả đã lưu xong. Hệ thống chủ động giữ worker trước khi xác nhận với RabbitMQ để bạn thử Kill.",
      after_http_2xx_before_delivery_commit: `Receiver đã trả HTTP ${m.detail.http_status || "thành công"}; sender chưa commit kết quả lượt giao này.`,
      after_projection_write_before_commit:
        "Worker thư viện đang cập nhật dở, chưa đánh dấu inbox đã xử lý.",
    };
    push({
      id: `marker:${m.id || m.name + ":" + m.reached_at}`,
      tone: "warning",
      at: stamp(m.reached_at),
      actor: m.detail.worker_id || "Điểm giữ demo",
      title: "Hệ thống chủ động giữ worker tại điểm thử Kill",
      description:
        descriptions[m.name] || "Đã ghi nhận điểm giữ của lượt chạy.",
      facts: [...context(m.detail.job_id), ["Marker", m.name]],
      data: pending
        ? {
            transaction_at_marker: pending,
            source: "Các thao tác worker đang làm, chưa chắc đã được lưu xong",
          }
        : undefined,
      target: "progress",
      job_id: m.detail.job_id,
      event_id: m.detail.event_id,
    });
  }
  for (const e of events.rows) {
    const j = jobs.rows.find((j) => j.id === e.job_id);
    push({
      id: `event:${e.event_id}`,
      tone: "success",
      at: stamp(e.created_at),
      actor: "Worker → Result outbox",
      title: "Đã tạo sự kiện kết quả",
      description:
        "Sự kiện đã có trong DB, sẵn sàng gửi sang thư viện. Thời gian hiển thị là lúc tạo bản ghi.",
      facts: [
        ...context(e.job_id),
        ["Event", e.event_id],
        ["Hash body", e.body_hash],
      ],
      data: {
        summary_preview: j?.summary_preview,
        summary_characters: j?.summary_length,
        note: "Đây là phần xem trước nội dung đã lưu. Payload đầy đủ nằm trong tab Result outbox.",
      },
      target: "outbox",
      job_id: e.job_id,
      event_id: e.event_id,
    });
  }
  for (const a of state.attempts) {
    const e = events.rows.find((e) => e.event_id === a.event_id);
    const stored = e ? JSON.parse(e.raw_body.toString("utf8")) : null;
    const preview = stored
      ? {
          ...stored,
          data: {
            ...stored.data,
            summary: undefined,
            summary_preview: stored.data.summary.slice(0, 320),
            summary_characters: stored.data.summary.length,
          },
        }
      : null;
    push({
      id: `http:${a.attempt_id}`,
      tone:
        a.outcome === "ACKNOWLEDGED"
          ? "success"
          : a.outcome === "REJECTED"
            ? "danger"
            : "warning",
      at: stamp(a.started_at),
      actor: "Relay → API thư viện",
      title: `Gửi webhook · vòng ${a.round}, lần ${a.attempt_no}`,
      description: `${a.http_status ? "HTTP " + a.http_status + ". " : a.error_code ? "Lỗi " + a.error_code + ". " : ""}${outcomeText[a.outcome] || "Chưa có kết quả lượt gửi."}`,
      facts: [
        ["Event", a.event_id],
        ["Attempt", a.attempt_id],
        ["Kết thúc", a.finished_at ? stamp(a.finished_at) : "Chưa ghi nhận"],
      ],
      data: {
        method: "POST",
        endpoint: "library-api /webhooks/summaries",
        event_id: a.event_id,
        request_timestamp: a.request_timestamp,
        body_hash: e?.body_hash,
        outcome: a.outcome,
        payload_preview: preview,
        note: "Payload đọc từ body đã lưu; phần summary được rút gọn. Mở tab Result outbox để xem đầy đủ.",
      },
      target: "webhook",
      job_id: e?.job_id,
      event_id: a.event_id,
    });
  }
  for (const i of inboxTimes) {
    const e = events.rows.find((e) => e.event_id === i.event_id);
    if (i.received_at)
      push({
        id: `inbox:${i.event_id}`,
        at: stamp(i.received_at),
        actor: "API thư viện → Inbox",
        title: "Thư viện đã nhận và lưu vào inbox",
        description: `Receiver giữ inbox của event này; hiện đã nhận thêm ${i.duplicate_count} bản sao.`,
        facts: [
          ["Event", i.event_id],
          ["Hash body", i.body_hash],
        ],
        target: "inbox",
        job_id: e?.job_id,
        event_id: i.event_id,
      });
    if (i.response_closed_at)
      push({
        id: `closed:${i.event_id}`,
        at: stamp(i.response_closed_at),
        actor: "API thư viện",
        title: "Thử ngắt phản hồi sau khi nhận kết quả",
        description:
          "Thư viện đã nhận kết quả, nhưng case cố tình ngắt phản hồi để relay thử gửi lại.",
        facts: [["Event", i.event_id]],
        target: "webhook",
        event_id: i.event_id,
        job_id: e?.job_id,
      });
    if (i.processed_at)
      push({
        id: `applied:${i.event_id}`,
        at: stamp(i.processed_at),
        actor: "Worker thư viện",
        title: i.applied
          ? "Thư viện đã cập nhật bản này này"
          : "Đã xử lý event và giữ bản đang có",
        description: i.applied
          ? "Thư viện đã xử lý và cập nhật bản này."
          : "Đã xử lý xong. Bản này không mới hơn bản trong thư viện nên không ghi đè.",
        facts: [["Event", i.event_id]],
        target: "inbox",
        job_id: e?.job_id,
        event_id: i.event_id,
      });
  }
  const o = run.detail.guide_observations || {};
  const checkpoints = [
    o.at_marker && checkpoint("marker", "Tại điểm giữ", o.at_marker),
    o.crash && checkpoint("crash", "Sau khi kill", o.crash),
    o.recovery && checkpoint("recovery", "Sau phục hồi", o.recovery),
  ].filter(Boolean) as StateCheckpoint[];
  for (const key of [
    "kill",
    "crash",
    "restarted",
    "receiver_waiting",
    "newer",
    "older",
    "fault_cleared",
    "replayed",
    "replay_done",
    "relay_resumed",
    "library_started",
    "recovery",
    "probe_tampered",
    "probe_signature",
    "probe_old",
    "probe_future",
    "probe_duplicates",
    "probe_conflict",
  ]) {
    if (!o[key]) continue;
    push({
      id: `observation:${key}`,
      at: o[key].observed_at || o[key].at,
      actor:
        key === "kill" || key === "restarted"
          ? "Điều khiển demo"
          : "Kiểm tra DB / HTTP",
      title:
        (
          {
            kill: "Đã kill process",
            crash: "Dữ liệu sau khi tắt worker",
            restarted: "Đã bật lại process",
            recovery: "Dữ liệu sau khi bật lại worker",
          } as Record<string, string>
        )[key] || "Đã kiểm tra xong một bước",
      description: o[key].text,
      facts: [["Mốc", key]],
      target: key.startsWith("probe_") ? "inbox" : "progress",
      job_id: ids[0],
      event_id: state.jobs[0]?.event_id || undefined,
    });
  }
  timeline.sort(
    (a, b) =>
      new Date(a.at).getTime() - new Date(b.at).getTime() ||
      a.id.localeCompare(b.id),
  );
  let headline = guide.steps[guide.current]?.title || guide.title;
  const stageText: Record<string, string> = {
    QUEUED: "đang chờ xử lý",
    FETCHING_TRANSCRIPT: "đang lấy phụ đề",
    SUMMARIZING: "đang tóm tắt",
  };
  let lines = state.jobs.map((j) =>
    j.status === "DONE"
      ? `Bản v${j.version} đã tóm tắt; giao kết quả: ${statusText[j.delivery_status] || "chưa ghi nhận"}.`
      : `Bản v${j.version} ${stageText[j.stage] || statusText[j.status] || "chưa ghi nhận giai đoạn"}.`,
  );
  if (state.receiver_ok) {
    lines.push(
      state.inboxes.length
        ? `Phía thư viện: ${state.inboxes.map((i) => `${statusText[i.status] || i.status}, nhận thêm ${i.duplicate_count} bản sao`).join("; ")}.`
        : "Chưa ghi nhận inbox cho sự kiện kết quả của lượt chạy.",
    );
    if (state.library)
      lines.push(
        `Thư viện hiện giữ v${state.library.version}; đã áp dụng ${state.library.applied_count} lần.`,
      );
  }
  const observed = guide.steps[guide.current]?.observed;
  if (guide.steps[guide.current]?.observed_at && observed)
    lines.unshift(observed);
  const relevant =
    o.recovery ||
    (o.crash && !o.restarted ? o.crash : !o.crash ? o.at_marker : null);
  if (relevant) {
    const cp = checkpoint("current", "", relevant);
    const receiverFocus = run.case_id === "F7";
    lines = receiverFocus ? cp.lines.slice(2) : cp.lines.slice(0, 2);
    if (relevant === o.at_marker && cp.transaction) {
      headline = !state.markers.some((m) => m.active)
        ? "Đã ghi nhận trạng thái tại điểm giữ"
        : relevant.transaction.state === "uncommitted"
          ? "Process đang chờ trước khi commit"
          : "Kết quả đã lưu · process đang ở điểm giữ";
      lines.push(
        relevant.transaction.state === "uncommitted"
          ? "Worker đã chạy các thao tác trong transaction, nhưng thay đổi chưa commit. Mở phần so sánh để xem từng thao tác và trạng thái DB bên ngoài."
          : "Transaction đã commit trước điểm giữ này.",
      );
    }
    if (relevant === o.crash) {
      headline = "Process đã dừng · trạng thái sau crash đã được ghi nhận";
      if (run.case_id === "F1" || run.case_id === "F7")
        lines.push(
          "Đối chiếu dữ liệu sau crash cho thấy các thay đổi chưa commit không xuất hiện. Đây là kết luận từ trạng thái DB, không phải log ROLLBACK trực tiếp từ PostgreSQL.",
        );
    }
  }
  if (guide.status === "complete")
    headline = "Lượt chạy đã hoàn tất · có thể mở lại các mốc quan sát";
  if (guide.status === "cancelled")
    headline = "Lượt chạy đã kết thúc khi khôi phục dịch vụ";
  if (!state.receiver_ok && guide.status !== "complete")
    lines.push("Chưa đọc được đầy đủ dữ liệu receiver ở lần cập nhật này.");
  return { headline, lines, timeline, checkpoints, recorded_at: state.at };
}
