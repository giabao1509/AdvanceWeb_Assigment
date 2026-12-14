import Fastify from "fastify";
import { randomUUID } from "node:crypto";
import { config } from "../../../packages/shared/src/config.js";
import {
  options,
  youtubeUrl,
} from "../../../packages/shared/src/validation.js";
import { LabError, errorRecord } from "../../../packages/shared/src/errors.js";
import { pool, transaction } from "../../../packages/database/src/db.js";
import { migrate } from "../../../packages/database/src/migrate.js";
import { createJob } from "../../../packages/database/src/jobs.js";
import { provisionLibrary } from "../../../packages/library-database/src/provision.js";
import {
  serverLlm,
  userLlm,
  providerPresets,
  allowedHosts,
} from "../../../packages/shared/src/providers.js";
import { hashBody, sign } from "../../../packages/events/src/contract.js";
import { replayEvent } from "../../../packages/database/src/outbox.js";
import {
  activeMarkerSql,
  marker,
} from "../../../packages/events/src/runtime.js";
import { realDemoRoutes } from "./real-demo.js";
import { block09Cases } from "../../../packages/shared/src/block09.js";
await migrate();
await provisionLibrary();
await pool.query("DELETE FROM job_credentials WHERE expires_at<=now()");
setInterval(() => {
  void pool
    .query("DELETE FROM job_credentials WHERE expires_at<=now()")
    .catch(() => {});
}, 3600000).unref();
const app = Fastify({ logger: false, bodyLimit: 16384 });
app.setErrorHandler((e, _req, reply) =>
  reply
    .code(e instanceof LabError ? e.status : 500)
    .send(
      e instanceof LabError
        ? errorRecord(e)
        : { code: "INTERNAL_ERROR", message: "Chưa thực hiện được thao tác." },
    ),
);
app.addHook("onSend", async (_req, reply, payload) => {
  reply.header("Cache-Control", "no-store");
  return payload;
});
function lab(req: { headers: Record<string, unknown> }) {
  if (
    !config.testEnabled ||
    !config.testToken ||
    req.headers["x-lab-token"] !== config.testToken
  )
    throw new LabError("FORBIDDEN", "Chỉ dành cho demo cục bộ.", false, 403);
}
app.get("/health", async () => {
  await pool.query("SELECT 1");
  return {
    status: "ok",
    application_version: "Block-09",
    workers: (
      await pool.query(
        "SELECT worker_id,updated_at,broker_connected FROM worker_heartbeats",
      )
    ).rows,
    runtime: (await pool.query("SELECT * FROM runtime_health")).rows,
  };
});
app.get("/api/providers", async () => ({
  defaults: { ...serverLlm(), configured: !!process.env.OPENAI_API_KEY },
  presets: providerPresets,
  allowed_hosts: allowedHosts(),
  byok_enabled: !!process.env.CREDENTIAL_ENCRYPTION_KEY,
}));
async function submit(req: { body: unknown }, reply: any) {
  const b = req.body as any;
  if (!b || typeof b !== "object" || Array.isArray(b))
    throw new LabError(
      "INVALID_BODY",
      "Dữ liệu phải là JSON object.",
      false,
      400,
    );
  if (b.execution_mode != null && b.execution_mode !== "QUEUE")
    throw new LabError(
      "BROKER_REQUIRED",
      "Chỉ hỗ trợ xử lý qua RabbitMQ.",
      false,
      400,
    );
  const url = youtubeUrl(b.youtube_url),
    opts = options(b.options),
    credential = userLlm(b.llm);
  const requestId = b.request_id || randomUUID();
  const callLimit =
    b.max_llm_calls ?? Number(process.env.MAX_LLM_CALLS_PER_JOB || 12);
  if (
    !Number.isSafeInteger(callLimit) ||
    callLimit < 1 ||
    callLimit > Number(process.env.MAX_LLM_CALLS_PER_JOB || 12)
  )
    throw new LabError(
      "INVALID_CALL_LIMIT",
      "Giới hạn lời gọi AI không hợp lệ.",
      false,
      400,
    );
  if (
    typeof requestId !== "string" ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
      requestId,
    )
  )
    throw new LabError(
      "INVALID_REQUEST_ID",
      "Request ID không hợp lệ.",
      false,
      400,
    );
  const hash = hashBody(
    Buffer.from(
      JSON.stringify({
        url: url.canonical,
        options: opts,
        max_llm_calls: callLimit,
        llm: credential?.config || null,
        credential_hash: credential
          ? hashBody(Buffer.from(credential.apiKey))
          : null,
      }),
    ),
  );
  await pool.query(
    "INSERT INTO videos(id,source,external_video_id,canonical_url) VALUES($1,'youtube',$2,$3) ON CONFLICT(source,external_video_id) DO NOTHING",
    ["yt:" + url.id, url.id, url.canonical],
  );
  const job = await createJob(
    "yt:" + url.id,
    "QUEUE",
    "real",
    opts,
    undefined,
    { max_llm_calls: callLimit },
    credential,
    { id: requestId, hash },
  );
  await marker(pool, "after_job_commit_before_publish", { job_id: job.id });
  return reply.code(202).send({
    request_id: requestId,
    job_id: job.id,
    status: job.status,
    status_url: "/summaries/" + job.id,
  });
}
app.post("/youtube/summaries", submit);
app.post("/api/workspace/runs", submit);
app.get<{ Params: { id: string } }>("/api/requests/:id", async (req, reply) => {
  if (!/^[0-9a-f-]{36}$/i.test(req.params.id))
    return reply.code(400).send({ code: "INVALID_REQUEST_ID" });
  const row = (
    await pool.query(
      "SELECT request_id,job_id FROM summary_requests WHERE request_id=$1",
      [req.params.id],
    )
  ).rows[0];
  return row || reply.code(404).send({ code: "REQUEST_NOT_FOUND" });
});
app.get("/api/jobs", async () => ({
  items: (
    await pool.query(
      "SELECT j.id,j.video_id,j.version,j.status,j.stage,j.created_at,j.updated_at,j.last_error,v.title,v.canonical_url,s.content AS summary,s.provider,o.event_id,o.status AS delivery_status,j.test_config->>'event_fixture' AS fixture FROM jobs j JOIN videos v ON v.id=j.video_id LEFT JOIN summaries s ON s.job_id=j.id LEFT JOIN outbox_events o ON o.job_id=j.id WHERE j.archived_at IS NULL ORDER BY j.created_at DESC LIMIT 100",
    )
  ).rows,
}));
app.get("/api/dispatch-outbox", async () => ({
  items: (
    await pool.query(`SELECT d.job_id,d.message_id,d.status,d.created_at,d.sent_at,d.attempts,d.last_attempt_at,d.last_error,d.last_error_at,
 j.video_id,j.version,j.stage,j.status AS job_status,j.test_config->>'demo_dispatch_ready' AS demo_dispatch_ready,
 v.title,v.canonical_url,o.event_id FROM job_dispatch_outbox d JOIN jobs j ON j.id=d.job_id JOIN videos v ON v.id=j.video_id
 LEFT JOIN outbox_events o ON o.job_id=j.id WHERE j.archived_at IS NULL ORDER BY d.created_at DESC LIMIT 100`)
  ).rows,
}));
app.get<{ Params: { id: string } }>("/summaries/:id", async (req, reply) => {
  const row = (
    await pool.query(
      "SELECT j.id,j.message_id,j.video_id,j.version,j.status,j.stage,j.created_at,j.updated_at,j.published_at,j.last_error,split_part(j.lease_owner,':',1) AS worker_id,j.lease_until>now() AS worker_active,j.test_config->>'demo_dispatch_ready' AS demo_dispatch_ready,v.title,v.canonical_url,v.thumbnail_url,s.content AS summary,s.provider,j.test_config->>'event_fixture' AS fixture,o.event_id,o.status AS delivery_status,d.status AS dispatch_status,EXISTS(SELECT 1 FROM transcripts t WHERE t.job_id=j.id) AS transcript_ready,EXISTS(SELECT 1 FROM summary_preparations p WHERE p.job_id=j.id) AS result_prepared FROM jobs j JOIN videos v ON v.id=j.video_id LEFT JOIN summaries s ON s.job_id=j.id LEFT JOIN outbox_events o ON o.job_id=j.id LEFT JOIN job_dispatch_outbox d ON d.job_id=j.id WHERE j.id=$1",
      [req.params.id],
    )
  ).rows[0];
  if (!row) return reply.code(404).send({ code: "JOB_NOT_FOUND" });
  return {
    ...row,
    attempts: (
      await pool.query(
        "SELECT attempt_no,worker_id,redelivered,result,error_code,started_at,finished_at FROM processing_attempts WHERE job_id=$1 ORDER BY id",
        [row.id],
      )
    ).rows,
    dispatch:
      (
        await pool.query("SELECT * FROM job_dispatch_outbox WHERE job_id=$1", [
          row.id,
        ])
      ).rows[0] || null,
    process_events: (
      await pool.query(
        "SELECT id,event,worker_id,created_at,detail->>'error_code' AS error_code FROM process_events WHERE job_id=$1 ORDER BY id DESC LIMIT 100",
        [row.id],
      )
    ).rows.reverse(),
    call_rows: (
      await pool.query(
        "SELECT id,provider,model,http_status,outcome,input_tokens,output_tokens,request_started_at,request_finished_at FROM llm_invocations WHERE job_id=$1 ORDER BY id",
        [row.id],
      )
    ).rows,
    markers: (
      await pool.query(
        `SELECT name,reached_at,detail->>'worker_id' AS worker_id FROM runtime_markers WHERE ${activeMarkerSql} AND detail->>'job_id'=$1 ORDER BY reached_at DESC`,
        [row.id],
      )
    ).rows,
    llm_calls: Number(
      (
        await pool.query(
          "SELECT count(*) FROM llm_invocations WHERE job_id=$1",
          [row.id],
        )
      ).rows[0].count,
    ),
  };
});
app.get("/api/events", async () => ({
  items: (
    await pool.query(
      "SELECT o.event_id,o.job_id,o.status,o.created_at,o.delivered_at,o.next_attempt_at,o.replay_round,o.body_hash,j.video_id,j.version,v.title FROM outbox_events o JOIN jobs j ON j.id=o.job_id JOIN videos v ON v.id=j.video_id ORDER BY o.created_at DESC LIMIT 100",
    )
  ).rows,
}));
app.get<{ Params: { id: string } }>("/api/events/:id", async (req, reply) => {
  const e = (
    await pool.query("SELECT * FROM outbox_events WHERE event_id=$1", [
      req.params.id,
    ])
  ).rows[0];
  if (!e) return reply.code(404).send({ code: "EVENT_NOT_FOUND" });
  return {
    ...e,
    raw_body: e.raw_body.toString("utf8"),
    attempts: (
      await pool.query(
        "SELECT * FROM webhook_delivery_attempts WHERE event_id=$1 ORDER BY started_at,attempt_no",
        [e.event_id],
      )
    ).rows,
    replays: (
      await pool.query(
        "SELECT * FROM webhook_replays WHERE event_id=$1 ORDER BY id",
        [e.event_id],
      )
    ).rows,
  };
});
app.post<{ Params: { id: string } }>("/api/events/:id/replay", async (req) => {
  lab(req);
  return replayEvent(
    req.params.id,
    String((req.body as any)?.reason || "Gửi lại từ giao diện"),
  );
});
app.get("/api/runtime", async () => ({
  markers: (
    await pool.query(
      `SELECT *,COALESCE((${activeMarkerSql}),false) AS active FROM runtime_markers ORDER BY reached_at DESC LIMIT 30`,
    )
  ).rows,
  health: (await pool.query("SELECT * FROM runtime_health")).rows,
}));
app.get("/api/demo/catalog", async () => block09Cases);
app.get("/api/demo/runs", async () => ({
  items: (
    await pool.query(
      "SELECT * FROM block09_runs ORDER BY created_at DESC LIMIT 30",
    )
  ).rows,
}));
await realDemoRoutes(app, lab);
app.post("/api/demo/check-delivery", async (req) => {
  lab(req);
  const b = req.body as any,
    e = (
      await pool.query("SELECT * FROM outbox_events WHERE event_id=$1", [
        b.event_id,
      ])
    ).rows[0];
  if (!e)
    throw new LabError("EVENT_NOT_FOUND", "Chờ sự kiện được tạo.", false, 404);
  let raw: Buffer = e.raw_body,
    ts = String(Math.floor(Date.now() / 1000)),
    signature = sign(raw, ts, process.env.WEBHOOK_SECRET!);
  if (b.variant === "tampered") {
    raw = Buffer.from(
      raw.toString().replace("summary.completed", "summary.modified"),
    );
  }
  if (b.variant === "signature") signature = "0".repeat(64);
  if (b.variant === "old" || b.variant === "future") {
    ts = String(Number(ts) + (b.variant === "old" ? -601 : 601));
    signature = sign(raw, ts, process.env.WEBHOOK_SECRET!);
  }
  if (b.variant === "conflict") {
    const p = JSON.parse(raw.toString());
    p.data.summary += " changed";
    raw = Buffer.from(JSON.stringify(p));
    signature = sign(raw, ts, process.env.WEBHOOK_SECRET!);
  }
  const statuses = await Promise.all(
    Array.from({ length: b.variant === "duplicates" ? 5 : 1 }, async () => {
      const r = await fetch(process.env.WEBHOOK_ENDPOINT!, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-webhook-timestamp": ts,
          "x-webhook-signature": signature,
          "x-delivery-attempt": "manual-" + randomUUID(),
        },
        body: new Uint8Array(raw),
        redirect: "manual",
        signal: AbortSignal.timeout(2500),
      });
      await r.body?.cancel();
      return r.status;
    }),
  );
  return { variant: b.variant, statuses, event_id: e.event_id };
});
await app.listen({ port: config.port, host: "0.0.0.0" });
