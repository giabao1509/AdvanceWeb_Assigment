import Fastify from "fastify";
import { readFile } from "node:fs/promises";
import { config } from "../../../packages/shared/src/config.js";
import { pool, transaction } from "../../../packages/database/src/db.js";
import { block09Cases } from "../../../packages/shared/src/block09.js";
import { control, inspect } from "./docker.js";
import { demoGuideRoutes, sampleDemoGuides } from "./demo-guide.js";
import { LabError } from "../../../packages/shared/src/errors.js";
import { historyRoutes } from "./demo-history.js";
const services = [
  "api",
  "worker-1",
  "worker-2",
  "job-dispatcher",
  "webhook-relay",
  "library-api",
  "library-worker",
] as const;
const app = Fastify({ logger: false, bodyLimit: 16384 });
app.setErrorHandler((error, _req, reply) =>
  error instanceof LabError
    ? reply
        .code(error.status)
        .send({ code: error.code, message: error.message })
    : reply.code(503).send({
        code: "SERVICE_UNAVAILABLE",
        message: "Dịch vụ tạm chưa truy cập được. Dữ liệu đã lưu vẫn được giữ.",
      }),
);
app.addHook("onSend", async (_req, reply, payload) => {
  reply
    .header("Cache-Control", "no-store")
    .header("X-Content-Type-Options", "nosniff")
    .header("Referrer-Policy", "no-referrer");
  reply.header(
    "Content-Security-Policy",
    "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' https://i.ytimg.com; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'",
  );
  return payload;
});
function action(req: { headers: Record<string, unknown> }, labOnly = false) {
  if ((labOnly && !config.testEnabled) || req.headers["x-lab-action"] !== "1")
    throw new Error("Forbidden");
  const origin = req.headers.origin,
    host = req.headers.host;
  if (typeof origin === "string" && new URL(origin).host !== host)
    throw new Error("Cross-origin action rejected");
  if (req.headers["sec-fetch-site"] === "cross-site")
    throw new Error("Cross-origin action rejected");
}
const root = new URL("../../api/public/", import.meta.url);
for (const [route, file, type] of [
  ["/", "index.html", "text/html"],
  ["/css/app.css", "css/app.css", "text/css"],
  ["/js/app.js", "js/app.js", "text/javascript"],
] as const)
  app.get(route, async (_req, reply) =>
    reply
      .type(type + "; charset=utf-8")
      .send(await readFile(new URL(file, root))),
  );
