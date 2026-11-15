import "dotenv/config";
import { randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { pool } from "../packages/database/src/db.js";
import { createJob } from "../packages/database/src/jobs.js";
import { openBroker, publish } from "../packages/messaging/src/broker.js";
import { video } from "./helpers/lab.js";
const base = process.env.API_URL || "http://127.0.0.1:3000";
const checks: { name: string; passed: boolean }[] = [];
const record = (name: string, passed: boolean) => checks.push({ name, passed });
const fixture = `monitor-${randomUUID()}`,
  run1 = `F3-${randomUUID()}`,
  run2 = `F3-${randomUUID()}`;
const ids: string[] = [];
async function request(path: string, body?: unknown, header = true) {
  const r = await fetch(base + path, {
    method: body === undefined ? "GET" : "POST",
    headers: {
      "content-type": "application/json",
      ...(header ? { "x-lab-action": "1" } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: r.status, body: await r.json() };
}
async function dlqCount() {
  const b = await openBroker();
  try {
    return (await b.channel.checkQueue("summaries.dlq")).messageCount;
  } finally {
    await b.connection.close();
  }
}
let published = false;
try {
  await video(fixture);
  await pool.query("UPDATE videos SET title=$2 WHERE id=$1", [
    fixture,
    "Video kiểm tra giao diện",
  ]);
  const a = await createJob(
    fixture,
    "QUEUE",
    "real",
    { language: "vi", length: "short" },
    run1,
    { lab_run: true },
  );
  ids.push(a.id);
  const b = await createJob(
    fixture,
    "QUEUE",
    "real",
    { language: "vi", length: "short" },
    run2,
    { lab_run: true },
  );
  ids.push(b.id);
  const list = await request(`/api/monitor/messages?run_id=${run1}`);
  record(
    "lists a tracked message with a natural state and video title",
    list.status === 200 &&
      list.body.items.length === 1 &&
      list.body.items[0].status === "unconfirmed" &&
      list.body.items[0].video_title === "Video kiểm tra giao diện",
  );
  record(
    "scope counts and filters refer to the selected run",
    list.body.counts.all === 1 &&
      (await request(`/api/monitor/messages?run_id=${run1}&view=done`)).body
        .total === 0,
  );
  record(
    "finds messages by video title",
    (
      await request(
        `/api/monitor/messages?run_id=${run1}&search=${encodeURIComponent("kiểm tra")}`,
      )
    ).body.total === 1,
  );
  record(
    "rejects invalid status and case filters",
    (await request("/api/monitor/messages?view=bad")).status === 400 &&
      (await request("/api/monitor/messages?case_id=bad")).status === 400,
  );
  const awaiting = await request(`/api/monitor/runs/${run1}`);
  record(
    "a run with no recorded assertions never appears as PASS",
    awaiting.status === 200 &&
      awaiting.body.conclusion.status === "PENDING" &&
      awaiting.body.comparison.every((s: any) => s.state === "pending"),
  );
  record(
    "retry requires the local-action header",
    (await request(`/api/monitor/messages/${a.id}/retry`, {}, false)).status ===
      403,
  );
  await pool.query(
    "UPDATE jobs SET status='DEAD_LETTERED',stage='DEAD_LETTERED',last_error=$2 WHERE id=ANY($1::text[])",
    [ids, { code: "NO_TRANSCRIPT", type: "PermanentError" }],
  );
  const detail = await request(`/api/monitor/messages/${a.id}`);
  record(
    "permanent caption failure has a human explanation and no retry action",
    detail.body.status === "attention" &&
      detail.body.error.includes("phụ đề") &&
      !detail.body.retry.allowed,
  );
  record(
    "permanent failures cannot be retried through the manager",
    (await request(`/api/monitor/messages/${a.id}/retry`, {})).status === 409,
  );
  const before = await dlqCount();
  published = true;
  await publish(a, "summaries.dlq", { error_code: "NO_TRANSCRIPT" });
  await publish(b, "summaries.dlq", { error_code: "NO_TRANSCRIPT" });
  const saved = await request("/api/lab/cleanup", { run_id: run1 });
  const rows = (
    await pool.query(
      "SELECT id,archived_at,status FROM jobs WHERE id=ANY($1::text[])",
      [ids],
    )
  ).rows;
  record(
    "archiving one run acknowledges only that run delivery",
    saved.status === 200 &&
      saved.body.removed_messages === 1 &&
      (await dlqCount()) === before + 1,
  );
  record(
    "archiving preserves job status and leaves other runs visible",
    rows.find((r) => r.id === a.id)?.archived_at &&
      rows.find((r) => r.id === a.id)?.status === "DEAD_LETTERED" &&
      !rows.find((r) => r.id === b.id)?.archived_at,
  );
  record(
    "archived rows stay searchable in history",
    (await request(`/api/monitor/messages?run_id=${run1}`)).body.total === 0 &&
      (await request(`/api/monitor/messages?run_id=${run1}&include_archived=1`))
        .body.total === 1,
  );
  record(
    "GET views do not create provider calls",
    Number(
      (
        await pool.query(
          "SELECT count(*) FROM llm_invocations WHERE job_id=ANY($1::text[])",
          [ids],
        )
      ).rows[0].count,
    ) === 0,
  );
} catch (e) {
  record(e instanceof Error ? e.message : String(e), false);
} finally {
  let safeToRemoveFixtures = true;
  if (published) {
    for (const run_id of [run1, run2]) {
      const result = await request("/api/lab/cleanup", { run_id }).catch(
        () => null,
      );
      if (result?.status !== 200) safeToRemoveFixtures = false;
    }
    record(
      "fixture cleanup succeeds before removing audit rows",
      safeToRemoveFixtures,
    );
  }
  if (ids.length && safeToRemoveFixtures) {
    await pool.query(
      "DELETE FROM process_events WHERE job_id=ANY($1::text[])",
      [ids],
    );
    await pool.query(
      "DELETE FROM processing_attempts WHERE job_id=ANY($1::text[])",
      [ids],
    );
    await pool.query("DELETE FROM jobs WHERE id=ANY($1::text[])", [ids]);
  }
  if (safeToRemoveFixtures)
    await pool.query("DELETE FROM videos WHERE id=$1", [fixture]);
  await pool.end();
}
await mkdir("test-results/monitor", { recursive: true });
const result = {
  status: checks.length > 0 && checks.every((c) => c.passed) ? "PASS" : "FAIL",
  created_at: new Date().toISOString(),
  scope:
    "offline read-model fixtures and actual broker archival, no generation or synthetic PASS evidence",
  checks,
  provider_calls: 0,
};
await writeFile(
  "test-results/monitor/api.json",
  JSON.stringify(result, null, 2),
);
console.log(JSON.stringify(result));
if (result.status !== "PASS") process.exitCode = 1;
