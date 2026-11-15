import type { FastifyInstance } from "fastify";
import { randomUUID } from "node:crypto";
import { pool, transaction } from "../../../packages/database/src/db.js";
import { createJob, event } from "../../../packages/database/src/jobs.js";
import { config } from "../../../packages/shared/src/config.js";
import { LabError, errorRecord } from "../../../packages/shared/src/errors.js";
import {
  youtubeUrl,
  mode,
  options,
} from "../../../packages/shared/src/validation.js";
import { userLlm } from "../../../packages/shared/src/providers.js";
import {
  workspaceCases,
  workspaceMarkers,
} from "../../../packages/shared/src/workspace.js";
import type { Job } from "../../../packages/shared/src/types.js";
import { actionAccess } from "./lab.js";
import {
  activityStatus,
  statusLabels,
  timeline,
  humanError,
} from "./presentation.js";
import { replay } from "../../../packages/messaging/src/replay.js";
import {
  publish,
  openBroker,
  publishOn,
} from "../../../packages/messaging/src/broker.js";
import { retryPolicy } from "../../../packages/shared/src/retry-policy.js";
type Row = Record<string, any>;
export async function workspaceMessages(filter = "active") {
  if (!["active", "failed", "recent"].includes(filter))
    throw new LabError(
      "INVALID_FILTER",
      "Chọn nhóm yêu cầu hợp lệ.",
      false,
      400,
    );
  const rows = (
    await pool.query(
      `SELECT j.id,j.message_id,j.test_run_id AS run_id,j.status,j.stage,j.published_at,j.updated_at,j.last_error,
       v.title AS video_title,w.youtube_url,j.terminal_reason,j.lease_until>now() AS is_processing,
       EXISTS(SELECT 1 FROM processing_attempts a WHERE a.job_id=j.id) AS has_attempt,
       EXISTS(SELECT 1 FROM process_events e WHERE e.job_id=j.id AND e.event='DLQ_CONFIRMED') AS dlq_recorded
     FROM jobs j JOIN videos v ON v.id=j.video_id JOIN workspace_runs w ON w.id=j.test_run_id
     WHERE j.archived_at IS NULL AND j.execution_mode<>'SYNC'
       AND ($1='recent' OR ($1='active' AND j.status='QUEUED') OR ($1='failed' AND j.status='DEAD_LETTERED'))
     ORDER BY j.updated_at DESC,j.id LIMIT 30`,
      [filter],
    )
  ).rows;
  return {
    source: "recorded_activity",
    invalid_messages:
      filter === "active"
        ? []
        : (
            await pool.query(
              "SELECT message_id,job_id,error_code,created_at AS updated_at,decision,detail->>'run_id' AS run_id FROM broker_events WHERE decision='DLQ' AND archived_at IS NULL ORDER BY id DESC LIMIT 30",
            )
          ).rows,
    items: rows.map((j) => ({
      ...j,
      label:
        j.status === "DONE"
          ? "Đã hoàn thành"
          : j.status === "DEAD_LETTERED"
            ? j.dlq_recorded
              ? "Đã chuyển vào hàng đợi lỗi"
              : "Đã dừng vì lỗi"
            : j.stage === "RETRY_WAIT"
              ? "Đang chờ thử lại"
              : j.is_processing
                ? "Bộ xử lý đang làm việc"
                : !j.published_at && !j.has_attempt
                  ? "Đã lưu, chưa xác nhận gửi"
                  : "Đang chờ bộ xử lý",
    })),
  };
}
export async function workspaceHistory(tab?: string) {
  return (
    await pool.query(
      `SELECT w.*,v.title AS video_title,a.jobs,a.done,a.failed,a.latest_at,a.unpublished FROM workspace_runs w LEFT JOIN LATERAL(SELECT count(*)::int AS jobs,count(*) FILTER(WHERE status='DONE')::int AS done,count(*) FILTER(WHERE status IN ('FAILED','DEAD_LETTERED'))::int AS failed,count(*) FILTER(WHERE published_at IS NULL AND execution_mode<>'SYNC')::int AS unpublished,max(updated_at) AS latest_at,max(video_id) AS video_id FROM jobs WHERE test_run_id=w.id) a ON true LEFT JOIN videos v ON v.id=a.video_id WHERE ($1::text IS NULL OR w.tab=$1) ORDER BY w.created_at DESC LIMIT 100`,
      [tab || null],
    )
  ).rows;
}
export async function workspaceDetail(id: string) {
  const run = (
    await pool.query("SELECT * FROM workspace_runs WHERE id=$1", [id])
  ).rows[0];
  if (!run)
    throw new LabError("RUN_NOT_FOUND", "Không tìm thấy lần chạy.", false, 404);
  const jobs = (
    await pool.query(
      `SELECT j.id,j.message_id,j.status,j.stage,j.version,j.execution_mode,j.video_id,j.created_at,j.updated_at,j.published_at,j.last_error,j.terminal_reason,j.retry_at,j.replay_generation,v.title AS video_title,v.canonical_url AS video_url,s.content AS summary,s.created_at AS summary_at,j.test_config->>'crash_marker' AS marker,j.test_config->>'pause_release' AS pause_release,(j.lease_until>now()) AS is_processing FROM jobs j JOIN videos v ON v.id=j.video_id LEFT JOIN summaries s ON s.job_id=j.id WHERE j.test_run_id=$1 ORDER BY j.version DESC,j.created_at DESC`,
      [id],
    )
  ).rows;
  const ids = jobs.map((j) => j.id);
  const [a, e, c, r, policy] = await Promise.all([
    pool.query(
      "SELECT id,job_id,attempt_no,replay_generation,result,error_code,worker_id,redelivered,started_at,finished_at FROM processing_attempts WHERE job_id=ANY($1::text[]) ORDER BY id",
      [ids],
    ),
    pool.query(
      "SELECT id,job_id,event,worker_id,detail,created_at FROM process_events WHERE job_id=ANY($1::text[]) ORDER BY id",
      [ids],
    ),
    pool.query(
      "SELECT id,job_id,outcome,http_status,request_started_at,request_finished_at FROM llm_invocations WHERE job_id=ANY($1::text[]) ORDER BY id",
      [ids],
    ),
    pool.query(
      "SELECT id,job_id,outcome,triggered_at,before_state,after_state FROM replay_events WHERE job_id=ANY($1::text[]) ORDER BY id",
      [ids],
    ),
    pool.query("SELECT policy,max_real_calls FROM lab_runs WHERE run_id=$1", [
      id,
    ]),
  ]);
  const faultsEnabled =
    policy.rows[0]?.policy.statuses?.some((s: number) => s !== 200) || false;
  for (const j of jobs) {
    j.max_attempts = j.execution_mode === "SYNC" ? 1 : retryPolicy.maxAttempts;
    j.attempts = a.rows.filter((x) => x.job_id === j.id).length;
    j.state = activityStatus({ ...j, attempt_count: j.attempts });
    j.status_label = statusLabels[j.state];
    j.calls = c.rows.filter((x) => x.job_id === j.id).length;
    j.held =
      e.rows.some((x) => x.job_id === j.id && x.event === "CRASH_MARKER") &&
      !j.pause_release &&
      !a.rows.some((x) => x.job_id === j.id && x.redelivered);
    const boundary = e.rows
      .filter((x) => x.job_id === j.id && x.event === "CRASH_MARKER")
      .at(-1);
    j.worker =
      boundary?.worker_id ||
      a.rows.filter((x) => x.job_id === j.id).at(-1)?.worker_id;
    j.marker_at = boundary?.created_at;
    j.youtube_retry_at = null;
    j.attempt_rows = a.rows
      .filter((x) => x.job_id === j.id)
      .map((x) => ({
        ...x,
        error_label: x.error_code ? humanError(x.error_code) : null,
        turn_no: a.rows.filter(
          (y) =>
            y.job_id === j.id &&
            y.replay_generation === x.replay_generation &&
            y.id <= x.id &&
            y.result !== "DUPLICATE",
        ).length,
        decision:
          e.rows.find(
            (y) =>
              y.job_id === j.id &&
              y.detail?.attempt_id == x.id &&
              ["RETRY_CONFIRMED", "DLQ_CONFIRMED"].includes(y.event),
          ) || null,
      }));
    j.call_rows = c.rows.filter((x) => x.job_id === j.id);
    j.replays = r.rows.filter((x) => x.job_id === j.id);
    j.notice =
      j.status === "DEAD_LETTERED"
        ? j.terminal_reason === "RETRIES_EXHAUSTED"
          ? `Đã hết ${j.attempt_rows.filter((x: any) => x.replay_generation === j.replay_generation && x.result !== "DUPLICATE").length} lượt xử lý. ${j.last_error?.message || ""} Message đã vào hàng đợi lỗi và không tự thử lại.`
          : `${j.last_error?.message || "Lỗi đầu vào không thể tự khắc phục."} Đã chuyển vào hàng đợi lỗi; không thử lại.`
        : j.status === "FAILED"
          ? `${j.last_error?.message || "Không hoàn tất được yêu cầu."} Xử lý đồng bộ đã dừng; không có message trong DLQ.`
          : j.stage === "RETRY_WAIT"
            ? `${j.last_error?.message || "Lỗi tạm thời."} Đã lên lịch lượt tiếp theo; tối đa ${retryPolicy.maxAttempts} lượt mỗi chu kỳ.`
            : null;
    j.can_retry =
      j.status === "DEAD_LETTERED" &&
      j.last_error?.type === "TransientError" &&
      ["QUEUE"].includes(j.execution_mode) &&
      !faultsEnabled &&
      !j.youtube_retry_at &&
      j.calls < Number(process.env.MAX_LLM_CALLS_PER_JOB || 12) &&
      c.rows.length < (policy.rows[0]?.max_real_calls || 0);
  }
  const latest = jobs[0]
    ? (
        await pool.query(
          "SELECT s.job_id,j.test_run_id FROM summaries s JOIN jobs j ON j.id=s.job_id WHERE s.video_id=$1 AND j.status='DONE' ORDER BY s.version DESC LIMIT 1",
          [jobs[0].video_id],
        )
      ).rows[0]
    : null;
  return {
    ...run,
    jobs,
    latest_job_id: latest?.job_id || jobs[0]?.id || null,
    latest_run_id: latest?.test_run_id || id,
    broker_events: (
      await pool.query(
        "SELECT id,message_id,job_id,decision,error_code,created_at FROM broker_events WHERE detail->>'run_id'=$1 ORDER BY id",
        [id],
      )
    ).rows,
    max_attempts: retryPolicy.maxAttempts,
    faults_enabled: faultsEnabled,
    calls: c.rows.length,
    story: jobs
      .flatMap((j) =>
        timeline(
          [j],
          a.rows.filter((x) => x.job_id === j.id),
          e.rows.filter((x) => x.job_id === j.id),
          c.rows.filter((x) => x.job_id === j.id),
          r.rows.filter((x) => x.job_id === j.id),
        ).map((x) => ({
          ...x,
          job_id: j.id,
          text: `Bản ${j.version} · ${x.text}`,
        })),
      )
      .sort(
        (a: Row, b: Row) => new Date(a.at).getTime() - new Date(b.at).getTime(),
      )
      .slice(-160),
  };
}
export async function workspaceRoutes(
  app: FastifyInstance,
  processing: {
    inline: (job: Job) => Promise<any>;
    enqueue: (job: Job) => Promise<any>;
  },
) {
  app.post("/api/workspace/runs", async (req, reply) => {
    const b = req.body as Row;
    const spec = workspaceCases.find((c) => c.id === (b.case_id || "CUSTOM"));
    if (!spec)
      throw new LabError("INVALID_CASE", "Chọn ca mẫu hợp lệ.", false, 400);
    const url = youtubeUrl(b.youtube_url);
    const tab =
      spec.id === "CUSTOM" ? (b.tab === "demo" ? "demo" : "normal") : "demo";
    const manual = (spec.id === "CUSTOM" && tab === "demo") || "marker" in spec;
    const execution = spec.id === "CUSTOM" ? mode(b.execution_mode) : spec.mode;
    const opts = options(b.options),
      credential = userLlm(b.llm);
    const cap = Number(b.max_real_calls ?? 40),
      count = manual ? Number(b.count ?? spec.count) : spec.count;
    if (
      !Number.isInteger(cap) ||
      cap < 1 ||
      cap > 100 ||
      !Number.isInteger(count) ||
      count < 1 ||
      count > 20 ||
      cap < count
    )
      throw new LabError(
        "INVALID_CALL_BUDGET",
        "Số yêu cầu phải từ 1–20 và giới hạn gọi AI phải đủ, tối đa 100.",
        false,
        400,
      );
    const marker = manual
      ? String(b.marker ?? ("marker" in spec ? spec.marker : ""))
      : "";
    if (!workspaceMarkers.includes(marker))
      throw new LabError(
        "INVALID_MARKER",
        "Điểm giữ không hợp lệ.",
        false,
        400,
      );
    const requestId = String(b.request_id || "");
    if (!/^[a-f0-9-]{36}$/.test(requestId))
      throw new LabError(
        "INVALID_REQUEST_ID",
        "Mã gửi yêu cầu không hợp lệ.",
        false,
        400,
      );
    const existing = (
      await pool.query("SELECT id FROM workspace_runs WHERE request_id=$1", [
        requestId,
      ])
    ).rows[0];
    if (existing)
      return reply.code(200).send({ run_id: existing.id, reused: true });
    let lease = (
      await pool.query(
        "SELECT l.execution_id FROM workspace_lease l JOIN lab_executions e ON e.id=l.execution_id WHERE e.status='RUNNING'",
      )
    ).rows[0];
    const active = (
      await pool.query(
        "SELECT id,kind FROM lab_executions WHERE status='RUNNING'",
      )
    ).rows[0];
    if (active && lease?.execution_id !== active.id)
      throw new LabError(
        "LAB_BUSY",
        "Một bộ kiểm chứng nội bộ đang dùng hạ tầng. Hãy chờ hoàn tất trước khi gửi yêu cầu.",
        false,
        409,
      );
    if (manual && !lease)
      throw new LabError(
        "DEMO_LEASE_REQUIRED",
        "Mở quyền điều khiển demo trước khi gửi yêu cầu.",
        false,
        409,
      );
    const id = `${spec.id === "CUSTOM" ? "RUN" : spec.id}-${randomUUID()}`;
    const policy = {
      statuses:
        spec.id === "F2"
          ? [429, 429, 200]
          : spec.id === "F4"
            ? [503, 503, 503, 503]
            : [200],
      ...(spec.id === "F7" ? { wait_for_newer_version: true } : {}),
      ...(spec.id === "DEADLOCK" ? { deadlock_once: true } : {}),
    };
    const videoId = spec.id === "CUSTOM" ? `yt:${url.id}` : `workspace:${id}`;
    await transaction(async (c) => {
      await c.query(
        "INSERT INTO lab_runs(run_id,policy,max_real_calls) VALUES($1,$2,$3)",
        [id, policy, cap],
      );
      await c.query(
        "INSERT INTO workspace_runs(id,request_id,tab,case_id,youtube_url,execution_mode) VALUES($1,$2,$3,$4,$5,$6)",
        [id, requestId, tab, spec.id, url.canonical, execution],
      );
      await c.query(
        "INSERT INTO videos(id,source,external_video_id,canonical_url) VALUES($1,$2,$3,$4) ON CONFLICT(id) DO NOTHING",
        [
          videoId,
          spec.id === "CUSTOM" ? "youtube" : "fixture",
          spec.id === "CUSTOM" ? url.id : videoId,
          url.canonical,
        ],
      );
    });
    const jobs: Job[] = [];
    try {
      if (spec.id === "V9")
        await pool.query(
          "UPDATE videos SET has_audio=false,title='V9 · Đầu vào kiểm thử không có âm thanh' WHERE id=$1",
          [videoId],
        );
      if (spec.id === "INVALID_MESSAGE") {
        const broker = await openBroker();
        try {
          await publishOn(
            broker.channel,
            "summaries",
            { message_id: randomUUID(), run_id: id },
            randomUUID(),
          );
        } finally {
          await broker.connection.close();
        }
        await pool.query(
          "UPDATE workspace_runs SET submission_state='ACCEPTED' WHERE id=$1",
          [id],
        );
        return reply.code(202).send({ run_id: id, job_ids: [] });
      }
      for (let i = 0; i < count; i++)
        jobs.push(
          await createJob(
            videoId,
            execution,
            "real",
            opts,
            id,
            { lab_run: true, ...(marker ? { crash_marker: marker } : {}) },
            credential,
          ),
        );
      if (execution === "SYNC") await processing.inline(jobs[0]);
      else for (const job of jobs) await processing.enqueue(job);
      await pool.query(
        "UPDATE workspace_runs SET submission_state='ACCEPTED' WHERE id=$1",
        [id],
      );
      return reply
        .code(execution === "SYNC" ? 200 : 202)
        .send({ run_id: id, job_ids: jobs.map((j) => j.id) });
    } catch (e) {
      const err =
        e instanceof LabError
          ? e
          : new LabError(
              "SUBMISSION_FAILED",
              "Yêu cầu chưa gửi xong. Công việc đã tạo vẫn được giữ trong lịch sử.",
              false,
              503,
            );
      await pool.query(
        "UPDATE workspace_runs SET submission_state='FAILED',error=$2 WHERE id=$1",
        [id, errorRecord(err)],
      );
      return reply.code(err.status).send({ ...errorRecord(err), run_id: id });
    }
  });
  app.post<{ Params: { id: string } }>(
    "/api/workspace/jobs/:id/redeliver",
    async (req) => {
      actionAccess(req);
      const job = (
        await pool.query<Job>(
          "SELECT j.* FROM jobs j JOIN workspace_runs w ON w.id=j.test_run_id WHERE j.id=$1 AND w.case_id='DUPLICATE' AND j.status='DONE' AND j.execution_mode='QUEUE'",
          [req.params.id],
        )
      ).rows[0];
      if (!job)
        throw new LabError(
          "REDELIVERY_NOT_ALLOWED",
          "Chọn công việc đã hoàn thành của mẫu message trùng.",
          false,
          409,
        );
      await publish(job);
      await event(job.id, "operator", "MANUAL_REDELIVERY", {
        message_id: job.message_id,
      });
      return {
        message:
          "Đã gửi lại cùng message của job đã xong; worker sẽ ghi DUPLICATE rồi xác nhận.",
      };
    },
  );
  app.post<{ Params: { id: string } }>(
    "/api/workspace/runs/:id/clear-fault",
    async (req) => {
      actionAccess(req);
      const r = await workspaceDetail(req.params.id);
      if (r.case_id !== "F4")
        throw new LabError(
          "INVALID_CASE",
          "Chỉ gỡ lỗi được chèn cho mẫu F4.",
          false,
          400,
        );
      await pool.query(
        "UPDATE lab_runs SET policy=jsonb_set(policy,'{statuses}','[200]') WHERE run_id=$1",
        [r.id],
      );
      return {
        message: "Đã gỡ lỗi 503 của mẫu. Bạn có thể tự gửi lại message lỗi.",
      };
    },
  );
  app.post<{ Params: { id: string } }>(
    "/api/workspace/jobs/:id/retry",
    async (req) => {
      actionAccess(req);
      const j = (
        await pool.query("SELECT test_run_id FROM jobs WHERE id=$1", [
          req.params.id,
        ])
      ).rows[0];
      const d = j ? await workspaceDetail(j.test_run_id) : null;
      const job = d?.jobs.find((x: Row) => x.id === req.params.id);
      if (!job?.can_retry)
        throw new LabError(
          "RETRY_NOT_ALLOWED",
          "Không thể thử lại yêu cầu này. Lỗi vĩnh viễn như thiếu transcript không được gửi lại.",
          false,
          409,
        );
      return replay(
        job.message_id,
        "Người dùng tự yêu cầu xử lý lại từ giao diện",
      );
    },
  );
}
