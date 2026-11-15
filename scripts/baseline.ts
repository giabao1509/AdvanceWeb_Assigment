import "dotenv/config";
import { mkdir, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { requireRealRun, faults } from "../tests/helpers/lab.js";
import { pool } from "../packages/database/src/db.js";
requireRealRun();
const runId = `B0-${randomUUID()}`;
const base = process.env.API_URL || "http://127.0.0.1:3000";
const samples = [];
await faults(runId);
for (let i = 0; i < 5; i++) {
  const start = performance.now();
  const res = await fetch(`${base}/baseline/summaries`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-lab-token": process.env.LAB_TEST_TOKEN || "",
    },
    body: JSON.stringify({ video_id: "QUEUE", test_run_id: runId }),
  });
  const body = await res.json();
  samples.push({
    http_status: res.status,
    latency_ms: performance.now() - start,
    job: body,
  });
}
const passed = samples.every(
  (s) =>
    s.http_status === 200 &&
    s.job.status === "DONE" &&
    s.job.message_id === null,
);
const result = {
  run_id: runId,
  case_id: "B0",
  application_version: "SYNC",
  execution_mode: "SYNC",
  provider_mode: "real",
  status: passed ? "PASS" : "FAIL",
  created_at: new Date().toISOString(),
  samples,
  mean_ms: samples.reduce((a, b) => a + b.latency_ms, 0) / 5,
};
await mkdir(`test-results/runs/${runId}`, { recursive: true });
await writeFile(
  `test-results/runs/${runId}/result.json`,
  JSON.stringify(result, null, 2),
);
console.log(
  JSON.stringify({
    run_id: runId,
    status: result.status,
    mean_ms: result.mean_ms,
  }),
);
if (!passed) process.exitCode = 1;

await pool.end();
