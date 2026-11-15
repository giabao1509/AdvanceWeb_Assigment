import "dotenv/config";
import { chromium } from "playwright";
import { mkdir, writeFile } from "node:fs/promises";
import { pool } from "../packages/database/src/db.js";
import { requireRealRun, until } from "../tests/helpers/lab.js";
const negativeOnly = process.argv.includes("--negative-only");
if (!negativeOnly) requireRealRun();
const selected = negativeOnly ? ["F3", "NO_TRANSCRIPT"] : ["H0", "F2", "F4"];
const dir = `test-results/real-lab/${negativeOnly ? "negative" : "paid"}`;
await mkdir(dir, { recursive: true });
const base = process.env.API_URL || "http://127.0.0.1:3000";
const checks: { name: string; passed: boolean }[] = [],
  results: any[] = [],
  issues: string[] = [];
const record = (name: string, passed: boolean) => checks.push({ name, passed });
const browser = await chromium.launch({ headless: true });
try {
  const page = await browser.newPage({
    viewport: { width: 1440, height: 1000 },
  });
  page.on("pageerror", (e) => issues.push(e.message));
  for (const caseId of selected) {
    await page.goto(base + "/dashboard");
    await page.locator("#run-all:not([disabled])").waitFor();
    await page.locator("#settings-menu > summary").click();
    await page.locator("#lab-call-budget").fill("1");
    await page.locator(`[data-case-id="${caseId}"]`).click();
    const pending = page.waitForResponse(
      (r) =>
        r.request().method() === "POST" &&
        r.url().endsWith("/api/lab/executions"),
    );
    await page.locator("#run-case:not([disabled])").click();
    const response = await pending,
      accepted = await response.json();
    if (response.status() !== 202)
      throw new Error(`Start ${caseId} rejected: ${accepted.code}`);
    await page.waitForURL(/execution=/);
    let mutations = 0;
    page.on("request", (r) => {
      if (r.method() === "POST" && r.url().endsWith("/api/lab/executions"))
        mutations++;
    });
    await page.reload();
    await page.locator("#execution").waitFor({ state: "visible" });
    record(
      `${caseId}: refresh restores same execution without resubmitting`,
      new URL(page.url()).searchParams.get("execution") === accepted.id &&
        mutations === 0,
    );
    const finished = await until(
      () =>
        fetch(`${base}/api/lab/executions/${accepted.id}`).then((r) =>
          r.json(),
        ),
      (r) => r.status !== "RUNNING",
      600000,
    );
    results.push(finished);
    record(
      `${caseId}: real runner assertions pass`,
      finished.status === "PASS" &&
        finished.results.length === 1 &&
        finished.results[0].assertions.every((a: any) => a.passed),
    );
    const calls = (
      await pool.query(
        "SELECT i.provider,i.model,i.outcome,i.http_status,i.input_tokens,i.output_tokens,i.provider_request_id FROM llm_invocations i JOIN jobs j ON j.id=i.job_id JOIN lab_runs r ON r.run_id=j.test_run_id WHERE r.execution_id=$1 ORDER BY i.id",
        [accepted.id],
      )
    ).rows;
    finished.provider_calls = calls;
    record(
      `${caseId}: actual provider call count matches scope`,
      negativeOnly
        ? calls.length === 0
        : calls.length === 1 &&
            calls[0].outcome === "SUCCEEDED" &&
            calls[0].http_status === 200,
    );
    const modes = (
      await pool.query(
        "SELECT DISTINCT provider_mode FROM jobs WHERE test_run_id=ANY($1::text[])",
        [finished.results.map((r: any) => r.run_id)],
      )
    ).rows;
    record(
      `${caseId}: no new mock jobs`,
      modes.length === 1 && modes[0].provider_mode === "real",
    );
    await page.waitForFunction(
      (status) =>
        document.getElementById("execution-status")?.textContent === status,
      finished.status === "PASS"
        ? "\u0110\u00fang nh\u01b0 mong \u0111\u1ee3i"
        : "Kh\u00e1c mong \u0111\u1ee3i",
    );
    await page.screenshot({ path: `${dir}/${caseId}.png`, fullPage: true });
    if (finished.status !== "PASS")
      throw new Error(
        `Stopped after ${caseId} failed; no further paid cases started.`,
      );
  }
  await until(
    () => fetch(base + "/api/evidence/overview").then((r) => r.json()),
    (r) =>
      r.queues?.every(
        (q: any) =>
          q.unacked === 0 && (q.name === "summaries.dlq" || q.ready === 0),
      ),
    15000,
  );
  await page.locator("#all-messages").click();
  await page.locator("#cleanup:not([disabled])").waitFor();
  const clearing = page.waitForResponse(
    (r) =>
      r.request().method() === "POST" && r.url().endsWith("/api/lab/cleanup"),
  );
  await page.locator("#cleanup").click();
  const cleaned = await clearing;
  record("cleanup succeeds after testing", cleaned.ok());
  await page.locator("#message-empty").waitFor({ state: "visible" });
  const queues = await until(
    () => fetch(base + "/api/evidence/overview").then((r) => r.json()),
    (r) => r.queues?.every((q: any) => q.ready === 0 && q.unacked === 0),
    15000,
  );
  record("all broker queues empty", queues.queues.length === 5);
  await page.screenshot({ path: `${dir}/clean.png`, fullPage: true });
  record("browser has no runtime errors", issues.length === 0);
} catch (e) {
  issues.push(e instanceof Error ? e.message : String(e));
  record("smoke completed", false);
} finally {
  await browser.close();
  await pool.end();
  const summary = {
    status:
      checks.length > 0 && checks.every((c) => c.passed) ? "PASS" : "FAIL",
    created_at: new Date().toISOString(),
    scope: negativeOnly
      ? "real pipeline with injected permanent inputs, zero generation"
      : "real provider calls from UI, H0/F2/F4, one-call budget per execution",
    actual_provider_calls: results.reduce(
      (n, r) => n + (r.provider_calls?.length || 0),
      0,
    ),
    checks,
    issues,
    results,
  };
  await writeFile(`${dir}/result.json`, JSON.stringify(summary, null, 2));
  console.log(
    JSON.stringify({
      status: summary.status,
      actual_provider_calls: summary.actual_provider_calls,
      checks,
      issues,
    }),
  );
  if (summary.status !== "PASS") process.exitCode = 1;
}
