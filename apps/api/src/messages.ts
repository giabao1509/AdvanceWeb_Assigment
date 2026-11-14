import type { FastifyInstance } from "fastify";
import { pool } from "../../../packages/database/src/db.js";
import { config } from "../../../packages/shared/src/config.js";
import { LabError } from "../../../packages/shared/src/errors.js";
import { inspectMessages } from "../../../packages/messaging/src/inspect.js";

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
      `(strpos(message_id,${p})>0 OR strpos(job_id,${p})>0 OR strpos(coalesce(test_run_id,''),${p})>0 OR strpos(video_id,${p})>0)`,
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
      j.status,j.stage,j.created_at,j.published_at,j.last_error->>'code' AS error_code,j.replay_generation,
      a.attempt_count,a.delivered_at,a.redelivered,e.confirmed_at,e.dlq_at,e.ack_at,e.summary_committed_at,r.replayed_at,
      greatest(j.updated_at,coalesce(e.last_event_at,j.created_at),coalesce(a.delivered_at,j.created_at),coalesce(r.replayed_at,j.created_at)) AS activity_at
    FROM jobs j
    LEFT JOIN LATERAL (SELECT count(*)::int AS attempt_count,max(started_at) AS delivered_at,bool_or(redelivered) AS redelivered FROM processing_attempts WHERE job_id=j.id) a ON true
    LEFT JOIN LATERAL (SELECT max(created_at) AS last_event_at,
      max(created_at) FILTER(WHERE event='PUBLISH_CONFIRMED') AS confirmed_at,
      max(created_at) FILTER(WHERE event='DLQ_CONFIRMED') AS dlq_at,
      max(created_at) FILTER(WHERE event='SUMMARY_COMMITTED') AS summary_committed_at,
      max(created_at) FILTER(WHERE event='ACK_SENT') AS ack_at FROM process_events WHERE job_id=j.id) e ON true
    LEFT JOIN LATERAL (SELECT max(triggered_at) AS replayed_at FROM replay_events WHERE job_id=j.id) r ON true
    WHERE ${query.include_sync === "1" ? "true" : "j.message_id IS NOT NULL"} ${query.include_archived === "1" ? "" : "AND j.archived_at IS NULL"}
  ) SELECT *,count(*) OVER()::int AS total FROM activity ${filters.length ? "WHERE " + filters.join(" AND ") : ""}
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
