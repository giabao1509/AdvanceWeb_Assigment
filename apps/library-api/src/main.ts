import "dotenv/config";
import Fastify from "fastify";
import { verify } from "../../../packages/events/src/contract.js";
import {
  activeMarkerSql,
  marker,
} from "../../../packages/events/src/runtime.js";
import {
  libraryPool,
  migrateLibrary,
} from "../../../packages/library-database/src/db.js";
import {
  receive,
  source,
} from "../../../packages/library-database/src/inbox.js";
const secret = process.env.WEBHOOK_SECRET;
if (!secret) throw new Error("WEBHOOK_SECRET is required");
await migrateLibrary();
const app = Fastify({ logger: false, bodyLimit: 1_000_000 });
app.removeContentTypeParser("application/json");
app.addContentTypeParser(
  "application/json",
  { parseAs: "buffer" },
  (_req, body, done) => done(null, body),
);
app.setErrorHandler((_e, _req, reply) =>
  reply.code(500).send({ code: "LIBRARY_ERROR" }),
);
app.get("/health", async () => {
  await libraryPool.query("SELECT 1");
  return { status: "ok" };
});
app.post("/webhooks/summaries", async (req, reply) => {
  const body = req.body as Buffer,
    ts = req.headers["x-webhook-timestamp"],
    sig = req.headers["x-webhook-signature"];
  if (!Buffer.isBuffer(body) || !verify(body, ts, sig, secret))
    return reply.code(401).send({ code: "INVALID_SIGNATURE_OR_TIMESTAMP" });
  const fault = (
    await libraryPool.query(
      "SELECT value FROM runtime_controls WHERE name='http_fault'",
    )
  ).rows[0]?.value;
  if (fault?.status)
    return reply
      .code(fault.status)
      .headers(
        fault.retry_after ? { "retry-after": String(fault.retry_after) } : {},
      )
      .send({ code: "LAB_HTTP_FAULT" });
  let result;
  try {
    result = await receive(
      body,
      String(ts),
      typeof req.headers["x-delivery-attempt"] === "string"
        ? req.headers["x-delivery-attempt"]
        : null,
    );
  } catch (e) {
    if (e instanceof SyntaxError || (e as Error).message === "INVALID_EVENT")
      return reply.code(400).send({ code: "INVALID_EVENT" });
    throw e;
  }
  console.log(
    JSON.stringify({
      event: "WEBHOOK_VERIFIED",
      event_id: result.event_id,
      signature_verified: true,
      status: result.status,
    }),
  );
  if (result.status === 202) {
    const close = await libraryPool.query(
      "DELETE FROM runtime_controls WHERE name='close_after_commit' AND (value->'job_ids' IS NULL OR value->'job_ids' ? $1) RETURNING name",
      [JSON.parse(body.toString("utf8")).data.job_id],
    );
    if (close.rowCount) {
      await libraryPool.query(
        "UPDATE inbox SET response_closed_at=clock_timestamp() WHERE source=$1 AND event_id=$2",
        [source, result.event_id],
      );
      reply.hijack();
      req.raw.socket.destroy();
      return;
    }
    await marker(libraryPool, "after_inbox_commit_before_response", {
      event_id: result.event_id,
      job_id: JSON.parse(body.toString("utf8")).data.job_id,
    });
  }
  return reply.code(result.status).send(result);
});
app.get("/inbox", async () => ({
  items: (
    await libraryPool.query(
      "SELECT source,event_id,body_hash,status,received_at,processed_at,signature_verified_at,delivery_attempt,duplicate_count,applied,payload FROM inbox ORDER BY received_at DESC LIMIT 100",
    )
  ).rows,
}));
app.get<{ Params: { id: string } }>("/inbox/:id", async (req, reply) => {
  const row = (
    await libraryPool.query(
      "SELECT * FROM inbox WHERE source=$1 AND event_id=$2",
      [source, req.params.id],
    )
  ).rows[0];
  if (!row) return reply.code(404).send({ code: "INBOX_NOT_FOUND" });
  return { ...row, raw_body: row.raw_body.toString("utf8") };
});
app.get("/videos", async (req) => {
  const q = req.query as { offset?: string };
  const offset = Math.max(0, Math.min(100000, Number(q.offset) || 0));
  return {
    items: (
      await libraryPool.query(
        "SELECT * FROM video_summaries ORDER BY updated_at DESC,video_id LIMIT 24 OFFSET $1",
        [offset],
      )
    ).rows,
    offset,
  };
});
app.get<{ Params: { id: string } }>(
  "/videos/:id/summary",
  async (req, reply) => {
    const row = (
      await libraryPool.query(
        "SELECT * FROM video_summaries WHERE video_id=$1",
        [req.params.id],
      )
    ).rows[0];
    return row || reply.code(404).send({ code: "SUMMARY_NOT_FOUND" });
  },
);
// Internal lab controls are authenticated and never exposed as a public webhook management API.
app.post("/internal/controls", async (req, reply) => {
  if (
    process.env.LAB_TEST_ENABLED !== "true" ||
    req.headers["x-lab-token"] !== process.env.LAB_TEST_TOKEN
  )
    return reply.code(403).send({ code: "FORBIDDEN" });
  const b = JSON.parse((req.body as Buffer).toString());
  if (
    typeof b.name !== "string" ||
    ![
      "http_fault",
      "close_after_commit",
      "marker:after_inbox_commit_before_response",
      "marker:after_projection_write_before_commit",
    ].includes(b.name)
  )
    return reply.code(400).send({ code: "INVALID_CONTROL" });
  if (
    b.name === "http_fault" &&
    b.value != null &&
    (!Number.isInteger(b.value.status) ||
      b.value.status < 300 ||
      b.value.status > 599)
  )
    return reply.code(400).send({ code: "INVALID_FAULT_STATUS" });
  if (b.value == null)
    await libraryPool.query("DELETE FROM runtime_controls WHERE name=$1", [
      b.name,
    ]);
  else
    await libraryPool.query(
      "INSERT INTO runtime_controls(name,value) VALUES($1,$2) ON CONFLICT(name) DO UPDATE SET value=$2",
      [b.name, b.value],
    );
  return { ok: true };
});
app.post("/internal/release", async (req, reply) => {
  if (
    process.env.LAB_TEST_ENABLED !== "true" ||
    req.headers["x-lab-token"] !== process.env.LAB_TEST_TOKEN
  )
    return reply.code(403).send({ code: "FORBIDDEN" });
  await libraryPool.query(
    "UPDATE runtime_markers SET released=true WHERE released=false",
  );
  return { ok: true };
});
app.get("/runtime", async () => ({
  markers: (
    await libraryPool.query(
      `SELECT *,COALESCE((${activeMarkerSql}),false) AS active FROM runtime_markers ORDER BY reached_at DESC LIMIT 20`,
    )
  ).rows,
  health: (await libraryPool.query("SELECT * FROM runtime_health")).rows,
}));
await app.listen({
  port: Number(process.env.LIBRARY_PORT || 3012),
  host: process.env.LIBRARY_BIND || "0.0.0.0",
});
