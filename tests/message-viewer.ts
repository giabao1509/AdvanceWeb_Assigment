import "dotenv/config";
import { randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { pool } from "../packages/database/src/db.js";
import { createJob } from "../packages/database/src/jobs.js";
import { openBroker } from "../packages/messaging/src/broker.js";
import { video, request } from "./helpers/lab.js";
const checks: { name: string; passed: boolean }[] = [];
const run = `VIEW-${randomUUID()}`,
  fixture = `fixture-${run}`;
const record = (name: string, passed: boolean) => checks.push({ name, passed });
const root = process.env.API_URL || "http://127.0.0.1:3000";
async function inspect(
  queue: string,
  limit: number,
  token = process.env.LAB_TEST_TOKEN || "",
) {
  const r = await fetch(
    `${root}/api/evidence/queues/${encodeURIComponent(queue)}/messages`,
    {
      method: "POST",
      headers: { "content-type": "application/json", "x-lab-token": token },
      body: JSON.stringify({ limit }),
    },
  );
  return { status: r.status, body: await r.json() };
}
try {
  await video(fixture);
  const options = { language: "vi" as const, length: "short" as const };
  const old = await createJob(fixture, "QUEUE", "real", options, `${run}-old`);
  const recent = await createJob(
    fixture,
    "QUEUE",
    "real",
    options,
    `${run}-new`,
  );
  await pool.query(
    "UPDATE jobs SET created_at=now()-interval '2 days',updated_at=now()-interval '2 days' WHERE id=$1",
    [old.id],
  );
  const all = await request(`/api/evidence/messages?state=all&search=${run}`);
  record(
    "history distinguishes old and new runs in shared storage",
    all.status === 200 &&
      all.body.total === 2 &&
      all.body.messages.some((m: any) => m.job_id === old.id) &&
      all.body.messages.some((m: any) => m.job_id === recent.id),
  );
  record(
    "audit source is explicit and never claimed as broker membership",
    all.body.source === "database_audit" &&
      all.body.broker_verified === false &&
      all.body.messages.every((m: any) => m.published_at === null),
  );
  record(
    "timestamps identify older message without modifying history",
    Date.parse(
      all.body.messages.find((m: any) => m.job_id === old.id).created_at,
    ) <
      Date.now() - 24 * 3600000,
  );
  const since = new Date(Date.now() - 3600000).toISOString();
  const filtered = await request(
    `/api/evidence/messages?state=all&search=${run}&since=${encodeURIComponent(since)}`,
  );
  record(
    "time range excludes previous run",
    filtered.body.total === 1 && filtered.body.messages[0].job_id === recent.id,
  );
  const mode = await request(
    `/api/evidence/messages?state=all&search=${run}&mode=QUEUE`,
  );
  record(
    "mode filter remains read-only",
    mode.body.messages.length === 2 &&
      mode.body.messages.some((m: any) => m.job_id === old.id) &&
      (
        await pool.query("SELECT execution_mode FROM jobs WHERE id=$1", [
          recent.id,
        ])
      ).rows[0].execution_mode === "QUEUE",
  );
  const lastPage = await request(
    `/api/evidence/messages?state=all&search=${run}&offset=100`,
  );
  record(
    "stale pagination returns first existing page",
    lastPage.body.offset === 0 && lastPage.body.total === 2,
  );
  const bad = await request("/api/evidence/messages?since=invalid-date");
  record("invalid timestamp rejected", bad.status === 400);
  const range = await request(
    "/api/evidence/messages?since=2030-01-01&until=2020-01-01",
  );
  record("reversed time range rejected", range.status === 400);
  const large = await request("/api/evidence/messages?limit=1000");
  record("message page size bounded", large.status === 400);
  const unauth = await inspect("summaries.dlq", 1, "wrong-token");
  record("broker inspection requires test token", unauth.status === 403);
  const unknown = await inspect("not-a-lab-queue", 1);
  record(
    "queue allowlist prevents arbitrary queue access",
    unknown.status === 400,
  );
  const size = await inspect("summaries.dlq", 101);
  record("broker read count bounded", size.status === 400);
  const broker = await openBroker();
  try {
    const main = await broker.channel.checkQueue("summaries");
    if (main.consumerCount < 1)
      throw new Error("Run with workers active to verify consumer guard");
    const blocked = await inspect("summaries", 1);
    record(
      "active consumers prevent queue inspection",
      blocked.status === 409 && blocked.body.code === "QUEUE_HAS_CONSUMERS",
    );
    const before = await broker.channel.checkQueue("summaries.dlq");
    const actual = await inspect("summaries.dlq", 2);
    const after = await broker.channel.checkQueue("summaries.dlq");
    record(
      "broker snapshot reads ready messages and returns them",
      actual.status === 200 &&
        actual.body.source === "rabbitmq_snapshot" &&
        actual.body.scope === "ready_only" &&
        actual.body.requeued === true &&
        actual.body.messages.length === Math.min(2, before.messageCount) &&
        after.messageCount === before.messageCount,
    );
    record(
      "snapshot preserves payload timestamps and omits sensitive payload",
      actual.body.messages.every(
        (m: any) =>
          (m.message_timestamp === null ||
            Number.isFinite(Date.parse(m.message_timestamp))) &&
          !("api_key" in m) &&
          !("payload" in m),
      ),
    );
  } finally {
    await broker.connection.close();
  }
} catch (error) {
  record(error instanceof Error ? error.message : String(error), false);
} finally {
  await pool.query("DELETE FROM jobs WHERE video_id=$1", [fixture]);
  await pool.query("DELETE FROM videos WHERE id=$1", [fixture]);
  await pool.end();
}
const result = {
  status: checks.every((c) => c.passed) ? "PASS" : "FAIL",
  captured_at: new Date().toISOString(),
  checks,
  paid_calls: 0,
};
await mkdir("test-results/message-viewer", { recursive: true });
await writeFile(
  "test-results/message-viewer/api-result.json",
  JSON.stringify(result, null, 2),
);
console.log(JSON.stringify(result));
if (result.status !== "PASS") process.exitCode = 1;
