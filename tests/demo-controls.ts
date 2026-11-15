import "dotenv/config";
import { mkdir, writeFile } from "node:fs/promises";
import { pool } from "../packages/database/src/db.js";
import { until } from "./helpers/lab.js";
const base = process.env.API_URL || "http://127.0.0.1:3000";
const checks: { name: string; passed: boolean }[] = [];
const record = (name: string, passed: boolean) => checks.push({ name, passed });
async function post(
  path: string,
  body: unknown,
  headers: Record<string, string> = { "x-lab-action": "1" },
) {
  const r = await fetch(base + path, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
  return { status: r.status, body: await r.json() };
}
const read = () => fetch(base + "/api/lab/state").then((r) => r.json());
let id: string | undefined, run: string | undefined;
try {
  record(
    "demo start requires local action header",
    (await post("/api/demos", { case_id: "F1" }, {})).status === 403,
  );
  record(
    "cross-origin infrastructure action rejected",
    (
      await post(
        "/api/demos",
        { case_id: "F1" },
        { "x-lab-action": "1", origin: "https://example.org" },
      )
    ).status === 403,
  );
  record(
    "arbitrary command is not a demo case",
    (await post("/api/demos", { case_id: "kill postgres", max_real_calls: 4 }))
      .status >= 400,
  );
  record(
    "budget below demo minimum rejected",
    (await post("/api/demos", { case_id: "F8", max_real_calls: 1 })).status ===
      400,
  );
  const opened = await post("/api/demos", { case_id: "F1", max_real_calls: 1 });
  id = opened.body.id;
  run = opened.body.run_id;
  record(
    "create only opens a waiting session",
    opened.status === 201 &&
      opened.body.status === "WAITING_OPERATOR" &&
      opened.body.step === 0,
  );
  if (!id || !run) throw Error("No demo session");
  record(
    "session is separate from automatic runner",
    (await pool.query("SELECT kind FROM lab_executions WHERE id=$1", [id]))
      .rows[0].kind === "DEMO",
  );
  record(
    "another demo cannot acquire infrastructure",
    (await post("/api/demos", { case_id: "F1", max_real_calls: 1 })).status ===
      409,
  );
  record(
    "automatic suite blocked while waiting for operator",
    (await post("/api/lab/executions", { case_id: "H0", max_real_calls: 1 }))
      .status === 409,
  );
  record(
    "archival blocked while demo owns infrastructure",
    (await post("/api/lab/cleanup", {})).status === 409,
  );
  record(
    "out-of-order step cannot mutate infrastructure",
    (await post(`/api/demos/${id}/step`, { step: 2 })).status === 409,
  );
  await read();
  await read();
  const rows = await pool.query("SELECT id FROM jobs WHERE test_run_id=$1", [
    run,
  ]);
  record(
    "reading or creating session never submits a job",
    rows.rowCount === 0 && (await read()).demo.step === 0,
  );
  const restored = await post(`/api/demos/${id}/restore`, {});
  const ended = await until(
    read,
    (s) => s.demo?.id === id && s.demo.status !== "RUNNING",
    60000,
  );
  record(
    "explicit restore finishes without replaying a step",
    restored.status === 202 &&
      ended.demo.status === "STOPPED" &&
      ended.demo.step === 0 &&
      ended.active === null,
  );
  record(
    "duplicate restoration is rejected",
    (await post(`/api/demos/${id}/restore`, {})).status === 409,
  );
  record(
    "restore has no provider invocations",
    Number(
      (
        await pool.query(
          "SELECT count(*) FROM llm_invocations i JOIN jobs j ON j.id=i.job_id WHERE j.test_run_id=$1",
          [run],
        )
      ).rows[0].count,
    ) === 0,
  );
} catch (e) {
  record(e instanceof Error ? e.message : String(e), false);
} finally {
  if (id && run) {
    const d = await read();
    if (d.demo?.id === id && d.demo.status !== "STOPPED") {
      await post(`/api/demos/${id}/restore`, {}).catch(() => {});
      await until(
        read,
        (s) => s.demo?.id === id && s.demo.status === "STOPPED",
        60000,
      ).catch(() => {});
    }
    const ended = await read();
    if (ended.demo?.id === id && ended.demo.status === "STOPPED")
      await pool.query("DELETE FROM demo_sessions WHERE id=$1", [id]);
    if (ended.demo?.id === id && ended.demo.status === "STOPPED") {
      await pool.query("DELETE FROM videos WHERE id=$1", [`demo:${run}`]);
      await pool.query("DELETE FROM lab_runs WHERE run_id=$1", [run]);
      await pool.query("DELETE FROM lab_executions WHERE id=$1", [id]);
    }
  }
  await pool.end();
}
await mkdir("test-results/demo-controls", { recursive: true });
const result = {
  status: checks.length && checks.every((c) => c.passed) ? "PASS" : "FAIL",
  created_at: new Date().toISOString(),
  scope:
    "Local demo access, mutual exclusion, explicit restore before submitting any job; zero generation",
  checks,
  actual_provider_calls: 0,
};
await writeFile(
  "test-results/demo-controls/result.json",
  JSON.stringify(result, null, 2),
);
console.log(JSON.stringify(result));
if (result.status !== "PASS") process.exitCode = 1;
