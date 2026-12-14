import type { FastifyInstance } from "fastify";
import { pool } from "../../../packages/database/src/db.js";
import { activeMarkerSql } from "../../../packages/events/src/runtime.js";
import { block09Cases } from "../../../packages/shared/src/block09.js";
import { config } from "../../../packages/shared/src/config.js";
import { LabError } from "../../../packages/shared/src/errors.js";
import type {
  GuideStep,
  GuideView,
} from "../../../packages/shared/src/demo-guide.js";
import { control, inspect } from "./docker.js";
import { buildRunObservation, presentGuide } from "./demo-observation.js";
import { describeRecorded, GUIDE_COPY_REVISION } from "./demo-copy.js";
import { buildComparison } from "./demo-comparison.js";

type Observation = {
  at: string;
  ok: boolean;
  text: string;
  [key: string]: any;
};
type Run = {
  id: string;
  case_id: string;
  status: string;
  detail: Record<string, any>;
};
type Job = {
  id: string;
  version: number;
  status: string;
  stage: string;
  last_error: { message?: string; code?: string } | null;
  event_id: string | null;
  body_hash: string | null;
  delivery_status: string | null;
  replay_round: number | null;
  has_summary: boolean;
  result_prepared: boolean;
  dispatch_status: string | null;
  recovered_duplicate: boolean;
};
type Snapshot = {
  at: string;
  jobs: Job[];
  attempts: any[];
  markers: any[];
  receiver_ok: boolean;
  inboxes: any[];
  library: any;
  service: Awaited<ReturnType<typeof inspect>> | null;
};
const crashService: Record<string, string> = {
  F1: "worker-1",
  F2: "worker-1",
  F3: "webhook-relay",
  F7: "library-worker",
};
const names: Record<string, string> = {
  "worker-1": "Worker tóm tắt 1",
  "webhook-relay": "Relay gửi webhook",
  "library-worker": "Worker thư viện",
};

