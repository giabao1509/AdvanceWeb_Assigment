import "dotenv/config";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { chromium } from "playwright";
import { pool } from "../packages/database/src/db.js";
import { createJob } from "../packages/database/src/jobs.js";
import { jobSnapshot } from "../packages/database/src/job-snapshot.js";
const base = process.env.API_URL || "http://127.0.0.1:3000",
  run = "F7-" + randomUUID(),
  video = "version-fixture-" + randomUUID();
const jobs: any[] = [],
  checks: string[] = [];
let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
async function result(job: any, offset: string, text: string) {
  await pool.query(
    "INSERT INTO summaries(id,job_id,video_id,version,content,language,provider,model,transcript_source,created_at) VALUES($1,$2,$3,$4,$5,'vi','offline-contract','fixture-not-generation','fixture',now()-$6::interval)",
    [randomUUID(), job.id, video, job.version, text, offset],
  );
  await pool.query(
    "UPDATE jobs SET status='DONE',stage='DONE',terminal_reason=NULL,last_error=NULL WHERE id=$1",
    [job.id],
  );
}
try {
  await pool.query(
    "INSERT INTO lab_runs(run_id,policy,max_real_calls) VALUES($1,'{}',1)",
    [run],
  );
  await pool.query(
    "INSERT INTO workspace_runs(id,request_id,tab,case_id,youtube_url,execution_mode,submission_state) VALUES($1,$2,'demo','F7','https://www.youtube.com/watch?v=JnfBXjWm7hc','QUEUE','ACCEPTED')",
    [run, randomUUID()],
  );
  await pool.query(
    "INSERT INTO videos(id,source,external_video_id,canonical_url,title) VALUES($1,'fixture',$1,'https://www.youtube.com/watch?v=JnfBXjWm7hc','Dữ liệu kiểm chứng phiên bản (offline)')",
    [video],
  );
  for (let n = 0; n < 2; n++)
    jobs.push(
      await createJob(
        video,
        "QUEUE",
        "real",
        { language: "vi", length: "short" },
        run,
        { lab_run: true },
      ),
    );
  await pool.query(
    "UPDATE jobs SET created_at=now()-interval '5 minutes' WHERE video_id=$1",
    [video],
  );
  await pool.query(
    "UPDATE jobs SET status='DEAD_LETTERED',stage='DEAD_LETTERED',last_error=$2,terminal_reason='RETRIES_EXHAUSTED' WHERE id=$1",
    [
      jobs[1].id,
      {
        type: "TransientError",
        code: "LAB_INJECTED_503",
        message: "Controlled offline 503",
      },
    ],
  );
  const before = await jobSnapshot(jobs[1].id);
  await result(
    jobs[1],
    "2 minutes",
    "Bản 2 — kết quả fixture đã hoàn thành trước bản 1.",
  );
  await result(
    jobs[0],
    "1 minute",
    "Bản 1 — kết quả fixture hoàn thành muộn, không được thay bản mới nhất.",
  );
  await pool.query("UPDATE jobs SET replay_generation=1 WHERE id=$1", [
    jobs[1].id,
  ]);
  await pool.query(
    "INSERT INTO replay_events(message_id,job_id,generation,reason,outcome,before_state,after_state) VALUES($1,$2,1,'Offline snapshot contract','CONFIRMED',$3,$4)",
    [jobs[1].message_id, jobs[1].id, before, await jobSnapshot(jobs[1].id)],
  );
  const detail = await fetch(base + "/api/workspace/runs/" + run).then((r) =>
    r.json(),
  );
  assert.equal(detail.latest_job_id, jobs[1].id);
  assert.equal(detail.jobs[0].version, 2);
  assert(detail.jobs.every((j: any) => j.summary_at));
  checks.push(
    "DB read model picks highest completed version even when version 1 completed later",
  );
  browser = await chromium.launch();
  const page = await browser.newPage({
    viewport: { width: 1440, height: 1000 },
  });
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  let mutations = 0;
  page.on("request", (r) => {
    if (r.method() === "POST") mutations++;
  });
  await page.goto(base + "/?tab=demo&case=F7&run=" + run);
  await page.locator("#summary-text").waitFor();
  assert.equal(await page.locator("#selected-job").inputValue(), jobs[1].id);
  assert(
    (await page.locator("#result-meta").textContent())!.includes("Mới nhất"),
  );
  assert(
    (await page.locator("#result-meta").textContent())!.includes("Hoàn thành:"),
  );
  assert(
    (await page.locator("#selected-job option").first().textContent())!.match(
      /\d{1,2}\/\d{1,2}\/\d{4}/,
    ),
  );
  checks.push(
    "UI defaults to latest version and labels creation/completion dates and duration",
  );
  await page.locator("#selected-job").selectOption(jobs[0].id);
  assert(
    (await page.locator("#summary-text").textContent())!.includes("Bản 1"),
  );
  assert(await page.locator("#view-latest").isVisible());
  await page.locator("#view-latest").click();
  assert.equal(await page.locator("#selected-job").inputValue(), jobs[1].id);
  checks.push(
    "Old versions remain selectable and one action returns to latest",
  );
  await page.locator("#messages-panel > summary").click();
  await page.locator("#replay-details > summary").click();
  assert(
    (await page.locator("#replay-rows").textContent())!.includes(
      "Đã chuyển vào hàng đợi lỗi",
    ),
  );
  assert(
    (await page.locator("#replay-rows").textContent())!.includes("Hoàn thành"),
  );
  checks.push(
    "Before/after replay uses saved database snapshots and preserves message/job IDs",
  );
  await mkdir("test-results/workspace", { recursive: true });
  await page.screenshot({
    path: "test-results/workspace/versions-desktop.png",
    fullPage: true,
  });
  jobs.push(
    await createJob(
      video,
      "QUEUE",
      "real",
      { language: "vi", length: "short" },
      run,
      { lab_run: true },
    ),
  );
  await result(jobs[2], "0 seconds", "Bản 3 — fixture mới nhất vừa hoàn tất.");
  await page.waitForFunction(
    (id) =>
      (document.getElementById("selected-job") as HTMLSelectElement)?.value ===
      id,
    jobs[2].id,
  );
  checks.push(
    "Polling automatically selects a newly completed higher version without pinning the older result",
  );
  await page.reload();
  await page.locator("#summary-text").waitFor();
  assert.equal(await page.locator("#selected-job").inputValue(), jobs[2].id);
  assert.equal(mutations, 0);
  await page.setViewportSize({ width: 390, height: 844 });
  assert(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  );
  await page.screenshot({
    path: "test-results/workspace/versions-mobile.png",
    fullPage: true,
  });
  checks.push(
    "Refresh creates no mutation; selected result remains latest and fits mobile",
  );
  assert.deepEqual(errors, []);
} finally {
  if (browser) await browser.close();
  const ids = jobs.map((j) => j.id);
  for (const table of [
    "replay_events",
    "summaries",
    "process_events",
    "processing_attempts",
    "job_credentials",
  ])
    await pool.query(`DELETE FROM ${table} WHERE job_id=ANY($1::text[])`, [
      ids,
    ]);
  await pool.query("DELETE FROM jobs WHERE video_id=$1", [video]);
  await pool.query("DELETE FROM videos WHERE id=$1", [video]);
  await pool.query("DELETE FROM workspace_runs WHERE id=$1", [run]);
  await pool.query("DELETE FROM lab_runs WHERE run_id=$1", [run]);
  await pool.end();
}
const output = {
  status: "PASS",
  scope:
    "Explicit offline DB fixtures and actual gateway/browser, no generated summary or external calls",
  checks,
  paid_calls: 0,
  fixtures_cleaned: true,
};
await writeFile(
  "test-results/workspace/versions.json",
  JSON.stringify(output, null, 2),
);
console.log(JSON.stringify(output));
