import "dotenv/config";
import { chromium } from "playwright";
import { mkdir, writeFile } from "node:fs/promises";
import { until, requireRealRun } from "../tests/helpers/lab.js";
requireRealRun();
const base = process.env.API_URL || "http://127.0.0.1:3000",
  dir = "test-results/workspace";
await mkdir(dir, { recursive: true });
const chosen = process.argv.slice(2).filter((x) => x !== "--allow-paid"),
  cases = chosen.length
    ? chosen
    : ["CUSTOM", "H0", "F2", "F3", "F4", "B0", "F7", "H1"];
const checks: { name: string; passed: boolean }[] = [],
  results: any[] = [],
  issues: string[] = [];
const record = (name: string, passed: boolean) => checks.push({ name, passed });
const b = await chromium.launch();
async function run(id: string) {
  return fetch(base + "/api/workspace/runs/" + id).then((r) => r.json());
}
try {
  const p = await b.newPage({ viewport: { width: 1440, height: 1000 } });
  p.on("pageerror", (e) => issues.push(e.message));
  for (const c of cases) {
    await p.goto(c === "CUSTOM" ? base : base + "/?tab=demo");
    await p.locator("#case option").first().waitFor({ state: "attached" });
    if (c !== "CUSTOM") await p.locator("#case").selectOption(c);
    if (c === "CUSTOM")
      await p
        .locator("#youtube-url")
        .fill("https://www.youtube.com/watch?v=JnfBXjWm7hc");
    const start = p.waitForResponse(
      (r) =>
        r.request().method() === "POST" &&
        r.url().endsWith("/api/workspace/runs"),
    );
    await p.locator("#submit").click();
    const response = await start,
      accepted = await response.json();
    if (!accepted.run_id)
      throw Error(c + ": submission rejected " + accepted.code);
    const id = accepted.run_id;
    await p.waitForURL((u) => u.searchParams.get("run") === id);
    let mutations = 0;
    const listener = (r: any) => {
      if (r.method() === "POST") mutations++;
    };
    p.on("request", listener);
    await p.reload();
    await p.locator("#video-link").waitFor();
    record(
      c + ": reload reads persisted run without resubmitting",
      mutations === 0,
    );
    let d = await until(
      () => run(id),
      (r) =>
        c === "INVALID_MESSAGE"
          ? r.broker_events?.length > 0
          : r.jobs?.length > 0 &&
            r.jobs.every((j: any) => j.status !== "QUEUED"),
      900000,
    );
    const expectedFailure = c === "F3" || c === "F4" || c === "V9";
    record(
      c + ": actual outcome matches input",
      d.jobs.every(
        (j: any) => j.status === (expectedFailure ? "DEAD_LETTERED" : "DONE"),
      ),
    );
    if (c === "INVALID_MESSAGE")
      record(
        "missing job_id enters DLQ with a real broker audit and zero provider calls",
        d.error?.code === "MISSING_JOB_ID" &&
          d.calls === 0 &&
          d.broker_events.length === 1,
      );
    if (c === "V9")
      record(
        "known V9 fixture fails permanently before provider",
        d.jobs[0].last_error.code === "NO_AUDIO" &&
          d.jobs[0].attempts === 1 &&
          d.calls === 0,
      );
    if (c === "DEADLOCK")
      record(
        "actual SQL deadlock is retried before successful real generation",
        d.jobs[0].attempt_rows[0].error_code === "DB_DEADLOCK" &&
          d.jobs[0].attempts >= 2 &&
          d.calls >= 1,
      );
    if (c === "DUPLICATE") {
      const calls = d.calls;
      await p.locator("#redeliver-job").waitFor();
      await p.locator("#redeliver-job").click();
      d = await until(
        () => run(id),
        (r) =>
          r.jobs[0].attempt_rows.some((a: any) => a.result === "DUPLICATE"),
        30000,
      );
      record(
        "manual duplicate delivery makes no additional provider call or summary",
        d.calls === calls && d.jobs.length === 1 && !!d.jobs[0].summary,
      );
    }
    if (c === "F3") {
      record(
        "F3: genuine missing captions never report missing audio",
        d.youtube_url.includes("aqz-KE-bpKQ") &&
          d.jobs[0].last_error.code === "NO_TRANSCRIPT" &&
          d.jobs[0].attempts === 1 &&
          d.calls === 0,
      );
      const denied = await fetch(
        base + `/api/workspace/jobs/${d.jobs[0].id}/retry`,
        {
          method: "POST",
          headers: { "content-type": "application/json", "x-lab-action": "1" },
          body: "{}",
        },
      );
      record(
        "permanent transcript failure cannot be retried",
        denied.status === 409,
      );
    }
    if (c === "F4") {
      record(
        "F4: four labelled failures do not call AI",
        d.jobs[0].attempts === 4 && d.calls === 0,
      );
      await p.locator("#clear-fault").waitFor();
      await p.locator("#clear-fault").click();
      await p.locator("#retry-job").waitFor();
      const cleared = await run(id);
      record(
        "clearing the injected fault does not replay automatically",
        cleared.jobs[0].status === "DEAD_LETTERED" && cleared.calls === 0,
      );
      await p.locator("#retry-job").click();
      d = await until(
        () => run(id),
        (r) => r.jobs[0]?.status === "DONE",
        600000,
      );
      record("retry is a separate user action using real AI", d.calls === 1);
    }
    if (c === "F2")
      record(
        "F2: two injected faults then a real provider call",
        d.jobs[0].attempts === 3 && d.calls === 1,
      );
    if (c === "H1")
      record(
        "H1: all twenty actual requests complete",
        d.jobs.length === 20 &&
          d.calls >= 20 &&
          d.jobs.every((j: any) => !!j.summary),
      );
    if (c === "F7")
      record(
        "F7: both real summaries retained and newest displayed",
        d.jobs.length === 2 && d.calls === 2 && d.jobs[0].version === 2,
      );
    if (c === "CUSTOM") await p.locator("#demo-tab").click();
    await p.locator("#history-panel > summary").click();
    await p.locator("#refresh").click();
    if (c === "CUSTOM")
      await p.locator(`#history [data-run-id="${id}"]`).click();
    await p.waitForFunction(
      (url) =>
        (document.getElementById("video-link") as HTMLAnchorElement)?.href ===
        url,
      d.youtube_url,
    );
    record(
      c + ": YouTube link is visible beside result",
      (await p.locator("#video-link").textContent()) === d.youtube_url,
    );
    await p
      .locator(`#history [data-run-id="${id}"]`)
      .waitFor({ state: "attached" });
    record(
      c + ": automatically present in history",
      (await p.locator(`#history [data-run-id="${id}"]`).count()) === 1,
    );
    await p.screenshot({ path: `${dir}/${c}.png`, fullPage: true });
    results.push({ case_id: c, ...d });
    p.off("request", listener);
    if (!checks.every((x) => x.passed))
      throw Error("Stopped after failed check to avoid additional calls");
  }
  record("no browser runtime errors", issues.length === 0);
} catch (e) {
  issues.push(e instanceof Error ? e.message : String(e));
  record("real workspace walkthrough completed", false);
} finally {
  await b.close();
  const result = {
    status: checks.length && checks.every((c) => c.passed) ? "PASS" : "FAIL",
    created_at: new Date().toISOString(),
    actual_provider_calls: results.reduce((n, r) => n + r.calls, 0),
    checks,
    issues,
    results,
  };
  await writeFile(dir + "/normal.json", JSON.stringify(result, null, 2));
  console.log(
    JSON.stringify({
      ...result,
      results: results.map((r) => ({
        case_id: r.case_id,
        id: r.id,
        calls: r.calls,
      })),
    }),
  );
  if (result.status !== "PASS") process.exitCode = 1;
}
