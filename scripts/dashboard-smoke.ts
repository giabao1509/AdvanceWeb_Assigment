import "dotenv/config";
import { chromium } from "playwright";
import { mkdir, writeFile } from "node:fs/promises";
import { pool } from "../packages/database/src/db.js";
import { requireRealRun, until } from "../tests/helpers/lab.js";
requireRealRun();
const base = process.env.API_URL || "http://127.0.0.1:3000";
const checks: { name: string; passed: boolean }[] = [];
const issues: string[] = [];
const record = (name: string, passed: boolean) => checks.push({ name, passed });
async function action(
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
const browser = await chromium.launch({ headless: true });
try {
  await mkdir("test-results/dashboard", { recursive: true });
  const realBefore = (
    await pool.query(
      "SELECT id,status,(SELECT count(*)::int FROM summaries s WHERE s.job_id=j.id) AS summary_count FROM jobs j WHERE provider_mode='real' ORDER BY id",
    )
  ).rows;
  const jobsBefore = Number(
    (await pool.query("SELECT count(*) FROM jobs")).rows[0].count,
  );
  const runsBefore = (
    await fetch(base + "/api/evidence/runs").then((r) => r.json())
  ).length;
  record(
    "actions require the local lab header",
    (await action("/api/lab/executions", { case_id: "H0" }, {})).status === 403,
  );
  record(
    "cross-origin action rejected",
    (
      await action(
        "/api/lab/executions",
        { case_id: "H0" },
        { "x-lab-action": "1", origin: "https://example.org" },
      )
    ).status === 403,
  );
  record(
    "arbitrary case/command rejected",
    (await action("/api/lab/executions", { case_id: "echo injected" }))
      .status === 400,
  );
  record(
    "infrastructure demos cannot run through automatic endpoint",
    (await action("/api/lab/executions", { case_id: "F8" })).status === 400,
  );
  const page = await browser.newPage({
    viewport: { width: 1440, height: 1000 },
  });
  page.on("pageerror", (e) => issues.push(e.message));
  let submissions = 0;
  page.on("request", (r) => {
    if (r.method() === "POST" && r.url().endsWith("/api/lab/executions"))
      submissions++;
  });
  await page.goto(base + "/dashboard");
  await page.locator("#run-all:not([disabled])").waitFor();
  record(
    "technical tables collapsed by default",
    !(await page
      .locator("#advanced")
      .evaluate((n) => (n as HTMLDetailsElement).open)),
  );
  record(
    "single-case selector collapsed by default",
    !(await page
      .locator("#individual-cases")
      .evaluate((n) => (n as HTMLDetailsElement).open)),
  );
  const accepted = page.waitForResponse(
    (r) =>
      r.request().method() === "POST" &&
      r.url().endsWith("/api/lab/executions"),
  );
  await page.locator("#run-all").click();
  const response = await accepted,
    execution = await response.json();
  record(
    "run all starts from the UI",
    response.status() === 202 && execution.case_ids.length === 8,
  );
  record(
    "another start is rejected while running",
    (await action("/api/lab/executions", { case_id: "H0" })).status === 409,
  );
  record(
    "cleanup rejected while a test is running",
    (await action("/api/lab/cleanup", {})).status === 409,
  );
  record(
    "real submission blocked during tests without calling provider",
    (
      await action("/youtube/summaries", {
        url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
      })
    ).status === 409,
  );
  await page.waitForURL(/execution=/);
  await page.reload();
  await page.locator("#execution").waitFor({ state: "visible" });
  record(
    "reload restores the same execution",
    new URL(page.url()).searchParams.get("execution") === execution.id &&
      submissions === 1,
  );
  const finished = await until(
    () =>
      fetch(`${base}/api/lab/executions/${execution.id}`).then((r) => r.json()),
    (x) => x.status !== "RUNNING",
    1800000,
  );
  if (finished.status !== "PASS") {
    await writeFile(
      "test-results/dashboard/failed-execution.json",
      JSON.stringify(finished, null, 2),
    );
    throw new Error(
      finished.message ||
        "Real suite failed; evidence retained, no additional cases started.",
    );
  }
  record(
    "all eight cases finish with recorded assertions",
    finished.status === "PASS" &&
      finished.results.length === 8 &&
      finished.results.every(
        (r: any) =>
          r.assertions.length > 0 && r.assertions.every((a: any) => a.passed),
      ),
  );
  const f2 = finished.results.find((r: any) => r.case_id === "F2");
  record(
    "F2 uses slide sequence 429,429,200",
    JSON.stringify(f2?.expected?.faults) === "[429,429,200]",
  );
  const f3 = finished.results.find((r: any) => r.case_id === "F3");
  const permanent = (
    await pool.query("SELECT status FROM jobs WHERE id=ANY($1::text[])", [
      f3.evidence.job_ids,
    ])
  ).rows;
  record(
    "test PASS is separate from permanent business failure",
    f3.status === "PASS" &&
      permanent.every((j) => j.status === "DEAD_LETTERED"),
  );
  await page.locator("#execution-status").filter({ hasText: "Đạt" }).waitFor();
  await page.locator("#activity details").first().locator("summary").click();
  const openedJob = await page
    .locator("#activity details[open]")
    .first()
    .getAttribute("data-job-id");
  const updateBefore = await page.locator("#updated").textContent();
  await page.waitForFunction(
    (previous) => document.getElementById("updated")?.textContent !== previous,
    updateBefore,
  );
  record(
    "live polling keeps expanded activity readable",
    !!openedJob &&
      (await page
        .locator(`#activity details[data-job-id="${openedJob}"]`)
        .evaluate((n) => (n as HTMLDetailsElement).open)),
  );
  await page.locator("#execution-results button").first().click();
  await page.locator("#timeline .attempt").first().waitFor();
  record(
    "results open real attempts and artifacts",
    (await page.locator("#artifacts a").count()) === 2,
  );
  await page.screenshot({
    path: "test-results/dashboard/completed-desktop.png",
    fullPage: true,
  });
  await page.locator("#individual-cases > summary").click();
  await page.locator("#variants > summary").click();
  const variantResponse = page.waitForResponse(
    (r) =>
      r.request().method() === "POST" &&
      r.url().endsWith("/api/lab/executions"),
  );
  await page.locator('[data-run-case="F2_MIXED"]').click();
  const variant = await (await variantResponse).json();
  const variantDone = await until(
    () =>
      fetch(`${base}/api/lab/executions/${variant.id}`).then((r) => r.json()),
    (x) => x.status !== "RUNNING",
    600000,
  );
  record(
    "individual variant works through UI",
    variantDone.status === "PASS" &&
      JSON.stringify(variantDone.results[0].expected.faults) ===
        "[429,503,200]",
  );
  await page.waitForFunction(
    () => !(document.getElementById("cleanup") as HTMLButtonElement).disabled,
  );
  // Wait for RabbitMQ management sampling to catch up after the last delivery.
  await until(
    () => fetch(base + "/api/evidence/overview").then((r) => r.json()),
    (x) =>
      x.queues?.every(
        (q: any) =>
          q.unacked === 0 && (q.name === "summaries.dlq" || q.ready === 0),
      ),
    15000,
  );
  const cleanupResponse = page.waitForResponse(
    (r) =>
      r.request().method() === "POST" && r.url().endsWith("/api/lab/cleanup"),
  );
  await page.locator("#cleanup").click();
  const cleanup = await cleanupResponse,
    cleared = await cleanup.json();
  record(
    "cleanup button removes old messages",
    cleanup.ok() && cleared.removed_messages > 0 && cleared.archived_jobs > 0,
  );
  await page.locator("#activity .empty").waitFor();
  record(
    "monitor is clean for next test",
    (await page.locator("#activity").innerText()).includes(
      "Chưa có hoạt động mới",
    ),
  );
  await page.reload();
  await page.locator("#run-all:not([disabled])").waitFor();
  record(
    "reload after cleanup stays clean",
    !(await page.locator("#execution").isVisible()) && submissions === 2,
  );
  const queueAfter = await until(
    () => fetch(base + "/api/evidence/overview").then((r) => r.json()),
    (x) => x.queues?.every((q: any) => q.ready === 0 && q.unacked === 0),
    15000,
  );
  record(
    "all real broker queues and DLQ empty",
    queueAfter.queues.length === 5 &&
      queueAfter.queues.every((q: any) => q.ready === 0 && q.unacked === 0),
  );
  await page.waitForFunction(
    () =>
      [...document.querySelectorAll("#metrics strong")].length === 4 &&
      [...document.querySelectorAll("#metrics strong")].every(
        (n) => n.textContent === "0",
      ),
  );
  const realAfter = (
    await pool.query(
      "SELECT id,status,(SELECT count(*)::int FROM summaries s WHERE s.job_id=j.id) AS summary_count FROM jobs j WHERE provider_mode='real' ORDER BY id",
    )
  ).rows;
  record(
    "cleanup preserves real jobs and summaries",
    realBefore.every((before) =>
      realAfter.some(
        (after) => JSON.stringify(before) === JSON.stringify(after),
      ),
    ),
  );
  record(
    "cleanup keeps historical jobs",
    Number((await pool.query("SELECT count(*) FROM jobs")).rows[0].count) >
      jobsBefore,
  );
  record(
    "cleanup keeps test evidence",
    (await fetch(base + "/api/evidence/runs").then((r) => r.json())).length >=
      runsBefore + 9,
  );
  record(
    "archived jobs available in audit history",
    (
      await fetch(
        base + "/api/evidence/messages?state=all&include_archived=1",
      ).then((r) => r.json())
    ).total > 0,
  );
  await page.screenshot({
    path: "test-results/dashboard/clean-desktop.png",
    fullPage: true,
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.reload();
  await page.locator("#run-all:not([disabled])").waitFor();
  record(
    "dashboard fits mobile viewport",
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  );
  await page.screenshot({
    path: "test-results/dashboard/clean-mobile.png",
    fullPage: true,
  });
  record("no browser runtime errors", issues.length === 0);
  await writeFile(
    "test-results/dashboard/execution.json",
    JSON.stringify(finished, null, 2),
  );
  await writeFile(
    "test-results/dashboard/cleanup.json",
    JSON.stringify({ cleared, queues_after: queueAfter.queues }, null, 2),
  );
} catch (e) {
  issues.push(e instanceof Error ? e.message : String(e));
  record("dashboard smoke completed", false);
} finally {
  await browser.close();
  await pool.end();
  const result = {
    status:
      checks.length > 0 && checks.every((x) => x.passed) ? "PASS" : "FAIL",
    created_at: new Date().toISOString(),
    checks,
    issues,
  };
  await writeFile(
    "test-results/dashboard/result.json",
    JSON.stringify(result, null, 2),
  );
  console.log(JSON.stringify(result));
  if (result.status !== "PASS") process.exitCode = 1;
}
