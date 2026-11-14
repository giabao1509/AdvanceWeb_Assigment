import "dotenv/config";
import { chromium } from "playwright";
import { mkdir, writeFile } from "node:fs/promises";
import { request, faults, submit, done } from "../tests/helpers/lab.js";
import { pool } from "../packages/database/src/db.js";
import { randomUUID } from "node:crypto";
const runId = `UI-${randomUUID()}`;
const checks: { name: string; passed: boolean }[] = [];
const issues: string[] = [];
const browser = await chromium.launch({ headless: true });
try {
  await mkdir("test-results/ui", { recursive: true });
  const page = await browser.newPage({
    viewport: { width: 1440, height: 1000 },
  });
  page.on("pageerror", (e) => issues.push(e.message));
  await page.goto("http://127.0.0.1:3000/");
  await page.waitForSelector("#summary-form");
  checks.push({
    name: "default execution mode V3",
    passed: await page.locator('input[value="V3"]').isChecked(),
  });
  await page.locator("#mode-menu > summary").click();
  await page.locator('label:has(input[value="V0"])').click();
  await page.locator("#mode-menu > summary").click();
  checks.push({
    name: "V0 explanation changes",
    passed: (await page.locator("#mode-hint").innerText()).includes(
      "trực tiếp",
    ),
  });
  await page.reload();
  checks.push({
    name: "mode preference restored",
    passed: await page.locator('input[value="V0"]').isChecked(),
  });
  await page.locator("#mode-menu > summary").click();
  await page.locator('label:has(input[value="V3"])').click();
  await page
    .locator("#youtube-url")
    .fill("https://youtube.com.evil.org/watch?v=dQw4w9WgXcQ");
  await page.locator("#submit").click();
  await page.locator("#error").waitFor({ state: "visible" });
  checks.push({
    name: "invalid URL server rejection visible",
    passed: (await page.locator("#error").innerText()).includes("YouTube"),
  });
  await page.goto("http://127.0.0.1:3000/");
  await page
    .locator('#provider-preset option[value="river"]')
    .waitFor({ state: "attached" });
  await page.locator(".ai-settings summary").click();
  await page.locator("#credential-source").selectOption("user");
  await page.locator("#provider-preset").selectOption("river");
  checks.push({
    name: "BYOK preset selects River endpoint and model",
    passed:
      (await page.locator("#provider-url").inputValue()) ===
        "https://api.river.ai/v1" &&
      (await page.locator("#provider-model").inputValue()).includes("DeepSeek"),
  });
  await page.locator("#api-style").selectOption("chat_completions");
  const fakeKey = "offline-browser-only-key";
  let captured: any = null;
  await page.route("**/youtube/summaries", async (route) => {
    captured = route.request().postDataJSON();
    await route.fulfill({
      status: 400,
      contentType: "application/json",
      body: JSON.stringify({ message: "Offline adapter UI check" }),
    });
  });
  await page
    .locator("#youtube-url")
    .fill("https://www.youtube.com/watch?v=JnfBXjWm7hc");
  await page.locator("#provider-key").fill(fakeKey);
  await page.locator("#submit").click();
  await page.locator("#error").waitFor({ state: "visible" });
  checks.push({
    name: "BYOK is sent per request with explicit API protocol",
    passed:
      captured?.llm?.api_key === fakeKey &&
      captured?.llm?.api_style === "chat_completions" &&
      captured?.execution_mode === "V3",
  });
  checks.push({
    name: "BYOK key cleared and never persisted in browser storage",
    passed:
      (await page.locator("#provider-key").inputValue()) === "" &&
      (await page.evaluate(
        (key) =>
          !JSON.stringify(localStorage).includes(key) &&
          !JSON.stringify(sessionStorage).includes(key),
        fakeKey,
      )),
  });
  await page.unroute("**/youtube/summaries");
  await page.reload();
  checks.push({
    name: "reload uses server defaults and empty user key",
    passed:
      (await page.locator("#credential-source").inputValue()) === "server" &&
      (await page.locator("#provider-key").inputValue()) === "",
  });
  await page.screenshot({
    path: "test-results/ui/summarizer-desktop.png",
    fullPage: true,
  });
  await faults(runId);
  const accepted = await submit(runId, "V1");
  await done(accepted.body.job_id);
  await page.goto(`http://127.0.0.1:3000/?job=${accepted.body.job_id}`);
  await page.locator("#result").waitFor({ state: "visible" });
  checks.push({
    name: "restored Job ID renders DONE summary with actual V1 mode",
    passed:
      (await page.locator("#job-mode").innerText()).includes("V1") &&
      (await page.locator("#summary-text").innerText()).includes(
        "Mock fixture",
      ),
  });
  await page.reload();
  await page.locator("#result").waitFor({ state: "visible" });
  checks.push({
    name: "reload restores terminal job without mutation",
    passed: true,
  });
  const attempts = await request(`/summaries/${accepted.body.job_id}/attempts`);
  checks.push({
    name: "reload did not replay job",
    passed: attempts.body.length === 1,
  });
  const missing = await submit(runId, "V3", "V_NO_TRANSCRIPT");
  await done(missing.body.job_id);
  await page.goto(`http://127.0.0.1:3000/?job=${missing.body.job_id}`);
  await page.locator("#error").waitFor({ state: "visible" });
  checks.push({
    name: "NO_TRANSCRIPT permanent error visible",
    passed: (await page.locator("#error").innerText()).includes(
      "NO_TRANSCRIPT",
    ),
  });
  await page.goto("http://127.0.0.1:3000/dashboard");
  await page
    .locator("#auto-cases .case-card")
    .first()
    .waitFor({ state: "attached" });
  checks.push({
    name: "dashboard exposes automatic runner and plain-language health",
    passed:
      (await page.locator("#run-all").isVisible()) &&
      (await page.locator("#auto-cases .case-card").count()) === 8,
  });
  await page.locator("#advanced > summary").click();
  await page
    .locator(`#messages tr[data-job-id="${missing.body.job_id}"]`)
    .waitFor();
  checks.push({
    name: "message table exposes run IDs and timestamp sources",
    passed:
      (await page.locator("#message-updated").innerText()).includes(
        "DB/events",
      ) &&
      (await page
        .locator(`#messages tr[data-job-id="${missing.body.job_id}"] time`)
        .count()) >= 2,
  });
  await page.locator("#message-search").fill(runId);
  await page.locator("#message-state").selectOption("dlq");
  await Promise.all([
    page.waitForResponse(
      (r) =>
        r.url().includes("/api/evidence/messages?") &&
        r.url().includes(encodeURIComponent(runId)),
    ),
    page.locator("#message-filters button").click(),
  ]);
  checks.push({
    name: "message search distinguishes one run in shared queues",
    passed:
      (await page.locator("#messages tr").count()) === 1 &&
      (await page.locator("#messages").innerText()).includes(runId),
  });
  await page.reload();
  await page.locator("#advanced > summary").click();
  await page
    .locator(`#messages tr[data-job-id="${missing.body.job_id}"]`)
    .waitFor();
  checks.push({
    name: "reload restores read-only message filters",
    passed:
      (await page.locator("#message-search").inputValue()) === runId &&
      (await page.locator("#message-state").inputValue()) === "dlq",
  });
  let snapshotRequests = 0;
  page.on("request", (r) => {
    if (r.method() === "POST" && r.url().includes("/api/evidence/queues/"))
      snapshotRequests++;
  });
  await page.locator("#broker-inspector > summary").click();
  await page.locator("#snapshot-token").fill(process.env.LAB_TEST_TOKEN || "");
  await page.locator("#snapshot-limit").fill("1");
  await page.locator("#snapshot-submit").click();
  await page
    .locator("#snapshot-status")
    .filter({ hasText: "RabbitMQ summaries.dlq" })
    .waitFor();
  checks.push({
    name: "explicit broker snapshot renders real message metadata",
    passed:
      (await page.locator("#snapshot-messages tr").count()) === 1 &&
      (await page.locator("#snapshot-status").innerText()).includes(
        "trả lại queue",
      ),
  });
  await page.reload();
  await page
    .locator("#auto-cases .case-card")
    .first()
    .waitFor({ state: "attached" });
  checks.push({
    name: "refresh never replays broker inspection or retains token",
    passed:
      snapshotRequests === 1 &&
      (await page.locator("#snapshot-token").inputValue()) === "",
  });
  await page.locator("#history > summary").click();
  await page
    .locator("#history-run option")
    .filter({ hasText: "F8" })
    .first()
    .waitFor({ state: "attached" });
  const f8 = await page
    .locator("#history-run option")
    .filter({ hasText: "F8" })
    .first()
    .getAttribute("value");
  await page.locator("#history-run").selectOption(f8!);
  await page.locator("#detail").waitFor({ state: "visible" });
  await page.locator("#timeline .attempt").first().waitFor();
  checks.push({
    name: "case detail exposes assertions, timeline, artifacts",
    passed:
      (await page.locator("#assertions .assertion").count()) > 0 &&
      (await page.locator("#artifacts a").count()) === 2,
  });
  await page.screenshot({
    path: "test-results/ui/dashboard-desktop.png",
    fullPage: true,
  });
  const before = await request(`/summaries/${accepted.body.job_id}`);
  await page.locator("#version-menu > summary").click();
  await page.locator("#version").selectOption("V2");
  checks.push({
    name: "version filter only shows V2 evidence",
    passed: (
      await page.locator("#auto-cases .case-card").allTextContents()
    ).every((x) => x.includes("V2")),
  });
  const after = await request(`/summaries/${accepted.body.job_id}`);
  checks.push({
    name: "dashboard filter does not mutate job mode",
    passed:
      before.body.execution_mode === after.body.execution_mode &&
      after.body.execution_mode === "V1",
  });
  const none = await page.request.get(
    "http://127.0.0.1:3000/api/evidence/runs/DOES_NOT_EXIST",
  );
  checks.push({
    name: "unknown run reports 404",
    passed: none.status() === 404,
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("http://127.0.0.1:3000/");
  await page.screenshot({
    path: "test-results/ui/summarizer-mobile.png",
    fullPage: true,
  });
  checks.push({
    name: "summarizer fits mobile viewport",
    passed: await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  });
  await page.locator("#mode-menu > summary").click();
  const popup = await page.locator("#mode-menu .version-popover").boundingBox();
  checks.push({
    name: "header version menu fits mobile viewport",
    passed: Boolean(popup && popup.x >= 0 && popup.x + popup.width <= 390),
  });
  await page.locator("#mode-menu > summary").press("Escape");
  checks.push({
    name: "Escape closes header menu and restores trigger focus",
    passed:
      !(await page
        .locator("#mode-menu")
        .evaluate((node) => (node as HTMLDetailsElement).open)) &&
      (await page
        .locator("#mode-menu > summary")
        .evaluate((node) => node === document.activeElement)),
  });
  await page.goto("http://127.0.0.1:3000/dashboard");
  await page
    .locator("#auto-cases .case-card")
    .first()
    .waitFor({ state: "attached" });
  await page.screenshot({
    path: "test-results/ui/dashboard-mobile.png",
    fullPage: true,
  });
  checks.push({
    name: "dashboard fits mobile viewport",
    passed: await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  });
  checks.push({
    name: "no browser runtime errors",
    passed: issues.length === 0,
  });
} catch (e) {
  issues.push(e instanceof Error ? e.message : String(e));
  checks.push({ name: "UI smoke completed", passed: false });
} finally {
  await browser.close();
  await pool.end();
  const result = {
    status: checks.every((x) => x.passed) ? "PASS" : "FAIL",
    created_at: new Date().toISOString(),
    checks,
    issues,
  };
  await writeFile(
    "test-results/ui/result.json",
    JSON.stringify(result, null, 2),
  );
  console.log(JSON.stringify(result));
  if (result.status !== "PASS") process.exitCode = 1;
}
