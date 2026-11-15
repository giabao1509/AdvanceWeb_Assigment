import type { FastifyInstance } from "fastify";
import { pool } from "../../../packages/database/src/db.js";
import { config } from "../../../packages/shared/src/config.js";
import { LabError } from "../../../packages/shared/src/errors.js";
import { inspectMessages } from "../../../packages/messaging/src/inspect.js";
import { statusLabels } from "./presentation.js";
import { scenarios } from "../../../packages/shared/src/scenarios.js";

export async function messageActivity(query: Record<string, unknown>) {
  const state = String(query.state || "active");
  if (!["active", "queued", "dlq", "done", "all"].includes(state))
    throw new LabError(
      "INVALID_MESSAGE_FILTER",
      "Bộ lọc trạng thái không hợp lệ.",
      false,
      400,
    );
  const limit = Number(query.limit ?? 50),
    offset = Number(query.offset ?? 0);
  if (
    !Number.isInteger(limit) ||
    limit < 1 ||
    limit > 100 ||
    !Number.isInteger(offset) ||
    offset < 0 ||
    offset > 10000
  )
    throw new LabError(
      "INVALID_PAGINATION",
      "Giới hạn 1–100 messages mỗi trang.",
      false,
      400,
    );
  const values: unknown[] = [];
  const filters: string[] = [];
  const bind = (value: unknown) => {
    values.push(value);
    return `$${values.length}`;
  };
  if (query.view) {
    if (!Object.hasOwn(statusLabels, String(query.view)))
      throw new LabError(
        "INVALID_MESSAGE_FILTER",
        "Trạng thái xem không hợp lệ.",
        false,
        400,
      );
    filters.push(`view_state=${bind(query.view)}`);
  }
  if (query.run_id) {
    if (!/^[A-Za-z0-9_-]{1,100}$/.test(String(query.run_id)))
      throw new LabError(
        "INVALID_RUN_ID",
        "Lần chạy không hợp lệ.",
        false,
        400,
      );
    filters.push(`test_run_id=${bind(query.run_id)}`);
  }
  if (query.case_id) {
    if (!Object.hasOwn(scenarios, String(query.case_id)))
      throw new LabError(
        "INVALID_CASE",
        "Ca kiểm thử không hợp lệ.",
        false,
        400,
      );
    const p = bind(query.case_id);
    filters.push(`left(test_run_id,length(${p})+1)=${p}||'-'`);
  }
  if (state === "active") filters.push("status IN ('QUEUED','DEAD_LETTERED')");
  else if (state !== "all")
    filters.push(
      `status=${bind({ queued: "QUEUED", dlq: "DEAD_LETTERED", done: "DONE" }[state])}`,
    );
  if (query.mode) {
    if (!["V0", "V1", "V2", "V3"].includes(String(query.mode)))
      throw new LabError("INVALID_MODE", "Mode không hợp lệ.", false, 400);
    filters.push(`execution_mode=${bind(query.mode)}`);
  }
  const search = String(query.search || "").trim();
  if (search.length > 150)
    throw new LabError(
      "INVALID_MESSAGE_FILTER",
      "Từ khóa quá dài.",
      false,
      400,
    );
  if (search) {
    const p = bind(search);
    filters.push(
      `(strpos(lower(coalesce(message_id,'')),lower(${p}))>0 OR strpos(lower(job_id),lower(${p}))>0 OR strpos(lower(coalesce(test_run_id,'')),lower(${p}))>0 OR strpos(lower(video_id),lower(${p}))>0 OR strpos(lower(coalesce(video_title,'')),lower(${p}))>0)`,
    );
  }
  for (const field of ["since", "until"])
    if (query[field]) {
      const date = new Date(String(query[field]));
      if (!Number.isFinite(date.getTime()))
        throw new LabError(
          "INVALID_TIMESTAMP",
          "Timestamp không hợp lệ.",
          false,
          400,
        );
      filters.push(
        `activity_at ${field === "since" ? ">=" : "<="} ${bind(date.toISOString())}::timestamptz`,
      );
    }
  if (
    query.since &&
    query.until &&
    Date.parse(String(query.since)) > Date.parse(String(query.until))
  )
    throw new LabError(
      "INVALID_TIMESTAMP",
      "Thời gian bắt đầu phải trước thời gian kết thúc.",
      false,
      400,
    );
  const limitParam = bind(limit),
    offsetParam = bind(offset);
  const result = await pool.query(
    `WITH activity AS (
    SELECT j.id AS job_id,j.message_id,j.video_id,j.version AS summary_version,j.execution_mode,j.provider_mode,j.test_run_id,j.correlation_id,
      j.status,j.stage,j.created_at,j.published_at,j.archived_at,j.last_error->>'code' AS error_code,j.replay_generation,
      v.title AS video_title,v.canonical_url AS video_url,v.source AS video_source,
      (coalesce(a.has_open_attempt,false) AND j.lease_until>now() AND j.status='QUEUED') AS is_processing,
      CASE WHEN j.status='DONE' THEN 'done' WHEN j.status='DEAD_LETTERED' THEN 'attention' WHEN j.stage='RETRY_WAIT' THEN 'retrying' WHEN coalesce(a.has_open_attempt,false) AND j.lease_until>now() THEN 'processing' WHEN j.published_at IS NULL AND coalesce(a.attempt_count,0)=0 AND j.execution_mode<>'V0' THEN 'unconfirmed' ELSE 'waiting' END AS view_state,
      a.attempt_count,a.delivered_at,a.redelivered,e.confirmed_at,e.dlq_at,e.ack_at,e.summary_committed_at,r.replayed_at,
      greatest(j.updated_at,coalesce(e.last_event_at,j.created_at),coalesce(a.delivered_at,j.created_at),coalesce(r.replayed_at,j.created_at)) AS activity_at
    FROM jobs j
    JOIN videos v ON v.id=j.video_id
    LEFT JOIN LATERAL (SELECT count(*)::int AS attempt_count,max(started_at) AS delivered_at,bool_or(redelivered) AS redelivered,bool_or(finished_at IS NULL) AS has_open_attempt FROM processing_attempts WHERE job_id=j.id) a ON true
    LEFT JOIN LATERAL (SELECT max(created_at) AS last_event_at,
      max(created_at) FILTER(WHERE event='PUBLISH_CONFIRMED') AS confirmed_at,
      max(created_at) FILTER(WHERE event='DLQ_CONFIRMED') AS dlq_at,
      max(created_at) FILTER(WHERE event='SUMMARY_COMMITTED') AS summary_committed_at,
      max(created_at) FILTER(WHERE event='ACK_SENT') AS ack_at FROM process_events WHERE job_id=j.id) e ON true
    LEFT JOIN LATERAL (SELECT max(triggered_at) AS replayed_at FROM replay_events WHERE job_id=j.id) r ON true
    WHERE ${query.include_sync === "1" ? "true" : "j.message_id IS NOT NULL"} ${query.include_archived === "1" ? "" : "AND j.archived_at IS NULL"}
  ) SELECT *,count(*) OVER()::int AS total,
    count(*) FILTER(WHERE view_state='waiting') OVER()::int AS count_waiting,
    count(*) FILTER(WHERE view_state='processing') OVER()::int AS count_processing,
    count(*) FILTER(WHERE view_state='retrying') OVER()::int AS count_retrying,
    count(*) FILTER(WHERE view_state='attention') OVER()::int AS count_attention,
    count(*) FILTER(WHERE view_state='done') OVER()::int AS count_done,
    count(*) FILTER(WHERE view_state='unconfirmed') OVER()::int AS count_unconfirmed
    FROM activity ${filters.length ? "WHERE " + filters.join(" AND ") : ""}
    ORDER BY activity_at DESC,job_id DESC LIMIT ${limitParam} OFFSET ${offsetParam}`,
    values,
  );
  if (!result.rows.length && offset > 0)
    return messageActivity({ ...query, offset: 0 });
  return {
    source: "database_audit",
    broker_verified: false,
    captured_at: new Date().toISOString(),
    limit,
    offset,
    total: result.rows[0]?.total || 0,
    status_counts: Object.fromEntries(
      Object.keys(statusLabels).map((k) => [
        k,
        result.rows[0]?.[`count_${k}`] || 0,
      ]),
    ),
    messages: result.rows.map(({ total, ...row }) => row),
  };
}

export async function messageRoutes(app: FastifyInstance) {
  app.get("/api/evidence/messages", async (req, reply) => {
    reply.header("Cache-Control", "no-store");
    return messageActivity(req.query as Record<string, unknown>);
  });
  app.post("/api/evidence/queues/:queue/messages", async (req, reply) => {
    reply.header("Cache-Control", "no-store");
    if (
      !config.testEnabled ||
      !config.testToken ||
      req.headers["x-lab-token"] !== config.testToken
    )
      throw new LabError(
        "TEST_ONLY",
        "Nhập LAB_TEST_TOKEN để chụp snapshot broker.",
        false,
        403,
      );
    const count = Number((req.body as { limit?: number })?.limit ?? 20);
    return inspectMessages((req.params as { queue: string }).queue, count);
  });
}
