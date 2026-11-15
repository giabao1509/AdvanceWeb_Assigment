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
  providerSnapshot,
} from "./helpers/lab.js";
const checks: { name: string; passed: boolean }[] = [];
import { claim } from "../apps/worker/src/processor.js";
import { reserveInvocation } from "../apps/worker/src/summarizers/openai.js";
import { createJob } from "../packages/database/src/jobs.js";
import { video } from "./helpers/lab.js";
const cleanupJobs: string[] = [];
let budgetExecution: string | undefined;
const runId = `CONTRACT-${randomUUID()}`;
try {
  const unauth = await fetch("http://127.0.0.1:3000/summaries", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ video_id: "QUEUE" }),
  });
  checks.push({
    name: "fixture creation protected from public request",
    passed: unauth.status === 403,
  });
  const v0 = await request("/summaries", {
    video_id: "QUEUE",
    execution_mode: "SYNC",
  });
  checks.push({
    name: "broker contract rejects SYNC",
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
  await faults(runId);
  const fixture = await video(`contract-${runId}`);
  const rejectedId = randomUUID();
  cleanupJobs.push(rejectedId);
  let mockInsertRejected = false;
  try {
    await pool.query(
      "INSERT INTO jobs(id,message_id,video_id,version,execution_mode,provider_mode,options,correlation_id) VALUES($1,$2,$3,99999,'QUEUE','mock',$4,$5)",
      [
        rejectedId,
        randomUUID(),
        fixture,
        { language: "vi", length: "short" },
        randomUUID(),
      ],
    );
  } catch (e) {
    mockInsertRejected = (e as Error).message.includes(
      "New jobs must use a real provider",
    );
  }
  checks.push({
    name: "database rejects new mock jobs while preserving history",
    passed: mockInsertRejected,
  });
  const job = await createJob(
    fixture,
    "QUEUE",
    "real",
    { language: "vi", length: "short" },
    runId,
    { lab_run: true },
  );
  cleanupJobs.push(job.id);
  const claims = await Promise.all([
    claim(job.id, "contract-a", false),
    claim(job.id, "contract-b", false),
  ]);
  checks.push({
    name: "concurrent deliveries share one database claim without generation",
    passed:
      claims.filter((x) => x.kind === "claimed").length === 1 &&
      claims.filter((x) => x.kind === "busy").length === 1,
  });
  const claimed = claims.find((x) => x.kind === "claimed")!;
  await pool.query("UPDATE lab_runs SET max_real_calls=1 WHERE run_id=$1", [
    runId,
  ]);
  budgetExecution = `budget-${randomUUID()}`;
  await pool.query(
    "INSERT INTO lab_executions(id,kind,status,max_real_calls,finished_at) VALUES($1,'CLEANUP','PASS',1,now())",
    [budgetExecution],
  );
  const siblingRun = runId + "-sibling";
  await faults(siblingRun);
  await pool.query(
    "UPDATE lab_runs SET execution_id=$1 WHERE run_id=ANY($2::text[])",
    [budgetExecution, [runId, siblingRun]],
  );
  const sibling = await createJob(
    fixture,
    "QUEUE",
    "real",
    { language: "vi", length: "short" },
    siblingRun,
    { lab_run: true },
  );
  cleanupJobs.push(sibling.id);
  const siblingClaim = await claim(sibling.id, "contract-sibling", false);
  const reservations = await Promise.allSettled([
    reserveInvocation(
      job,
      claimed.attempt!.id,
      "offline-reservation.invalid",
      "offline-no-generation",
    ),
    reserveInvocation(
      sibling,
      siblingClaim.kind === "claimed" ? siblingClaim.attempt.id : 0,
      "offline-reservation.invalid",
      "offline-no-generation",
    ),
  ]);
  checks.push({
    name: "shared execution budget allows only one reservation across jobs and runs",
    passed:
      reservations.filter((x) => x.status === "fulfilled").length === 1 &&
      reservations.some(
        (x) =>
          x.status === "rejected" && x.reason.code === "LAB_CALL_BUDGET_LIMIT",
      ),
  });
} catch (error) {
  checks.push({
    name: error instanceof Error ? error.message : String(error),
    passed: false,
  });
} finally {
  if (cleanupJobs.length) {
    await pool.query(
      "DELETE FROM llm_invocations WHERE job_id=ANY($1::text[])",
      [cleanupJobs],
    );
    await pool.query(
      "DELETE FROM processing_attempts WHERE job_id=ANY($1::text[])",
      [cleanupJobs],
    );
    await pool.query("DELETE FROM jobs WHERE id=ANY($1::text[])", [
      cleanupJobs,
    ]);
  }
  if (budgetExecution) {
    await pool.query("DELETE FROM lab_runs WHERE execution_id=$1", [
      budgetExecution,
    ]);
    await pool.query("DELETE FROM lab_executions WHERE id=$1", [
      budgetExecution,
    ]);
  }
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
