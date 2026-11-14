import "dotenv/config";
import { randomUUID } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { pool } from "../packages/database/src/db.js";
import {
  openBroker,
  publishOn,
  publish,
} from "../packages/messaging/src/broker.js";
import {
  request,
  faults,
  submit,
  until,
  dbSnapshot,
  mockSnapshot,
} from "./helpers/lab.js";
const checks: { name: string; passed: boolean }[] = [];
const runId = `CONTRACT-${randomUUID()}`;
try {
  const unauth = await fetch("http://127.0.0.1:3000/summaries", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ video_id: "V1" }),
  });
  checks.push({
    name: "fixture creation protected from public request",
    passed: unauth.status === 403,
  });
  const v0 = await request("/summaries", {
    video_id: "V1",
    execution_mode: "V0",
  });
  checks.push({
    name: "broker contract rejects V0",
    passed: v0.status === 400,
  });
  const invalidKey = await request("/youtube/summaries", {
    youtube_url: "https://www.youtube.com/watch?v=JnfBXjWm7hc",
    llm: {
      api_style: "responses",
      base_url: "https://api.river.ai/v1",
      model: "test",
    },
  });
  checks.push({
    name: "user endpoint cannot inherit server API key",
    passed:
      invalidKey.status === 400 && invalidKey.body.code === "INVALID_API_KEY",
  });
  const privateUrl = await request("/youtube/summaries", {
    youtube_url: "https://www.youtube.com/watch?v=JnfBXjWm7hc",
    llm: {
      api_style: "responses",
      base_url: "https://127.0.0.1/v1",
      model: "test",
      api_key: "fake-offline-key",
    },
  });
  checks.push({
    name: "private provider URL rejected before generation",
    passed:
      privateUrl.status === 400 &&
      privateUrl.body.code === "INVALID_LLM_CONFIG",
  });
  const missing = await request(
    "/api/evidence/runs/DOES_NOT_EXIST/artifacts/.env",
  );
  checks.push({
    name: "artifact allowlist prevents arbitrary file reads",
    passed: missing.status === 404,
  });
  const info = await request("/api/providers");
  checks.push({
    name: "provider metadata omits secrets",
    passed:
      !JSON.stringify(info.body).includes(
        process.env.OPENAI_API_KEY || "not-a-secret-marker",
      ) && !("api_key" in info.body.defaults),
  });
  const broker = await openBroker();
  try {
    let rejected = false;
    try {
      await publishOn(
        broker.channel,
        "unroutable-contract-check",
        { test: true },
        randomUUID(),
      );
    } catch {
      rejected = true;
    }
    checks.push({
      name: "mandatory return rejected despite publisher confirm",
      passed: rejected,
    });
  } finally {
    await broker.connection.close();
  }
  await faults(runId, { delay_ms: 1500 });
  const accepted = await submit(runId, "V1");
  const ids = [accepted.body.job_id];
  await until(
    () => dbSnapshot(ids),
    (s) => s.attempts.length === 1,
  );
  const job = (await pool.query("SELECT * FROM jobs WHERE id=$1", ids)).rows[0];
  await Promise.all([publish(job), publish(job)]);
  const final = await until(
    () => dbSnapshot(ids),
    (s) => s.attempts.length === 3 && s.attempts.every((a) => a.finished_at),
  );
  const calls = await mockSnapshot(ids);
  checks.push({
    name: "concurrent duplicate deliveries share one claim and one LLM call",
    passed:
      final.summaries.length === 1 &&
      calls.length === 1 &&
      final.attempts.filter((a) => a.result === "DUPLICATE").length === 2,
  });
} catch (error) {
  checks.push({
    name: error instanceof Error ? error.message : String(error),
    passed: false,
  });
} finally {
  await pool.end();
}
const result = {
  status: checks.every((c) => c.passed) ? "PASS" : "FAIL",
  created_at: new Date().toISOString(),
  checks,
  paid_generation_calls: 0,
};
await writeFile("test-results/contracts.json", JSON.stringify(result, null, 2));
console.log(JSON.stringify(result));
if (result.status !== "PASS") process.exitCode = 1;
