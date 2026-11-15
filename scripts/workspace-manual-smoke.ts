import "dotenv/config";
import { chromium, Page } from "playwright";
import { mkdir, writeFile } from "node:fs/promises";
import { until, requireRealRun } from "../tests/helpers/lab.js";
requireRealRun();
const base = process.env.API_URL || "http://127.0.0.1:3000",
  dir = "test-results/workspace";
await mkdir(dir, { recursive: true });
const checks: { name: string; passed: boolean }[] = [],
  runs: any[] = [],
  issues: string[] = [];
const record = (name: string, passed: boolean) => checks.push({ name, passed });
const browser = await chromium.launch();
const state = () => fetch(base + "/api/workspace/state").then((r) => r.json()),
  read = (id: string) =>
    fetch(base + "/api/workspace/runs/" + id).then((r) => r.json());
const idFromPage = (p: Page) => new URL(p.url()).searchParams.get("run");
async function control(p: Page, service: string, running: boolean) {
  await p.locator(`[data-service="${service}"]`).waitFor();
  await until(
    async () => ({
      disabled: await p.locator(`[data-service="${service}"]`).isDisabled(),
      state: await state(),
    }),
    (x) =>
      !x.disabled &&
      x.state.services.find((s: any) => s.service === service).running !==
        running,
    30000,
  );
  await p.locator(`[data-service="${service}"]`).click();
  await until(
    state,
    (s) =>
      s.services.find((x: any) => x.service === service)?.running === running &&
      !s.actions.some((a: any) => a.status === "RUNNING"),
    60000,
  );
}
async function restore(p: Page) {
  await p.locator("#restore-services:not([disabled])").waitFor();
  await p.locator("#restore-services").click();
  await until(
    state,
    (s) => !s.active && !s.actions.some((a: any) => a.status === "RUNNING"),
    60000,
  );
}
async function send(p: Page) {
  const response = p.waitForResponse(
    (r) =>
      r.request().method() === "POST" &&
      r.url().endsWith("/api/workspace/runs"),
  );
  await p.locator("#submit:not([disabled])").click();
  const r = await response,
    d = await r.json();
  if (!d.run_id) throw Error("No run created: " + d.code);
  await until(
    async () => idFromPage(p),
    (id) => id === d.run_id,
    20000,
  );
  return d.run_id as string;
}
try {
  const p = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  p.on("pageerror", (e) => issues.push(e.message));
  for (const c of ["F1", "F5", "F8"]) {
    await p.goto(base + "/?tab=demo&case=" + c);
    await p.locator("#case option").first().waitFor({ state: "attached" });
    await control(p, "worker-2", false);
    const id = await send(p);
    const held = await until(
      () => read(id),
      (r) => r.jobs[0]?.held,
      600000,
    );
    record(
      c + ": actual worker holds the requested point",
      held.jobs[0].worker === "worker-1" && held.calls === (c === "F1" ? 0 : 1),
    );
    let posts = 0;
    const listener = (r: any) => {
      if (r.method() === "POST") posts++;
    };
    p.on("request", listener);
    await p.reload();
    await p.locator('[data-service="worker-1"]').waitFor();
    record(c + ": refresh never changes services or sends jobs", posts === 0);
    p.off("request", listener);
    await p.screenshot({ path: `${dir}/${c}-held.png`, fullPage: true });
    await control(p, "worker-1", false);
    await new Promise((r) => setTimeout(r, 1700));
    const stopped = await state();
    record(
      c + ": both workers remain stopped until user starts one",
      stopped.services
        .filter((x: any) => x.service.startsWith("worker"))
        .every((x: any) => !x.running),
    );
    record(
      c + ": stopping a worker does not call AI",
      (await read(id)).calls === held.calls,
    );
    await control(p, "worker-2", true);
    const done = await until(
      () => read(id),
      (r) =>
        r.jobs[0]?.status === "DONE" &&
        r.story.some((x: any) => x.text.includes("xác nhận với")),
      600000,
    );
    record(
      c + ": actual redelivery produces the correct real-call count",
      done.calls === (c === "F8" ? 2 : 1) && !!done.jobs[0].summary,
    );
    runs.push(done);
    await restore(p);
  }
  await p.goto(base + "/?tab=demo&case=F6");
  await p.locator("#case option").first().waitFor({ state: "attached" });
  await control(p, "worker-1", false);
  await control(p, "worker-2", false);
  const first = await send(p);
  await until(
    state,
    (s) => s.queues?.find((q: any) => q.name === "summaries")?.ready === 5,
    20000,
  );
  record(
    "F6: five real messages wait while workers are stopped",
    (await read(first)).jobs.length === 5 && (await read(first)).calls === 0,
  );
  await control(p, "rabbitmq", false);
  await p.locator("#count").fill("1");
  const orphan = await send(p);
  const unavailable = await read(orphan);
  record(
    "F6: broker-down request is saved with actual publish error",
    unavailable.jobs.length === 1 &&
      unavailable.jobs[0].published_at === null &&
      !!unavailable.error,
  );
  await control(p, "rabbitmq", true);
  await until(
    state,
    (s) => s.queues?.find((q: any) => q.name === "summaries")?.ready === 5,
    60000,
  );
  record("F6: broker restart preserves all five messages", true);
  await control(p, "worker-1", true);
  await control(p, "worker-2", true);
  const complete = await until(
    () => read(first),
    (r) => r.jobs.every((j: any) => j.status === "DONE"),
    600000,
  );
  record(
    "F6: manually starting workers finishes five real summaries",
    complete.jobs.length === 5 && complete.jobs.every((j: any) => j.summary),
  );
  runs.push(complete, unavailable);
  await p.locator("#marker").selectOption("after_job_commit_before_publish");
  await p.locator("#submit:not([disabled])").click();
  const request = await until(
    async () => new URL(p.url()).searchParams.get("request"),
    (x) => !!x,
    10000,
  );
  const gap = await until(
    () =>
      fetch(base + "/api/workspace/requests/" + request).then((r) => r.json()),
    (r) => !!r.run_id,
    20000,
  );
  await until(
    () => read(gap.run_id),
    (r) => r.jobs[0]?.held,
    30000,
  );
  await control(p, "api", false);
  await new Promise((r) => setTimeout(r, 1700));
  record(
    "F6: API stays stopped without an automated restart",
    (await state()).services.find((s: any) => s.service === "api").running ===
      false,
  );
  await p.reload();
  await p.locator("#video-link").waitFor();
  record(
    "F6: summary UI and history still load with API down",
    (await p.locator("#history-panel").isVisible()) &&
      (await fetch(base + "/")).ok,
  );
  await p.screenshot({ path: `${dir}/F6-api-stopped.png`, fullPage: true });
  await control(p, "api", true);
  await until(
    () => fetch(base + "/health").then((r) => r.status),
    (s) => s === 200,
    60000,
  );
  const after = await read(gap.run_id);
  record(
    "F6: API restart never republishes the persisted orphan",
    after.jobs[0].status === "QUEUED" &&
      !after.jobs[0].published_at &&
      after.jobs[0].attempts === 0 &&
      after.calls === 0,
  );
  runs.push(after);
  await restore(p);
  record("no browser runtime errors", issues.length === 0);
} catch (e) {
  issues.push(e instanceof Error ? e.message : String(e));
  record("manual UI walkthrough completed", false);
} finally {
  const s = await state();
  if (s.active) {
    await fetch(base + "/api/services/all/restore", {
      method: "POST",
      headers: { "content-type": "application/json", "x-lab-action": "1" },
      body: JSON.stringify({ request_id: crypto.randomUUID() }),
    });
    await until(state, (s) => !s.active, 60000).catch(() => {});
  }
  await browser.close();
  const result = {
    status: checks.length && checks.every((c) => c.passed) ? "PASS" : "FAIL",
    created_at: new Date().toISOString(),
    checks,
    issues,
    actual_provider_calls: runs.reduce((n, r) => n + r.calls, 0),
    runs,
  };
  await writeFile(dir + "/manual.json", JSON.stringify(result, null, 2));
  console.log(
    JSON.stringify({
      ...result,
      runs: runs.map((r) => ({ id: r.id, case: r.case_id, calls: r.calls })),
    }),
  );
  if (result.status !== "PASS") process.exitCode = 1;
}