async function receiver(path: string, method = "GET", body?: unknown) {
  const r = await fetch("http://library-api:3012" + path, {
    method,
    headers: {
      "content-type": "application/json",
      "x-lab-token": config.testToken,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(2500),
  });
  const data = await r.json();
  if (r.status !== 404 && !r.ok) throw new Error("Receiver unavailable");
  return r.status === 404 ? null : data;
}
async function sender(path: string, body: unknown) {
  const r = await fetch("http://api:3000" + path, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-lab-token": config.testToken,
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(8000),
  });
  const data = await r.json();
  if (!r.ok)
    throw new LabError(
      data.code || "GUIDE_ACTION_FAILED",
      data.message || "Chưa thực hiện được thao tác.",
      false,
      r.status,
    );
  return data;
}
async function loadRun(id: string): Promise<Run> {
  const run = (
    await pool.query(
      "SELECT id,case_id,status,detail FROM block09_runs WHERE id=$1 AND source='youtube_llm'",
      [id],
    )
  ).rows[0];
  if (!run)
    throw new LabError(
      "RUN_NOT_FOUND",
      "Không tìm thấy lượt demo.",
      false,
      404,
    );
  return run;
}
async function remember(
  run: Run,
  key: string,
  observation: Omit<Observation, "at">,
) {
  const value = { ...observation, at: new Date().toISOString() };
  const updated = await pool.query(
    `UPDATE block09_runs SET detail=jsonb_set(detail,'{guide_observations}',
      COALESCE(detail->'guide_observations','{}'::jsonb)||jsonb_build_object($2::text,$3::jsonb))
     WHERE id=$1 AND NOT (COALESCE(detail->'guide_observations','{}'::jsonb) ? $2)`,
    [run.id, key, JSON.stringify(value)],
  );
  if (updated.rowCount) (run.detail.guide_observations ||= {})[key] = value;
}
async function snapshot(run: Run, inspectProcess = true): Promise<Snapshot> {
  const ids = run.detail.job_ids || [];
  const service =
    crashService[run.case_id] ||
    (run.case_id === "F10" ? "library-worker" : null);
  // Read the process before the DB state so a stopped-process observation is
  // never based on a DB snapshot taken before the process was killed.
  const processState =
    service && inspectProcess ? await inspect(service).catch(() => null) : null;
  const [jobs, attempts, markers] = await Promise.all([
    pool.query(
      `SELECT j.id,j.version,j.status,j.stage,j.last_error,
      s.job_id IS NOT NULL AS has_summary,o.event_id,o.status AS delivery_status,o.body_hash,o.replay_round,
      d.status AS dispatch_status,EXISTS(SELECT 1 FROM summary_preparations p WHERE p.job_id=j.id) AS result_prepared,
      EXISTS(SELECT 1 FROM processing_attempts p WHERE p.job_id=j.id AND p.redelivered=true
        AND p.result='DUPLICATE' AND p.started_at>$2::timestamptz) AS recovered_duplicate
      FROM jobs j LEFT JOIN summaries s ON s.job_id=j.id LEFT JOIN outbox_events o ON o.job_id=j.id
      LEFT JOIN job_dispatch_outbox d ON d.job_id=j.id WHERE j.id=ANY($1::text[]) ORDER BY j.version`,
      [ids, run.detail.guide_observations?.crash?.at || "infinity"],
    ),
    pool.query(
      `SELECT a.attempt_id,a.event_id,a.round,a.attempt_no,a.outcome,a.http_status,a.error_code,a.started_at,a.finished_at,a.request_timestamp FROM webhook_delivery_attempts a
      JOIN outbox_events o ON o.event_id=a.event_id WHERE o.job_id=ANY($1::text[]) ORDER BY a.started_at`,
      [ids],
    ),
    pool.query(
      `SELECT id,name,detail,reached_at,COALESCE((${activeMarkerSql}),false) AS active
      FROM runtime_markers WHERE detail->>'job_id'=ANY($1::text[]) ORDER BY reached_at`,
      [ids],
    ),
  ]);
  const results = await Promise.allSettled([
    receiver("/videos/" + encodeURIComponent(run.detail.video_id) + "/summary"),
    receiver("/runtime"),
    ...jobs.rows
      .filter((j) => j.event_id)
      .map((j) => receiver("/inbox/" + encodeURIComponent(j.event_id))),
  ]);
  const available = results.every((r) => r.status === "fulfilled");
  const value = (i: number) =>
    results[i]?.status === "fulfilled" ? results[i].value : null;
  return {
    at: new Date().toISOString(),
    jobs: jobs.rows,
    attempts: attempts.rows,
    markers: [
      ...markers.rows,
      ...(value(1)?.markers || []).filter((m: any) =>
        ids.includes(m.detail.job_id),
      ),
    ],
    receiver_ok: available,
    inboxes: results.slice(2).flatMap((r) =>
      r.status === "fulfilled" && r.value
        ? [
            {
              event_id: r.value.event_id,
              status: r.value.status,
              applied: r.value.applied,
              duplicate_count: r.value.duplicate_count,
              body_hash: r.value.body_hash,
              response_closed_at: r.value.response_closed_at,
              received_at: r.value.received_at,
              processed_at: r.value.processed_at,
            },
          ]
        : [],
    ),
    library: value(0)
      ? { version: value(0).version, applied_count: value(0).applied_count }
      : null,
    service: processState,
  };
}
function baselineUnchanged(run: Run, s: Snapshot) {
  const before = run.detail.receiver_baseline;
  return (
    s.receiver_ok &&
    before &&
    (s.library?.version ?? null) === before.version &&
    (s.library?.applied_count ?? 0) === before.applied_count
  );
}
function libraryAppliedOnce(run: Run, s: Snapshot) {
  return (
    s.receiver_ok &&
    s.library?.version === s.jobs.at(-1)?.version &&
    s.library?.applied_count ===
      (run.detail.receiver_baseline?.applied_count ?? -1) + 1
  );
}
async function collect(run: Run, s: Snapshot) {
  const all = (test: (j: Job) => boolean) =>
    s.jobs.length === run.detail.job_ids?.length &&
    s.jobs.length > 0 &&
    s.jobs.every(test);
  const fact = async (
    key: string,
    condition: unknown,
    text: string,
    extra: Record<string, unknown> = {},
  ) => {
    if (condition)
      await remember(run, key, {
        ok: true,
        text,
        state: s.jobs,
        library: s.library,
        inboxes: s.inboxes,
        receiver_ok: s.receiver_ok,
        attempts: s.attempts,
        observed_at: s.at,
        ...extra,
      });
  };
  await fact(
    "dispatch",
    all((j) => j.dispatch_status === "SENT"),
    "RabbitMQ đã xác nhận nhận message của lượt chạy.",
  );
  await fact(
    "results",
    all((j) => j.status === "DONE" && j.has_summary && !!j.event_id),
    `${s.jobs.length} job đã DONE, có summary và result event đã commit.`,
    {
      events: s.jobs.map((j) => ({
        id: j.event_id,
        hash: j.body_hash,
        version: j.version,
      })),
    },
  );
  const spec = block09Cases.find((c) => c.id === run.case_id);
  const marker = s.markers.find(
    (m) =>
      m.name === spec?.marker &&
      (!["F1", "F2"].includes(run.case_id) ||
        m.detail.worker_id === "worker-1"),
  );
  await fact("marker", marker, `Đã ghi nhận điểm giữ ${spec?.marker}.`, {
    marker_at: marker?.reached_at,
  });
  await fact(
    "at_marker",
    marker?.active &&
      s.service?.running &&
      new Date(marker.reached_at).getTime() >=
        new Date(s.service.started_at).getTime(),
    "Đã đọc trạng thái DB từ kết nối ngoài transaction khi process còn ở điểm giữ.",
    {
      observed_at: s.at,
      state: s.jobs,
      library: s.library,
      inboxes: s.inboxes,
      receiver_ok: s.receiver_ok,
      transaction: marker?.detail.transaction,
      http_status: marker?.detail.http_status,
      attempts: s.attempts,
    },
  );
  const observations = run.detail.guide_observations || {};
  if (
    crashService[run.case_id] &&
    observations.marker &&
    !observations.crash &&
    s.service &&
    !s.service.running &&
    (s.service.exit_code === 137 || observations.kill) &&
    new Date(s.service.finished_at).getTime() >=
      new Date(observations.marker.marker_at).getTime()
  ) {
    let ok = false,
      text = "";
    if (run.case_id === "F1") {
      ok = all((j) => j.status !== "DONE" && !j.has_summary && !j.event_id);
      text = ok
        ? "Sau kill: job chưa DONE, không có summary hoặc result event mới. Dữ liệu sau crash cho thấy các thay đổi chưa commit không được giữ lại."
        : "Sau kill: trạng thái job/summary/event không khớp mong đợi rollback.";
    } else if (run.case_id === "F2") {
      ok = all((j) => j.status === "DONE" && j.has_summary && !!j.event_id);
      text = ok
        ? "Sau kill: DONE, summary và result event đã commit vẫn còn."
        : "Sau kill: chưa xác nhận được toàn bộ dữ liệu đã commit còn nguyên.";
    } else if (run.case_id === "F3") {
      if (!s.receiver_ok) return;
      ok =
        s.inboxes.length === 1 &&
        s.attempts.some((a) => a.outcome === "STARTED");
      text = ok
        ? "Relay đã dừng; lượt gửi còn STARTED trong khi receiver đã có inbox của event này."
        : "Chưa quan sát được đồng thời lượt STARTED và inbox sau kill relay.";
    } else {
      if (!s.receiver_ok) return;
      ok =
        s.inboxes.length === 1 &&
        s.inboxes[0].status === "RECEIVED" &&
        baselineUnchanged(run, s);
      text = ok
        ? "Sau kill: inbox còn RECEIVED; version và số lần áp dụng thư viện bằng trước lượt chạy."
        : "Dữ liệu inbox/thư viện sau kill không khớp mong đợi rollback.";
    }
    await remember(run, "crash", {
      ok,
      text,
      service: s.service.service,
      state: s.jobs,
      library: s.library,
      inboxes: s.inboxes,
      receiver_ok: s.receiver_ok,
      observed_at: s.at,
    });
  }
  await fact(
    "restarted",
    observations.crash &&
      s.service?.running &&
      new Date(s.service.started_at).getTime() >
        new Date(observations.crash.at).getTime(),
    `${names[crashService[run.case_id]]} đã được bật lại sau mốc quan sát crash.`,
  );
  const recovered =
    observations.crash &&
    s.service?.running &&
    new Date(s.service.started_at).getTime() >
      new Date(observations.crash.at).getTime() &&
    all((j) => j.status === "DONE" && j.has_summary && !!j.event_id) &&
    (run.case_id !== "F2" || all((j) => j.recovered_duplicate)) &&
    (run.case_id !== "F7" ||
      (s.receiver_ok &&
        s.inboxes[0]?.status === "PROCESSED" &&
        libraryAppliedOnce(run, s))) &&
    (run.case_id !== "F3" || s.jobs[0]?.delivery_status === "DELIVERED");
  await fact(
    "recovery",
    recovered,
    "Đã đọc trạng thái sau khi process phục hồi và hoàn tất công việc bị gián đoạn.",
    {
      observed_at: s.at,
      state: s.jobs,
      library: s.library,
      inboxes: s.inboxes,
      receiver_ok: s.receiver_ok,
    },
  );
  await fact(
    "received",
    s.receiver_ok &&
      all(
        (j) =>
          !!j.event_id &&
          s.inboxes.some(
            (i) => i.event_id === j.event_id && i.body_hash === j.body_hash,
          ),
      ),
    "Receiver có inbox khớp event ID và body hash của từng kết quả.",
  );
  await fact(
    "delivered",
    all((j) => j.delivery_status === "DELIVERED"),
    "Sender đã lưu xác nhận giao webhook thành công.",
  );
  await fact(
    "delivery_error",
    ["RETRYABLE", "REJECTED"].includes(s.attempts.at(-1)?.outcome),
    "Đã ghi nhận một lần gửi lỗi; trạng thái bên dưới được đọc tại thời điểm kiểm tra này.",
  );
  await fact(
    "applied",
    s.receiver_ok &&
      all((j) =>
        s.inboxes.some(
          (i) => i.event_id === j.event_id && i.status === "PROCESSED",
        ),
      ) &&
      libraryAppliedOnce(run, s),
    `Inbox đã PROCESSED; thư viện giữ v${s.library?.version}, applied_count=${s.library?.applied_count} (trước lượt chạy: ${run.detail.receiver_baseline?.applied_count}). Số lần áp dụng tăng đúng một.`,
  );
  await fact(
    "unknown",
    s.attempts.some((a) => a.outcome === "UNKNOWN"),
    "Lượt gửi dang dở đã thành UNKNOWN sau khi relay khởi động lại.",
  );
  await fact(
    "connection_retry",
    s.attempts.some((a) =>
      ["CONNECTION_ERROR", "TIMEOUT"].includes(a.error_code),
    ) &&
      s.attempts.some((a) => a.outcome === "ACKNOWLEDGED") &&
      s.inboxes.length === 1 &&
      !!s.inboxes[0].response_closed_at &&
      s.inboxes[0].duplicate_count >= 1,
    "Có lượt lỗi kết nối/timeout, lượt gửi lại thành công và một inbox với số bản sao tăng.",
  );
  await fact(
    "duplicate_recovered",
    run.case_id === "F2" &&
      all((j) => j.recovered_duplicate) &&
      observations.results?.events?.every((e: any) =>
        s.jobs.some((j) => j.event_id === e.id && j.body_hash === e.hash),
      ),
    "Worker đã nhận lại message sau crash và ghi nhận DUPLICATE; event ID/body hash vẫn là kết quả đã commit trước đó.",
  );
  await fact(
    "dead",
    s.jobs[0]?.delivery_status === "DEAD" &&
      s.attempts.filter((a) => a.round === 1 && a.http_status === 503)
        .length === 4,
    "Vòng đầu có 4 phản hồi HTTP 503; event đã DEAD.",
    { event_id: s.jobs[0]?.event_id, body_hash: s.jobs[0]?.body_hash },
  );
  await fact(
    "replay_done",
    observations.dead &&
      s.jobs[0]?.delivery_status === "DELIVERED" &&
      (s.jobs[0]?.replay_round || 0) > 1 &&
      s.jobs[0]?.event_id === observations.dead.event_id &&
      s.jobs[0]?.body_hash === observations.dead.body_hash,
    "Vòng replay đã DELIVERED, giữ nguyên event ID và body hash của vòng DEAD.",
  );
  if (run.case_id === "F9" && s.jobs.length === 2) {
    const newer = s.inboxes.find((i) => i.event_id === s.jobs[1].event_id);
    const older = s.inboxes.find((i) => i.event_id === s.jobs[0].event_id);
    await fact(
      "newer",
      newer?.status === "PROCESSED" &&
        newer.applied &&
        !older &&
        libraryAppliedOnce(run, s),
      `Bản v${s.jobs[1].version} đã áp dụng trước; bản cũ chưa có inbox. Số lần áp dụng tăng một.`,
    );
    await fact(
      "older",
      observations.newer &&
        older?.status === "PROCESSED" &&
        older.applied === false &&
        libraryAppliedOnce(run, s),
      `Bản v${s.jobs[0].version} đã xử lý nhưng không áp dụng; thư viện vẫn giữ v${s.jobs[1].version}, số lần áp dụng không tăng thêm.`,
    );
  }
  await fact(
    "receiver_waiting",
    run.case_id === "F10" &&
      s.service &&
      !s.service.running &&
      s.jobs[0]?.delivery_status === "DELIVERED" &&
      s.inboxes[0]?.status === "RECEIVED" &&
      baselineUnchanged(run, s),
    "Đã quan sát DELIVERED + RECEIVED khi Worker thư viện dừng; thư viện chưa thay đổi so với trước lượt chạy.",
  );
  await fact(
    "library_started",
    run.case_id === "F10" &&
      observations.receiver_waiting &&
      s.service?.running &&
      new Date(s.service.started_at).getTime() >
        new Date(observations.receiver_waiting.at).getTime(),
    "Worker thư viện đã được bật sau khi quan sát DELIVERED + RECEIVED.",
  );
}

