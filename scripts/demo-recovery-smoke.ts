import "dotenv/config";
import { chromium } from "playwright";
import { mkdir, writeFile } from "node:fs/promises";
import { until } from "../tests/helpers/lab.js";
const base = process.env.API_URL || "http://127.0.0.1:3000",
  dir = "test-results/demo-ui";
await mkdir(dir, { recursive: true });
const checks: { name: string; passed: boolean }[] = [],
  issues: string[] = [];
const record = (name: string, passed: boolean) => checks.push({ name, passed });
const browser = await chromium.launch();
let id: string | undefined,
  steps = 0,
  automatic = 0;
const state = () => fetch(base + "/api/lab/state").then((r) => r.json());
try {
  const p = await browser.newPage({ viewport: { width: 390, height: 844 } });
  p.on("pageerror", (e) => issues.push(e.message));
  p.on("request", (r) => {
    if (r.method() === "POST" && r.url().endsWith("/step")) steps++;
    if (r.method() === "POST" && r.url().endsWith("/api/lab/executions"))
      automatic++;
  });
  await p.goto(base + "/dashboard");
  await p.locator('[data-mobile-tab="cases"]').click();
  await p.locator('[data-case-id="F1"]').click();
  await p.locator("#start-demo:not([disabled])").waitFor();
  record(
    "selecting a demo on mobile opens its instructions and controls",
    await p.locator("#start-demo").isVisible(),
  );
  await p.locator('[data-mobile-tab="messages"]').click();
  await p.locator("#settings-menu > summary").click();
  await p.locator("#lab-call-budget").fill("1");
  await p.locator("#settings-menu > summary").click();
  await p.locator('[data-mobile-tab="detail"]').click();
  const starting = p.waitForResponse(
    (r) => r.request().method() === "POST" && r.url().endsWith("/api/demos"),
  );
  await p.locator("#start-demo").click();
  const created = await (await starting).json();
  id = created.id;
  if (!id) throw Error("Demo did not start");
  await p.locator("#demo-next:not([disabled])").waitFor();
  await p.screenshot({ path: dir + "/manual-mobile.png", fullPage: true });
  await p.reload();
  await p.locator("#resume-demo").click();
  await p.locator("#demo-next:not([disabled])").waitFor();
  record(
    "reload retains the same waiting step and exact real-call limit",
    (await p.locator("#lab-call-budget").inputValue()) === "1" &&
      (await state()).demo.step === 0,
  );
  const restoring = p.waitForResponse(
    (r) =>
      r.request().method() === "POST" &&
      r.url().endsWith(`/api/demos/${id}/restore`),
  );
  await p.locator("#restore-demo").click();
  record(
    "restore button submits a distinct infrastructure action",
    (await restoring).status() === 202,
  );
  const done = await until(
    state,
    (s) => s.demo?.id === id && s.demo.status === "STOPPED",
    60000,
  );
  record(
    "restoration leaves the demo stopped without advancing",
    done.demo.step === 0 && done.active === null,
  );
  record(
    "no demo step or automatic test was called",
    steps === 0 && automatic === 0,
  );
  const messages = await fetch(
    base + `/api/monitor/messages?run_id=${created.run_id}&include_archived=1`,
  ).then((r) => r.json());
  record("no job or paid call was created", messages.total === 0);
  await p.locator("#start-demo:not([disabled])").waitFor();
  await p.screenshot({ path: dir + "/restored-mobile.png", fullPage: true });
  record(
    "mobile has no horizontal overflow",
    await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
  );
  record("no browser errors", issues.length === 0);
} catch (e) {
  issues.push(e instanceof Error ? e.message : String(e));
  record("mobile recovery walkthrough completed", false);
} finally {
  if (id) {
    const s = await state();
    if (s.active?.id === id) {
      await fetch(`${base}/api/demos/${id}/restore`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-lab-action": "1" },
        body: "{}",
      });
      await until(state, (r) => r.demo?.status === "STOPPED", 60000).catch(
        () => {},
      );
    }
  }
  await browser.close();
  const result = {
    status: checks.length && checks.every((c) => c.passed) ? "PASS" : "FAIL",
    created_at: new Date().toISOString(),
    scope:
      "Mobile manual controls, persisted configuration and explicit restore; no step executed and no generation",
    actual_provider_calls: 0,
    checks,
    issues,
  };
  await writeFile(dir + "/recovery.json", JSON.stringify(result, null, 2));
  console.log(JSON.stringify(result));
  if (result.status !== "PASS") process.exitCode = 1;
}
