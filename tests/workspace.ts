import "dotenv/config";
import { randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { pool, transaction } from "../packages/database/src/db.js";
import { createJob } from "../packages/database/src/jobs.js";
const base = process.env.API_URL || "http://127.0.0.1:3000",
  id = "F3-" + randomUUID(),
  requestId = randomUUID(),
  video = "workspace-contract:" + randomUUID();
const checks: { name: string; passed: boolean }[] = [];
const record = (name: string, passed: boolean) => checks.push({ name, passed });
let jobId: string | undefined;
async function post(
  path: string,
  body: any,
  headers: Record<string, string> = { "x-lab-action": "1" },
) {
  const r = await fetch(base + path, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
  return { status: r.status, body: await r.json() };
}
try {
  const catalog = await fetch(base + "/api/workspace/catalog").then((r) =>
    r.json(),
  );
  record(
    "only user link remains in normal catalog",
    catalog.filter((c: any) => c.tab === "normal").length === 1 &&
      catalog
        .filter((c: any) => c.id !== "CUSTOM")
        .every((c: any) => c.tab === "demo"),
  );
  await transaction(async (c) => {
    await c.query(
      "INSERT INTO lab_runs(run_id,policy,max_real_calls) VALUES($1,$2,1)",
      [id, { statuses: [200] }],
    );
    await c.query(
      "INSERT INTO workspace_runs(id,request_id,tab,case_id,youtube_url,execution_mode,submission_state) VALUES($1,$2,'normal','F3',$3,'QUEUE','ACCEPTED')",
      [id, requestId, "https://www.youtube.com/watch?v=aqz-KE-bpKQ"],
    );
    await c.query(
      "INSERT INTO videos(id,source,external_video_id,canonical_url,title) VALUES($1,'fixture',$1,$2,$3)",
      [
        video,
        "https://www.youtube.com/watch?v=aqz-KE-bpKQ",
        "Workspace read-model fixture",
      ],
    );
  });
  const job = await createJob(
    video,
    "QUEUE",
    "real",
    { language: "vi", length: "short" },
    id,
    { lab_run: true },
  );
  jobId = job.id;
  await pool.query(
    "UPDATE jobs SET status='DEAD_LETTERED',stage='DEAD_LETTERED',last_error=$2 WHERE id=$1",
    [
      job.id,
      {
        type: "PermanentError",
        code: "NO_TRANSCRIPT",
        message: "Video không có transcript.",
      },
    ],
  );
  const history = await fetch(base + "/api/workspace/history?tab=normal").then(
    (r) => r.json(),
  );
  record(
    "run is immediately in history without archive/save",
    history.some(
      (r: any) =>
        r.id === id && r.youtube_url.includes("aqz-KE-bpKQ") && r.failed === 1,
    ),
  );
  const d = await fetch(base + "/api/workspace/runs/" + id).then((r) =>
    r.json(),
  );
  record(
    "detail contains original link and exact error",
    d.youtube_url.includes("aqz-KE-bpKQ") &&
      d.jobs[0].last_error.code === "NO_TRANSCRIPT" &&
      !d.jobs[0].can_retry,
  );
  const messages = await fetch(
    base + "/api/workspace/messages?filter=failed",
  ).then((r) => r.json());
  record(
    "message monitor uses recorded activity and shows the actual error",
    messages.source === "recorded_activity" &&
      messages.items.some(
        (m: any) => m.id === job.id && m.last_error.code === "NO_TRANSCRIPT",
      ),
  );
  record(
    "message monitor never returns credential configuration",
    !JSON.stringify(messages).includes("llm_config") &&
      !JSON.stringify(messages).includes("ciphertext"),
  );
  record(
    "message monitor rejects unknown filters",
    (await fetch(base + "/api/workspace/messages?filter=wrong")).status === 400,
  );
  record(
    "credential material never enters workspace read models",
    !JSON.stringify(d).includes("llm_config") &&
      !JSON.stringify(d).includes("ciphertext"),
  );
  record(
    "missing transcript retry is blocked through gateway",
    (await post(`/api/workspace/jobs/${job.id}/retry`, {})).status === 409,
  );
  record(
    "forged gateway header from browser is not trusted",
    (
      await post(
        `/api/workspace/jobs/${job.id}/retry`,
        {},
        { "x-lab-gateway": process.env.LAB_TEST_TOKEN || "local-lab-only" },
      )
    ).status === 403,
  );
  record(
    "cross-origin retry denied at public gateway",
    (
      await post(
        `/api/workspace/jobs/${job.id}/retry`,
        {},
        { "x-lab-action": "1", origin: "https://example.org" },
      )
    ).status === 403,
  );
  const reuse = await post("/api/workspace/runs", {
    request_id: requestId,
    case_id: "F3",
    youtube_url: d.youtube_url,
    max_real_calls: 1,
    options: { language: "vi", length: "short" },
  });
  record(
    "repeating request ID returns the existing run",
    reuse.status === 200 && reuse.body.run_id === id && reuse.body.reused,
  );
  record(
    "request recovery resolves persisted run",
    (
      await fetch(base + "/api/workspace/requests/" + requestId).then((r) =>
        r.json(),
      )
    ).run_id === id,
  );
  record(
    "invalid YouTube input rejected before execution",
    (
      await post("/api/workspace/runs", {
        request_id: randomUUID(),
        case_id: "CUSTOM",
        youtube_url: "https://youtube.com.evil.org/watch?v=JnfBXjWm7hc",
        execution_mode: "QUEUE",
        max_real_calls: 1,
      })
    ).status === 400,
  );
  record(
    "no new job or AI invocation on duplicate/read/denied retry",
    Number(
      (await pool.query("SELECT count(*) FROM jobs WHERE test_run_id=$1", [id]))
        .rows[0].count,
    ) === 1 &&
      Number(
        (
          await pool.query(
            "SELECT count(*) FROM llm_invocations WHERE job_id=$1",
            [job.id],
          )
        ).rows[0].count,
      ) === 0,
  );
} catch (e) {
  record(e instanceof Error ? e.message : String(e), false);
} finally {
  if (jobId) await pool.query("DELETE FROM jobs WHERE id=$1", [jobId]);
  await pool.query("DELETE FROM videos WHERE id=$1", [video]);
  await pool.query("DELETE FROM workspace_runs WHERE id=$1", [id]);
  await pool.query("DELETE FROM lab_runs WHERE run_id=$1", [id]);
  await pool.end();
}
await mkdir("test-results/workspace", { recursive: true });
const result = {
  status: checks.length && checks.every((c) => c.passed) ? "PASS" : "FAIL",
  created_at: new Date().toISOString(),
  scope: "Isolated read-model fixture, no broker publication or AI generation",
  checks,
  actual_provider_calls: 0,
};
await writeFile(
  "test-results/workspace/api.json",
  JSON.stringify(result, null, 2),
);
console.log(JSON.stringify(result));
if (result.status !== "PASS") process.exitCode = 1;