function view(run: Run, s: Snapshot): GuideView {
  const spec = block09Cases.find((c) => c.id === run.case_id)!;
  const o: Record<string, Observation> = run.detail.guide_observations || {};
  const steps: GuideStep[] = [];
  const first = s.jobs[0];
  const add = (
    id: string,
    title: string,
    actor: GuideStep["actor"],
    expected: string,
    target = "overview",
    action?: [string, string],
    done = !!o[id]?.ok,
    waiting?: string,
  ) => {
    steps.push({
      id,
      title,
      actor,
      expected,
      observed: o[id]
        ? describeRecorded(id, o[id])
        : waiting || "Chưa đến bước này.",
      observed_at: o[id]?.at,
      done,
      target,
      job_id: first?.id,
      event_id: first?.event_id || undefined,
      action: action
        ? { id: action[0], label: action[1], enabled: false }
        : undefined,
    });
  };
  add(
    "dispatch",
    "Gửi yêu cầu qua RabbitMQ",
    "Hệ thống",
    "Yêu cầu được lưu vào dispatch outbox và RabbitMQ xác nhận nhận message.",
    "dispatch",
  );
  const markerActive = s.markers.some(
    (m) =>
      m.name === spec.marker &&
      m.active &&
      !!s.service?.running &&
      new Date(m.reached_at).getTime() >=
        new Date(s.service.started_at).getTime() &&
      (!["F1", "F2"].includes(run.case_id) ||
        m.detail.worker_id === "worker-1"),
  );
  if (crashService[run.case_id]) {
    const serviceName = names[crashService[run.case_id]];
    add(
      "marker",
      "Chờ worker đến điểm thử Kill",
      "Hệ thống",
      spec.guide.automatic,
      "progress",
      undefined,
      !!o.marker,
      first?.result_prepared
        ? "AI đã trả kết quả. Hệ thống sẽ giữ worker tại điểm thử Kill."
        : `Đang chờ transcript/LLM; giai đoạn hiện tại: ${first?.stage || "chuẩn bị"}.`,
    );
    add(
      "crash",
      `Kill ${serviceName}`,
      "Bạn thao tác",
      run.case_id === "F1"
        ? "Sau khi Kill, chưa có bản tóm tắt và sự kiện kết quả mới."
        : run.case_id === "F2"
          ? "Sau khi Kill, yêu cầu vẫn hoàn tất; bản tóm tắt và sự kiện kết quả vẫn còn."
          : run.case_id === "F3"
            ? "Thư viện đã nhận, nhưng bên gửi chưa lưu xác nhận thành công."
            : "Thư viện vẫn giữ bản cũ; kết quả trong inbox còn chờ xử lý.",
      run.case_id === "F7"
        ? "inbox"
        : run.case_id === "F3"
          ? "webhook"
          : "progress",
      ["kill", `Kill ${serviceName}`],
      !!o.crash?.ok,
      s.service && !s.service.running
        ? "Worker đã dừng. Đang kiểm tra dữ liệu còn lại" +
            (!s.receiver_ok ? ". Chưa đọc được đầy đủ dữ liệu receiver." : ".")
        : markerActive
          ? "Hệ thống chủ động giữ worker tại điểm thử Kill. Bấm Kill để thử tắt đột ngột."
          : "Chờ hệ thống giữ worker tại điểm thử Kill rồi bấm Kill.",
    );
    add(
      "restarted",
      `Bật lại ${serviceName}`,
      "Bạn thao tác",
      "Bật lại worker sau khi xem dữ liệu còn lại khi tắt.",
      "progress",
      ["restart", `Bật lại ${serviceName}`],
      !!o.restarted?.ok,
      o.crash
        ? describeRecorded("crash", o.crash) + " Bật lại worker để làm tiếp."
        : "Chưa ghi nhận được trạng thái sau kill.",
    );
  }
  add(
    "results",
    run.case_id === "F9"
      ? "Chờ đủ hai kết quả thật"
      : "Lưu bản tóm tắt và sự kiện kết quả",
    "Hệ thống",
    "Mỗi yêu cầu hoàn tất phải có bản tóm tắt và một sự kiện kết quả được lưu cùng nhau.",
    "outbox",
    undefined,
    !!o.results?.ok,
    `Giai đoạn hiện tại: ${s.jobs.map((j) => `v${j.version} ${j.stage}`).join(" / ") || "chuẩn bị"}.`,
  );
  if (run.case_id === "F2")
    add(
      "duplicate_recovered",
      "Kiểm tra yêu cầu được giao lại",
      "Quan sát",
      "Worker nhận lại yêu cầu đã xong và dùng kết quả cũ, không tạo thêm sự kiện.",
      "progress",
    );
  if (run.case_id === "F2")
    add(
      "relay_resumed",
      "Cho relay gửi kết quả",
      "Bạn thao tác",
      "Cho relay gửi tiếp sau khi đã kiểm tra kết quả và bật lại worker.",
      "outbox",
      ["resume", "Cho relay gửi tiếp"],
    );
  if (run.case_id === "F3")
    add(
      "unknown",
      "Kiểm tra lần gửi bị gián đoạn",
      "Quan sát",
      "Lần gửi cũ được đánh dấu UNKNOWN. Lần gửi lại vẫn dùng cùng mã sự kiện.",
      "webhook",
    );
  if (run.case_id === "F4")
    add(
      "connection_retry",
      "Mất phản hồi rồi tự gửi lại",
      "Hệ thống",
      "Thư viện đã nhận nhưng ngắt phản hồi. Relay tự gửi lại; inbox vẫn chỉ có một bản ghi.",
      "webhook",
      undefined,
      !!o.connection_retry?.ok,
      `${s.attempts.length} lượt gửi đã lưu. Hệ thống tự tạo lỗi một lần; bạn không cần kill hoặc bật service.`,
    );
  if (run.case_id === "F5") {
    for (const [variant, label] of [
      ["tampered", "Sửa nội dung gửi"],
      ["signature", "Sai chữ ký"],
      ["old", "Thời gian gửi quá cũ"],
      ["future", "Thời gian gửi ở tương lai"],
    ])
      add(
        "probe_" + variant,
        label!,
        "Bạn thao tác",
        "Yêu cầu sai trả HTTP 401; inbox không lưu sự kiện này.",
        "inbox",
        ["probe_" + variant, "Thử " + label!.toLowerCase()],
      );
    add(
      "relay_resumed",
      "Gửi webhook hợp lệ",
      "Bạn thao tác",
      "Sau các phép thử bị từ chối, cho relay gửi event gốc với chữ ký hợp lệ.",
      "webhook",
      ["resume", "Cho relay gửi tiếp"],
    );
  }
  if (run.case_id === "F6") {
    add(
      "received",
      "Chờ thư viện nhận kết quả đầu tiên",
      "Hệ thống",
      "Thư viện đã nhận kết quả hợp lệ trước khi bạn thử gửi trùng.",
      "inbox",
    );
    add(
      "probe_duplicates",
      "Gửi 5 bản sao đồng thời",
      "Bạn thao tác",
      "Cả 5 lần gửi đều trả HTTP 202. Inbox dùng một bản ghi, số bản sao tăng thêm 5.",
      "inbox",
      ["probe_duplicates", "Gửi 5 bản sao"],
    );
    add(
      "probe_conflict",
      "Gửi nội dung khác cùng ID",
      "Bạn thao tác",
      "Giữ nguyên mã sự kiện nhưng sửa nội dung phải nhận HTTP 409; inbox giữ dữ liệu cũ.",
      "inbox",
      ["probe_conflict", "Gửi nội dung khác cùng ID"],
    );
  }
  if (run.case_id === "F8") {
    add(
      "dead",
      "Chờ hết lượt gửi tự động",
      "Hệ thống",
      "Sau 4 lần lỗi HTTP 503, hệ thống dừng gửi tự động và hiện DEAD.",
      "webhook",
      undefined,
      !!o.dead?.ok,
      `Đã ghi nhận ${s.attempts.filter((a) => a.round === 1 && a.http_status === 503).length}/4 phản hồi 503. Lỗi này được cài sẵn cho case.`,
    );
    add(
      "fault_cleared",
      "Gỡ lỗi HTTP",
      "Bạn thao tác",
      "Tắt lỗi 503 để thư viện nhận kết quả bình thường.",
      "webhook",
      ["clear", "Gỡ lỗi HTTP"],
    );
    add(
      "replayed",
      "Gửi lại kết quả đã lưu",
      "Bạn thao tác",
      "Gửi lại kết quả đã lưu, giữ nguyên mã sự kiện và nội dung; không gọi AI lại.",
      "outbox",
      ["replay", "Gửi lại kết quả"],
    );
    add(
      "replay_done",
      "Kiểm tra lần gửi lại",
      "Quan sát",
      "Gửi lại thành công, giữ nguyên mã sự kiện và nội dung đã gửi trước đó.",
      "webhook",
    );
  }
  if (run.case_id === "F9") {
    add(
      "newer",
      "Gửi bản mới trước và chờ áp dụng",
      "Bạn thao tác",
      "Thư viện cập nhật bản mới trước; bản cũ vẫn chưa được gửi.",
      "inbox",
      ["newest", "Gửi bản mới trước"],
    );
    steps.at(-1)!.job_id = s.jobs[1]?.id;
    steps.at(-1)!.event_id = s.jobs[1]?.event_id || undefined;
    add(
      "older",
      "Cho bản cũ đi tiếp",
      "Bạn thao tác",
      "Thư viện xử lý bản cũ nhưng không ghi đè bản mới và không tăng thêm số lần cập nhật.",
      "inbox",
      ["older", "Cho bản cũ đi tiếp"],
    );
  }
  if (run.case_id === "F10") {
    add(
      "receiver_waiting",
      "Xem kết quả đã nhận nhưng chưa cập nhật",
      "Quan sát",
      "Hệ thống chủ động tắt worker thư viện cho case này, nên đã nhận kết quả nhưng chưa cập nhật bản mới.",
      "inbox",
      undefined,
      !!o.receiver_waiting?.ok,
      `Outbox: ${first?.delivery_status || "chưa có"}; Inbox: ${s.inboxes[0]?.status || (s.receiver_ok ? "chưa có" : "chưa đọc được receiver")}.`,
    );
    add(
      "library_started",
      "Bật Worker thư viện",
      "Bạn thao tác",
      "Worker xử lý kết quả trong inbox để cập nhật thư viện; không cần tạo yêu cầu mới.",
      "inbox",
      ["start_library", "Bật Worker thư viện"],
    );
  }
  add(
    "delivered",
    "Xác nhận giao webhook",
    "Hệ thống",
    "Bên gửi đã nhận phản hồi thành công từ thư viện.",
    "webhook",
  );
  add(
    "applied",
    "Xác nhận cập nhật thư viện",
    "Quan sát",
    "Thư viện giữ bản mới nhất và chỉ cập nhật thêm một lần.",
    "library",
    undefined,
    !!o.applied?.ok,
    !s.receiver_ok
      ? "Chưa truy cập được đầy đủ dữ liệu receiver để xác nhận."
      : `Thư viện hiện tại: ${s.library ? `v${s.library.version}, applied_count=${s.library.applied_count}` : "chưa có bản tóm tắt"}. Cần v${s.jobs.at(-1)?.version} và applied_count=${(run.detail.receiver_baseline?.applied_count ?? 0) + 1}.`,
  );
  const failure = s.jobs.find((j) =>
    ["FAILED", "DEAD_LETTERED"].includes(j.status),
  );
  const badEntry = Object.entries(o).find(([, v]) => v.ok === false);
  const bad = badEntry?.[1];
  const missing = steps.findIndex((step) => !step.done);
  const finalState = !!o.applied && !!o.delivered;
  let status: GuideView["status"] = missing < 0 ? "complete" : "running";
  let message =
    missing < 0
      ? "Các bước kiểm tra đều cho kết quả đúng dự kiến."
      : "Làm theo bước bên dưới.";
  if (run.status === "CANCELLED") {
    status = "cancelled";
    message = "Bạn đã kết thúc lượt này. Vẫn có thể xem lại dữ liệu đã lưu.";
  } else if (failure) {
    status = "blocked";
    message = `Chưa chạy được case: ${failure.last_error?.message || failure.last_error?.code || failure.status}. Xử lý lỗi này rồi chạy lại.`;
  } else if (bad) {
    status = "blocked";
    message = "Kết quả khác dự kiến: " + describeRecorded(badEntry![0], bad);
  } else if (
    finalState &&
    missing >= 0 &&
    !steps[missing]?.action &&
    [
      "marker",
      "crash",
      "restarted",
      "unknown",
      "connection_retry",
      "receiver_waiting",
    ].includes(steps[missing]!.id)
  ) {
    status = "incomplete";
    message =
      "Đã có kết quả, nhưng chưa kiểm tra được bước: " +
      steps[missing]!.title +
      ". Cần chạy lại để kiểm tra bước này.";
  }
  // If a crash checkpoint was skipped, do not offer killing an already-recovered process.
  if (
    status === "running" &&
    finalState &&
    missing >= 0 &&
    ["crash", "restarted"].includes(steps[missing]!.id)
  ) {
    status = "incomplete";
    message =
      "Worker đã chạy tiếp, nhưng chưa lưu được dữ liệu ngay sau khi tắt. Cần chạy lại để kiểm tra phần này.";
  }
  if (
    status === "running" &&
    run.case_id === "F5" &&
    s.inboxes.length > 0 &&
    ["probe_tampered", "probe_signature", "probe_old", "probe_future"].some(
      (k) => !o[k]?.ok,
    )
  ) {
    status = "incomplete";
    message =
      "Kết quả hợp lệ đã vào inbox trước khi thử hết các yêu cầu sai. Cần chạy lại case để kiểm tra từ đầu.";
  }
  if (status === "blocked" || status === "incomplete")
    message += " Bấm Kết thúc lượt & khôi phục dịch vụ trước khi chạy lại.";
  const current = missing < 0 ? steps.length - 1 : missing;
  for (let i = 0; i < steps.length; i++) {
    const action = steps[i]!.action;
    if (!action) continue;
    action.enabled = status === "running" && i === current;
    if (action.id === "kill")
      action.enabled &&= markerActive && !!s.service?.running;
    if (action.id === "restart")
      action.enabled &&= !!s.service && !s.service.running && !!o.crash?.ok;
    if (action.id.startsWith("probe_")) action.enabled &&= s.receiver_ok;
    if (action.id === "newest" && o.newest_sent) action.enabled = false;
    if (action.id === "older" && o.older_sent) action.enabled = false;
    if (action.id === "replay")
      action.enabled &&= first?.delivery_status === "DEAD";
    if (!action.enabled)
      action.reason =
        i > current
          ? "Làm xong bước trước rồi bấm nút này."
          : status !== "running"
            ? message
            : action.id === "kill"
              ? "Chờ hệ thống giữ worker tại điểm thử Kill rồi bấm Kill."
              : action.id === "restart"
                ? "Chờ worker tắt hẳn và kiểm tra xong dữ liệu còn lại."
                : ["newest", "older"].includes(action.id)
                  ? "Đã cho gửi. Chờ thư viện xử lý xong."
                  : "Chưa thể bấm nút này. Chờ hệ thống xử lý thêm.";
  }
  return {
    run_id: run.id,
    case_id: run.case_id,
    title: spec.title,
    status,
    message,
    current,
    steps,
    read_at: s.at,
    process_running: s.service?.running ?? null,
  };
}

