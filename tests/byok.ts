import "dotenv/config";
import { randomUUID } from "node:crypto";
import { pool } from "../packages/database/src/db.js";
import { createJob, getJob } from "../packages/database/src/jobs.js";
import { userLlm } from "../packages/shared/src/providers.js";
import { clientForJob } from "../apps/worker/src/summarizers/llm-client.js";
import { video } from "./helpers/lab.js";
const id = `BYOK-${randomUUID()}`,
  secret = `fake-byok-key-${randomUUID()}`;
const checks: { name: string; passed: boolean }[] = [];
try {
  await video(id);
  const credential = userLlm({
    base_url: "https://api.river.ai/v1",
    api_style: "chat_completions",
    model: "offline-test-model",
    api_key: secret,
  })!;
  const job = await createJob(
    id,
    "QUEUE",
    "real",
    { language: "vi", length: "short" },
    undefined,
    {},
    credential,
  );
  const row = (
    await pool.query("SELECT * FROM job_credentials WHERE job_id=$1", [job.id])
  ).rows[0];
  checks.push({
    name: "DB stores authenticated ciphertext, not key",
    passed:
      Boolean(row.ciphertext && row.iv && row.tag) &&
      !JSON.stringify(row).includes(secret),
  });
  const reloaded = (
    await pool.query("SELECT * FROM jobs WHERE id=$1", [job.id])
  ).rows[0];
  const { client, settings } = await clientForJob(reloaded);
  checks.push({
    name: "worker reload selects user key and per-job endpoint/model",
    passed:
      client.apiKey === secret &&
      client.baseURL === "https://api.river.ai/v1" &&
      settings.model === "offline-test-model" &&
      settings.api_style === "chat_completions",
  });
  const view = await getJob(job.id);
  checks.push({
    name: "public job never exposes key/ciphertext",
    passed:
      !JSON.stringify(view).includes(secret) &&
      !JSON.stringify(view).includes(row.ciphertext),
  });
  let immutable = false;
  try {
    await pool.query("UPDATE jobs SET llm_config='{}' WHERE id=$1", [job.id]);
  } catch {
    immutable = true;
  }
  checks.push({
    name: "job provider config immutable in DB",
    passed: immutable,
  });
} finally {
  await pool.query(
    "DELETE FROM job_credentials WHERE job_id IN (SELECT id FROM jobs WHERE video_id=$1)",
    [id],
  );
  await pool.query("DELETE FROM jobs WHERE video_id=$1", [id]);
  await pool.query("DELETE FROM videos WHERE id=$1", [id]);
  await pool.end();
}
const passed = checks.every((c) => c.passed);
console.log(
  JSON.stringify({
    status: passed ? "PASS" : "FAIL",
    checks,
    external_generation_calls: 0,
  }),
);
if (!passed) process.exitCode = 1;
