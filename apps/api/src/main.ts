import Fastify from "fastify";
import fastifyStatic from "@fastify/static";
import { fileURLToPath } from "node:url";
import { config } from "../../../packages/shared/src/config.js";
import {
  options,
  mode,
  youtubeUrl,
} from "../../../packages/shared/src/validation.js";
import { LabError, errorRecord } from "../../../packages/shared/src/errors.js";
import { pool } from "../../../packages/database/src/db.js";
import { migrate } from "../../../packages/database/src/migrate.js";
import { seed } from "../../../packages/database/src/seed.js";
import {
  createJob,
  getJob,
  event,
} from "../../../packages/database/src/jobs.js";
import {
  publish,
  queueSnapshot,
} from "../../../packages/messaging/src/broker.js";
import {
  claim,
  processJob,
  terminalFailure,
} from "../../worker/src/processor.js";
import type { Job } from "../../../packages/shared/src/types.js";
import { replay } from "../../../packages/messaging/src/replay.js";
import { crashMarker } from "../../worker/src/crash-markers.js";
import { evidenceRoutes } from "./evidence.js";
import { labRoutes } from "./lab.js";
import { messageRoutes } from "./messages.js";
import { monitorRoutes } from "./monitor.js";
import { workspaceRoutes } from "./workspace.js";
import {
  serverLlm,
  userLlm,
  providerPresets,
  allowedHosts,
} from "../../../packages/shared/src/providers.js";
await migrate();
await seed();
await pool.query("DELETE FROM job_credentials WHERE expires_at<=now()");
setInterval(() => {
  void pool
    .query("DELETE FROM job_credentials WHERE expires_at<=now()")
    .catch(() => {});
}, 3600000).unref();
const app = Fastify({
  logger: {
    redact: [
      "req.headers.authorization",
      "req.headers.x-lab-token",
      "req.headers.x-lab-gateway",
    ],
  },
  bodyLimit: 16384,
  requestTimeout: 300000,
});
app.addHook("preValidation", async (req) => {
  if (
    req.method === "POST" &&
    (!req.body || typeof req.body !== "object" || Array.isArray(req.body))
  )
    throw new LabError(
      "INVALID_BODY",
      "Request body phải là JSON object.",
      false,
      400,
    );
});
app.setErrorHandler((e, _req, reply) => {
  if (e instanceof LabError) return reply.code(e.status).send(errorRecord(e));
  const err = e as { code?: string; statusCode?: number };
  app.log.error({ code: err.code || "INTERNAL" }, "Request failed");
  return reply
    .code(err.statusCode || 500)
    .send({ code: err.statusCode === 400 ? "BAD_REQUEST" : "INTERNAL_ERROR" });
});
app.addHook("onSend", async (_req, reply, payload) => {
  reply.header("X-Content-Type-Options", "nosniff");
  reply.header("Referrer-Policy", "no-referrer");
  reply.header(
    "Content-Security-Policy",
    "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' https://i.ytimg.com; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'",
  );
  return payload;
});
function testAccess(req: { headers: Record<string, unknown> }) {
  if (
    !config.testEnabled ||
    !config.testToken ||
    req.headers["x-lab-token"] !== config.testToken
  )
    throw new LabError(
      "TEST_ONLY",
      "Endpoint chỉ dành cho test driver cục bộ.",
      false,
      403,
    );
}
async function inline(job: Job) {
  const state = await claim(job.id, "api-v0", false);
  if (state.kind !== "claimed") throw new Error("Cannot claim synchronous job");
  const result = await processJob(job, state.attempt, state.owner, "api-v0");
  if (!result.ok) {
    await terminalFailure(job, state.attempt, result.error);
    throw result.error;
  }
  return getJob(job.id);
}
async function enqueue(job: Job) {
  await crashMarker(job, "after_job_commit_before_publish", "api");
  try {
    await publish(job);
    await pool.query("UPDATE jobs SET published_at=now() WHERE id=$1", [
      job.id,
    ]);
    await event(job.id, "api", "PUBLISH_CONFIRMED");
  } catch (e) {
    const error = e as LabError;
    await pool.query("UPDATE jobs SET last_error=$2 WHERE id=$1", [
      job.id,
      errorRecord(error),
    ]);
    throw new LabError(
      error.code,
      `${error.message} Job ID: ${job.id}`,
      true,
      503,
    );
  }
  return {
    job_id: job.id,
    message_id: job.message_id,
    video_id: job.video_id,
    summary_version: job.version,
    execution_mode: job.execution_mode,
    status: "QUEUED",
    status_url: `/summaries/${job.id}`,
  };
}
async function health() {
  let postgres = "unavailable",
    rabbitmq = "unavailable";
  let queues: unknown = [];
  try {
    await pool.query("SELECT 1");
    postgres = "ok";
  } catch {}
  try {
    queues = await queueSnapshot();
    rabbitmq = "ok";
  } catch {}
  const workers =
    postgres === "ok"
      ? (
          await pool.query(
            "SELECT worker_id,pid,updated_at,broker_connected,broker_connected AND updated_at>now()-interval '4 seconds' AS healthy FROM worker_heartbeats ORDER BY worker_id",
          )
        ).rows
      : [];
  return {
    api: "ok",
    postgres,
    rabbitmq,
    llm: { configured: Boolean(process.env.OPENAI_API_KEY), ...serverLlm() },
    workers,
    queues,
    application_version: "QUEUE",
    real_provider_configured: Boolean(process.env.OPENAI_API_KEY),
  };
}
app.get("/health", health);
app.get("/api/providers", async () => ({
  defaults: { ...serverLlm(), configured: Boolean(process.env.OPENAI_API_KEY) },
  presets: providerPresets,
  allowed_hosts: allowedHosts(),
  byok_enabled: Boolean(process.env.CREDENTIAL_ENCRYPTION_KEY),
}));
app.post("/baseline/summaries", async (req) => {
  testAccess(req);
  const b = req.body as any;
  return inline(
    await createJob(
      b.video_id,
      "SYNC",
      "real",
      options(b.options),
      b.test_run_id,
      { lab_run: true },
    ),
  );
});
app.post("/summaries", async (req, reply) => {
  const b = req.body as any;
  const video = (
    await pool.query("SELECT * FROM videos WHERE id=$1", [b?.video_id])
  ).rows[0];
  if (!video)
    throw new LabError("VIDEO_NOT_FOUND", "Không tìm thấy video.", false, 404);
  if (video.source === "fixture") testAccess(req);
  const execution = mode(b.execution_mode, false);
  let testConfig: Record<string, unknown> =
    video.source === "fixture" ? { lab_run: true } : {};
  if (video.source === "fixture" && b.test_config) {
    if (
      execution !== "QUEUE" ||
      !b.test_run_id ||
      ![
        "before_llm_call",
        "after_llm_before_commit",
        "after_commit_before_ack",
        "after_job_commit_before_publish",
      ].includes(b.test_config.crash_marker)
    )
      throw new LabError(
        "INVALID_CRASH_CONFIG",
        "Điểm giữ chỉ dùng trong mẫu Qua hàng đợi với provider thật.",
        false,
        400,
      );
    testConfig = { lab_run: true, crash_marker: b.test_config.crash_marker };
  }
  const credential = video.source === "fixture" ? null : userLlm(b.llm);
  const job = await createJob(
    video.id,
    execution,
    "real",
    options(b.options),
    video.source === "fixture" ? b.test_run_id : undefined,
    testConfig,
    credential,
  );
  return reply.code(202).send(await enqueue(job));
});
async function youtube(req: { body: unknown }, reply: any, baseline = false) {
  const b = req.body as any;
  const url = youtubeUrl(b?.youtube_url);
  const execution = baseline ? "SYNC" : mode(b.execution_mode);
  const opts = options(b.options);
  await pool.query(
    "INSERT INTO videos(id,source,external_video_id,canonical_url) VALUES($1,'youtube',$2,$3) ON CONFLICT(source,external_video_id) DO NOTHING",
    [`yt:${url.id}`, url.id, url.canonical],
  );
  const credential = userLlm(b.llm);
  const job = await createJob(
    `yt:${url.id}`,
    execution,
    "real",
    opts,
    undefined,
    {},
    credential,
  );
  return execution === "SYNC"
    ? inline(job)
    : reply.code(202).send(await enqueue(job));
}
app.post("/youtube/summaries", async (req, reply) => youtube(req, reply));
app.post("/baseline/youtube/summaries", async (req, reply) =>
  youtube(req, reply, true),
);
app.post("/admin/dlq/:message_id/replay", async (req) => {
  testAccess(req);
  const reason = String(
    (req.body as any)?.reason || "operator requested replay",
  ).slice(0, 500);
  return replay((req.params as any).message_id, reason);
});
app.get("/summaries/:job_id", async (req) =>
  getJob((req.params as any).job_id),
);
app.get("/summaries/:job_id/attempts", async (req) => {
  await getJob((req.params as any).job_id);
  return (
    await pool.query(
      "SELECT * FROM processing_attempts WHERE job_id=$1 ORDER BY attempt_no",
      [(req.params as any).job_id],
    )
  ).rows;
});
app.get("/summaries/:job_id/transcript", async (req) => {
  const row = (
    await pool.query(
      "SELECT text,segments,source_type,language FROM transcripts WHERE job_id=$1",
      [(req.params as any).job_id],
    )
  ).rows[0];
  if (!row)
    throw new LabError(
      "TRANSCRIPT_NOT_READY",
      "Transcript chưa sẵn sàng.",
      false,
      404,
    );
  return row;
});
app.get("/videos/:video_id", async (req) => {
  const row = (
    await pool.query("SELECT * FROM videos WHERE id=$1", [
      (req.params as any).video_id,
    ])
  ).rows[0];
  if (!row)
    throw new LabError("VIDEO_NOT_FOUND", "Không tìm thấy video.", false, 404);
  return row;
});
app.get("/videos/:video_id/summary", async (req) => {
  const row = (
    await pool.query(
      "SELECT s.* FROM summaries s JOIN jobs j ON j.id=s.job_id WHERE s.video_id=$1 AND j.status='DONE' ORDER BY s.version DESC LIMIT 1",
      [(req.params as any).video_id],
    )
  ).rows[0];
  if (!row)
    throw new LabError(
      "SUMMARY_NOT_FOUND",
      "Chưa có bản tóm tắt hoàn thành.",
      false,
      404,
    );
  return row;
});
await app.register(fastifyStatic, {
  root: fileURLToPath(new URL("../public/", import.meta.url)),
});
await evidenceRoutes(app, health);
await messageRoutes(app);
await labRoutes(app);
await monitorRoutes(app);
await workspaceRoutes(app, { inline, enqueue });
app.get("/dashboard", async (_req, reply) => reply.redirect("/?tab=demo"));
await app.listen({ port: config.port, host: "0.0.0.0" });