export async function readGuide(id: string) {
  let run = await loadRun(id);
  if (run.detail.guide_result?.observation) {
    const saved = run.detail.guide_result as GuideView;
    if (saved.copy_revision !== GUIDE_COPY_REVISION) {
      saved.title =
        block09Cases.find((c) => c.id === run.case_id)?.title || saved.title;
      presentGuide(saved, run);
      await pool.query(
        "UPDATE block09_runs SET detail=jsonb_set(detail,'{guide_result}',$2::jsonb) WHERE id=$1",
        [id, JSON.stringify(saved)],
      );
    }
    return {
      ...saved,
      comparison: buildComparison(run, await snapshot(run, false)),
    };
  }
  const s = await snapshot(run);
  await collect(run, s);
  run = await loadRun(id);
  const guide = run.detail.guide_result || view(run, s);
  guide.observation = await buildRunObservation(run, s, guide);
  presentGuide(guide, run);
  await pool.query(
    "UPDATE block09_runs SET detail=detail||jsonb_build_object('history_state',$2::text,'history_hint',$3::text) WHERE id=$1 AND (detail->>'history_state' IS DISTINCT FROM $2 OR detail->>'history_hint' IS DISTINCT FROM $3)",
    [id, guide.status, guide.observation?.headline || guide.message],
  );
  if (guide.status === "complete") {
    await pool.query(
      "UPDATE block09_runs SET detail=detail||jsonb_build_object('guide_result',$2::jsonb),finished_at=COALESCE(finished_at,now()) WHERE id=$1 AND (NOT (detail ? 'guide_result') OR NOT (detail->'guide_result' ? 'observation'))",
      [id, JSON.stringify(guide)],
    );
  }
  return { ...guide, comparison: buildComparison(run, s) };
}