app.get("/operator-health", async () => {
  await pool.query("SELECT 1");
  return { status: "ok" };
});
app.get("/api/demo/catalog", async () => block09Cases);
historyRoutes(app);
app.get("/api/demo/workspace", async () => {
  const fields =
    "id,case_id,source,status,created_at,finished_at,detail->'job_ids' AS job_ids,detail->>'youtube_url' AS youtube_url,detail->'guide_result'->>'status' AS guide_status";
  const [recent, active, inflight] = await Promise.all([
    pool.query(
      `SELECT * FROM (SELECT ${fields},row_number() OVER(PARTITION BY case_id ORDER BY created_at DESC) AS recency FROM block09_runs WHERE source='youtube_llm') recent WHERE recency<=12 ORDER BY created_at DESC`,
    ),
    pool.query(
      `SELECT ${fields} FROM block09_runs WHERE source='youtube_llm' AND status IN ('PREPARING','RUNNING') AND finished_at IS NULL AND detail->>'guide_enabled'='true' ORDER BY created_at DESC LIMIT 1`,
    ),
    pool.query(
      "SELECT count(*)::int AS count FROM jobs WHERE status='QUEUED' AND test_config ? 'demo_run_id'",
    ),
  ]);
  return {
    items: recent.rows,
    active: active.rows[0] || null,
    inflight_jobs: inflight.rows[0].count,
  };
});
app.get("/api/services", async () => ({
  items: await Promise.all(
    services.map(async (service) => {
      try {
        return await inspect(service);
      } catch {
        return { service, running: false, unavailable: true };
      }
    }),
  ),
}));
app.post<{ Params: { service: string; op: "start" | "stop" | "kill" } }>(
  "/api/services/:service/:op",
  async (req) => {
    action(req, true);
    if (!services.includes(req.params.service as any))
      throw new Error("Invalid service");
    const result = await control(req.params.service, req.params.op);
    await sampleDemoGuides();
    return result;
  },
);
async function library(path: string, method = "GET", body?: unknown) {
  const response = await fetch("http://library-api:3012" + path, {
    method,
    headers: {
      "content-type": "application/json",
      "x-lab-token": config.testToken,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(3000),
  });
  return { status: response.status, body: await response.json() };
}
app.get("/api/library/videos", async (req, reply) => {
  const offset = Number((req.query as any).offset) || 0,
    r = await library("/videos?offset=" + offset);
  return reply.code(r.status).send(r.body);
});
app.get<{ Params: { id: string } }>(
  "/api/library/videos/:id/summary",
  async (req, reply) => {
    const r = await library(
      "/videos/" + encodeURIComponent(req.params.id) + "/summary",
    );
    return reply.code(r.status).send(r.body);
  },
);
app.get("/api/inbox", async (_req, reply) => {
  const r = await library("/inbox");
  return reply.code(r.status).send(r.body);
});
app.get<{ Params: { id: string } }>("/api/inbox/:id", async (req, reply) => {
  const r = await library("/inbox/" + encodeURIComponent(req.params.id));
  return reply.code(r.status).send(r.body);
});
app.get("/api/library/runtime", async (_req, reply) => {
  const r = await library("/runtime");
  return reply.code(r.status).send(r.body);
});
app.post("/api/demo/configure", async (req) => {
  action(req, true);
  const b = req.body as any;
  if (b.action === "restore") {
    // A setup failure must not leave held demo jobs blocking the next manual case.
    await transaction(async (c) => {
      const cancelled = (
        await c.query(
          "UPDATE jobs SET status='FAILED',stage='FAILED',last_error=$1,updated_at=now() WHERE status='QUEUED' AND test_config->>'demo_dispatch_ready'='false' RETURNING id",
          [
            {
              code: "DEMO_SETUP_CANCELLED",
              message:
                "Đã hủy lượt demo chưa phát message khi khôi phục dịch vụ.",
            },
          ],
        )
      ).rows.map((j) => j.id);
      if (cancelled.length) {
        await c.query(
          "DELETE FROM job_dispatch_outbox WHERE job_id=ANY($1::text[])",
          [cancelled],
        );
        await c.query(
          "DELETE FROM job_credentials WHERE job_id=ANY($1::text[])",
          [cancelled],
        );
      }
      await c.query(
        "UPDATE block09_runs SET status='CANCELLED',finished_at=now() WHERE status='PREPARING' OR (status='RUNNING' AND finished_at IS NULL AND detail->>'guide_enabled'='true')",
      );
    });
    for (const service of services) await control(service, "start");
    await pool.query("DELETE FROM runtime_controls");
    await pool.query(
      "UPDATE runtime_markers SET released=true WHERE released=false",
    );
    for (const name of [
      "http_fault",
      "close_after_commit",
      "marker:after_inbox_commit_before_response",
      "marker:after_projection_write_before_commit",
    ])
      await library("/internal/controls", "POST", { name, value: null });
    await library("/internal/release", "POST", {});
    return { ok: true };
  }
  if (b.action === "clear_fault") {
    return (
      await library("/internal/controls", "POST", {
        name: "http_fault",
        value: null,
      })
    ).body;
  }
  if (b.action === "send_newest") {
    const events = (
      await pool.query(
        "SELECT o.event_id,j.version FROM outbox_events o JOIN jobs j ON j.id=o.job_id WHERE j.id=ANY(SELECT jsonb_array_elements_text(detail->'job_ids') FROM block09_runs WHERE id=$1) ORDER BY j.version",
        [b.run_id],
      )
    ).rows;
    if (events.length < 2) throw new Error("Wait for both versions");
    await pool.query(
      "INSERT INTO runtime_controls(name,value) VALUES('skip_event',$1) ON CONFLICT(name) DO UPDATE SET value=$1",
      [{ event_id: events[0].event_id }],
    );
    await pool.query("DELETE FROM runtime_controls WHERE name='relay_paused'");
    return { ok: true };
  }
  if (b.action === "send_older") {
    await pool.query("DELETE FROM runtime_controls WHERE name='skip_event'");
    return { ok: true };
  }
  throw new Error("Invalid action");
});
app.post("/api/demo/runs", async (req, reply) => {
  action(req, true);
  const b = req.body as any,
    spec = block09Cases.find((c) => c.id === b?.case_id);
  if (!spec)
    return reply
      .code(400)
      .send({ code: "INVALID_CASE", message: "Chọn case Block-09." });
  const response = await fetch("http://api:3000/api/demo/runs", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-lab-token": config.testToken,
    },
    body: JSON.stringify(b),
    signal: AbortSignal.timeout(10000),
  });
  const prepared = await response.json();
  if (!response.ok || prepared.started)
    return reply.code(response.status).send(prepared);
  const runtime = await library("/runtime");
  if (runtime.body.markers?.some((m: any) => m.active))
    return reply.code(409).send({
      code: "MARKER_ACTIVE",
      message:
        "Hoàn tất Kill → Bật lại tại marker của thư viện hoặc khôi phục dịch vụ trước.",
    });
  await control("worker-1", "start");
  await control("worker-2", ["F1", "F2"].includes(spec.id) ? "stop" : "start");
  await pool.query(
    "DELETE FROM runtime_controls WHERE name IN ('relay_paused','skip_event')",
  );
  for (const name of [
    "http_fault",
    "close_after_commit",
    "marker:after_inbox_commit_before_response",
    "marker:after_projection_write_before_commit",
  ])
    await library("/internal/controls", "POST", { name, value: null });
  if (["F2", "F5", "F9"].includes(spec.id))
    await pool.query(
      "INSERT INTO runtime_controls(name,value) VALUES('relay_paused','{}') ON CONFLICT DO NOTHING",
    );
  if (spec.id === "F4")
    await library("/internal/controls", "POST", {
      name: "close_after_commit",
      value: { job_ids: prepared.job_ids },
    });
  if (spec.id === "F8")
    await library("/internal/controls", "POST", {
      name: "http_fault",
      value: { status: 503 },
    });
  await control("library-worker", spec.id === "F10" ? "stop" : "start");
  if (spec.side === "receiver" && spec.marker)
    await library("/internal/controls", "POST", {
      name: "marker:" + spec.marker,
      value: { job_ids: prepared.job_ids },
    });
  // Record deliberate demo controls separately from runtime failures.
  await pool.query(
    "UPDATE block09_runs SET detail=detail||jsonb_build_object('demo_setup',$2::jsonb) WHERE id=$1",
    [
      prepared.id,
      JSON.stringify({
        at: new Date().toISOString(),
        worker_2_stopped: ["F1", "F2"].includes(spec.id),
        relay_paused: ["F2", "F5", "F9"].includes(spec.id),
        library_worker_stopped: spec.id === "F10",
      }),
    ],
  );
  const started = await fetch(
    "http://api:3000/api/demo/runs/" +
      encodeURIComponent(prepared.id) +
      "/start",
    {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-lab-token": config.testToken,
      },
      body: "{}",
      signal: AbortSignal.timeout(5000),
    },
  );
  return reply
    .code(started.status)
    .type("application/json")
    .send(await started.text());
});
app.post("/api/demo/resume-relay", async (req) => {
  action(req, true);
  await pool.query("DELETE FROM runtime_controls WHERE name='relay_paused'");
  return { ok: true };
});
demoGuideRoutes(app, action);
app.all("/*", async (req, reply) => {
  if (!["GET", "POST"].includes(req.method))
    return reply.code(405).send({ code: "METHOD_NOT_ALLOWED" });
  if (req.method === "POST") action(req);
  const response = await fetch("http://api:3000" + req.url, {
    method: req.method,
    headers: {
      "content-type": "application/json",
      "x-lab-token": config.testToken,
    },
    body: req.method === "GET" ? undefined : JSON.stringify(req.body || {}),
    signal: AbortSignal.timeout(12000),
  });
  return reply
    .code(response.status)
    .type(response.headers.get("content-type") || "application/json")
    .send(await response.text());
});
await app.listen({ port: 3001, host: "0.0.0.0" });
// Observe independently of an open browser so brief automatic retry milestones
// and manual crash checkpoints remain available after navigation or reload.
setInterval(() => {
  void sampleDemoGuides().catch(() => {});
}, 1500).unref();