const acting = new Set<string>();
export function demoGuideRoutes(
  app: FastifyInstance,
  guard: (req: any, labOnly?: boolean) => void,
) {
  app.get<{ Params: { id: string } }>("/api/demo/runs/:id/guide", async (req) =>
    readGuide(req.params.id),
  );
  app.post<{ Params: { id: string }; Body: { action: string } }>(
    "/api/demo/runs/:id/guide/action",
    async (req, reply) => {
      guard(req, true);
      const id = req.params.id;
      if (acting.has(id))
        return reply.code(409).send({
          code: "GUIDE_BUSY",
          message: "Thao tác trước đang thực hiện; hãy chờ cập nhật.",
        });
      acting.add(id);
      try {
        const guide = await readGuide(id);
        const action = guide.steps[guide.current]?.action;
        if (!action?.enabled || action.id !== req.body?.action)
          return reply.code(409).send({
            code: "GUIDE_NOT_READY",
            message:
              action?.reason ||
              "Thao tác này chưa tới bước hoặc đã hoàn tất. Hãy đọc lại bước hiện tại.",
          });
        const run = await loadRun(id);
        const before = await snapshot(run);
        const note = (
          key: string,
          text: string,
          extra: Record<string, unknown> = {},
        ) => remember(run, key, { ok: true, text, ...extra });
        const event = before.jobs[0];
        if (action.id === "kill") {
          const stopped = await control(crashService[run.case_id]!, "kill");
          if (stopped.running || stopped.exit_code !== 137)
            throw new LabError(
              "CRASH_NOT_OBSERVED",
              "Chưa xác nhận được worker đã bị Kill đúng chỗ. Hãy xem trạng thái dịch vụ.",
              false,
              409,
            );
          await note(
            "kill",
            "Đã gửi SIGKILL cho process tại điểm giữ của lượt chạy.",
          );
          await collect(run, await snapshot(run));
        } else if (action.id === "restart") {
          await control(crashService[run.case_id]!, "start");
          await note(
            "restarted",
            `${names[crashService[run.case_id]!]} đã được bật lại sau khi ghi nhận trạng thái crash.`,
          );
        } else if (action.id === "start_library") {
          await control("library-worker", "start");
          await note(
            "library_started",
            "Đã bật Worker thư viện sau khi quan sát DELIVERED + RECEIVED.",
          );
        } else if (action.id === "resume") {
          await pool.query(
            "DELETE FROM runtime_controls WHERE name='relay_paused'",
          );
          await note("relay_resumed", "Đã gỡ giữ relay để gửi event gốc.");
        } else if (action.id === "clear") {
          await receiver("/internal/controls", "POST", {
            name: "http_fault",
            value: null,
          });
          await note("fault_cleared", "Đã gỡ cấu hình HTTP 503 tại receiver.");
        } else if (action.id === "replay") {
          await sender(
            "/api/events/" + encodeURIComponent(event!.event_id!) + "/replay",
            { reason: "Gửi lại từ hướng dẫn case " + run.case_id },
          );
          await note(
            "replayed",
            "Đã yêu cầu vòng replay cho event đã lưu; không tạo job mới.",
          );
        } else if (action.id === "newest") {
          await pool.query(
            "INSERT INTO runtime_controls(name,value) VALUES('skip_event',$1) ON CONFLICT(name) DO UPDATE SET value=$1",
            [{ event_id: event!.event_id }],
          );
          await pool.query(
            "DELETE FROM runtime_controls WHERE name='relay_paused'",
          );
          await note("newest_sent", "Đã cho relay gửi bản mới, giữ bản cũ.");
        } else if (action.id === "older") {
          await pool.query(
            "DELETE FROM runtime_controls WHERE name='skip_event'",
          );
          await note(
            "older_sent",
            "Đã cho relay gửi bản cũ sau khi bản mới đã áp dụng.",
          );
        } else if (action.id.startsWith("probe_")) {
          const variant = action.id.slice(6);
          const result = await sender("/api/demo/check-delivery", {
            event_id: event!.event_id,
            variant,
          });
          const after = await snapshot(run);
          const prev = before.inboxes[0],
            next = after.inboxes[0];
          const statuses = result.statuses as number[];
          const ok =
            before.receiver_ok &&
            after.receiver_ok &&
            (variant === "duplicates"
              ? statuses.length === 5 &&
                statuses.every((x) => x === 202) &&
                !!prev &&
                !!next &&
                next.body_hash === prev.body_hash &&
                next.duplicate_count === prev.duplicate_count + 5
              : variant === "conflict"
                ? statuses.length === 1 &&
                  statuses[0] === 409 &&
                  !!prev &&
                  !!next &&
                  next.body_hash === prev.body_hash &&
                  next.duplicate_count === prev.duplicate_count
                : statuses.length === 1 &&
                  statuses[0] === 401 &&
                  before.inboxes.length === 0 &&
                  after.inboxes.length === 0);
          await remember(run, action.id, {
            ok,
            text:
              `HTTP ${statuses.join(", ")}; inbox trước/sau: ${before.inboxes.length}/${after.inboxes.length}` +
              (next
                ? `; bản sao ${prev?.duplicate_count ?? 0} → ${next.duplicate_count}.`
                : ".") +
              (!ok
                ? " Chưa khớp đầy đủ mong đợi của phép thử."
                : " Khớp mong đợi."),
            statuses,
            state: after.jobs,
            library: after.library,
            inboxes: after.inboxes,
            receiver_ok: after.receiver_ok,
            attempts: after.attempts,
            observed_at: after.at,
            before: before.inboxes,
            after: after.inboxes,
          });
        }
        return await readGuide(id);
      } finally {
        acting.delete(id);
      }
    },
  );
}

let sampling = false;
export async function sampleDemoGuides() {
  if (sampling || !config.testEnabled) return;
  sampling = true;
  try {
    const runs = (
      await pool.query(
        "SELECT id FROM block09_runs WHERE source='youtube_llm' AND status='RUNNING' AND finished_at IS NULL AND detail->>'guide_enabled'='true' ORDER BY created_at DESC LIMIT 3",
      )
    ).rows;
    for (const run of runs) await readGuide(run.id).catch(() => {});
  } finally {
    sampling = false;
  }
}
