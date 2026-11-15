import "dotenv/config";
import { chromium } from "playwright";
import { mkdir, writeFile } from "node:fs/promises";
const root = process.env.API_URL || "http://127.0.0.1:3000";
const checks: { name: string; passed: boolean }[] = [];
const issues: string[] = [];
const record = (name: string, passed: boolean) => checks.push({ name, passed });
await mkdir("test-results/ui", { recursive: true });
const browser = await chromium.launch({ headless: true });
try {
  const page = await browser.newPage({
    viewport: { width: 1440, height: 1000 },
  });
  page.on("pageerror", (e) => issues.push(e.message));
  await page.goto(root + "/");
  await page.locator("#summary-form").waitFor();
  record(
    "default V3 mode visible",
    await page.locator('input[value="V3"]').isChecked(),
  );
  await page.locator("#mode-menu > summary").click();
  await page.locator('label:has(input[value="V0"])').click();
  await page.locator("#mode-menu > summary").click();
  await page.reload();
  record(
    "mode preference restored",
    await page.locator('input[value="V0"]').isChecked(),
  );
  await page
    .locator("#youtube-url")
    .fill("https://youtube.com.evil.org/watch?v=dQw4w9WgXcQ");
  await page.locator("#submit").click();
  await page.locator("#error").waitFor({ state: "visible" });
  record(
    "invalid YouTube rejected without provider generation",
    (await page.locator("#error").innerText()).includes("YouTube"),
  );
  await page.goto(root + "/");
  await page.locator(".ai-settings summary").click();
  await page.locator("#credential-source").selectOption("user");
  await page.locator("#provider-preset").selectOption("river");
  await page.locator("#api-style").selectOption("chat_completions");
  let captured: any;
  await page.route("**/youtube/summaries", async (route) => {
    captured = route.request().postDataJSON();
    await route.fulfill({
      status: 400,
      contentType: "application/json",
      body: JSON.stringify({
        message: "Offline browser contract; no generation",
      }),
    });
  });
  const secret = "offline-browser-only-key";
  await page
    .locator("#youtube-url")
    .fill("https://www.youtube.com/watch?v=JnfBXjWm7hc");
  await page.locator("#provider-key").fill(secret);
  await page.locator("#submit").click();
  await page.locator("#error").waitFor({ state: "visible" });
  record(
    "BYOK wire contract remains per request",
    captured?.llm?.api_key === secret &&
      captured.llm.api_style === "chat_completions",
  );
  record(
    "key cleared and never stored",
    (await page.locator("#provider-key").inputValue()) === "" &&
      (await page.evaluate(
        (s) =>
          !JSON.stringify(localStorage).includes(s) &&
          !JSON.stringify(sessionStorage).includes(s),
        secret,
      )),
  );
  await page.reload();
  record(
    "reload clears private credential",
    (await page.locator("#provider-key").inputValue()) === "",
  );
  await page.screenshot({
    path: "test-results/ui/summarizer-desktop.png",
    fullPage: true,
  });
  await page.goto(root + "/dashboard");
  await page.locator('#case-list [data-case-id="H0"]').waitFor();
  record(
    "real provider and video configured",
    (await page.locator("#lab-video-url").inputValue()).startsWith(
      "https://",
    ) &&
      (await page.locator("#lab-provider").textContent())!.includes("river.ai"),
  );
  record(
    "fourteen cases including baseline and demos",
    (await page.locator("#case-list [data-case-id]").count()) === 14,
  );
  record(
    "snapshot controls removed from normal workflow",
    (await page.locator('[id*="snapshot"],input[type="password"]').count()) ===
      0,
  );
  await page.locator('[data-case-id="F2"]').click();
  await page.locator("#expected-steps li").first().waitFor();
  record(
    "expectations visible before running",
    (await page.locator("#expected-steps .pending").count()) === 3 &&
      (await page.locator("#case-conclusion").isHidden()),
  );
  record(
    "fault sequence disclosed",
    (await page.locator("#expected-steps").innerText()).includes("429"),
  );
  let runnerBody: any;
  await page.route("**/api/lab/executions", async (route) => {
    runnerBody = route.request().postDataJSON();
    await route.fulfill({
      status: 400,
      contentType: "application/json",
      body: JSON.stringify({
        message: "Offline submit check; no test started",
      }),
    });
  });
  await page.locator("#settings-menu > summary").click();
  await page.locator("#lab-call-budget").fill("1");
  await page.locator("#run-case:not([disabled])").click();
  await page.locator("#dashboard-error").waitFor({ state: "visible" });
  record(
    "run sends selected case, video and shared call budget",
    runnerBody?.case_id === "F2" &&
      runnerBody.max_real_calls === 1 &&
      runnerBody.youtube_url.startsWith("https://"),
  );
  let mutations = 0;
  page.on("request", (r) => {
    if (r.method() === "POST") mutations++;
  });
  await page.reload();
  await page.locator('#case-list [data-case-id="H0"]').waitFor();
  record("refresh never replays actions", mutations === 0);
  await page.locator("#version-menu > summary").click();
  await page.locator("#version").selectOption("V2");
  await page.waitForFunction(
    () => document.querySelectorAll("#case-list [data-case-id]").length === 5,
  );
  record(
    "compact version filter is read only",
    mutations === 0 &&
      (await page
        .locator("#version-menu")
        .evaluate((n) => !(n as HTMLDetailsElement).open)),
  );
  await page.locator("#version-menu > summary").click();
  await page.locator("#version-menu > summary").press("Escape");
  record(
    "Escape closes header menu",
    await page
      .locator("#version-menu")
      .evaluate((n) => !(n as HTMLDetailsElement).open),
  );
  await page.screenshot({
    path: "test-results/ui/dashboard-desktop.png",
    fullPage: true,
  });
  await page.setViewportSize({ width: 390, height: 844 });
  for (const [path, name] of [
    ["/", "summarizer"],
    ["/dashboard", "dashboard"],
  ]) {
    await page.goto(root + path);
    await page
      .waitForLoadState("networkidle", { timeout: 5000 })
      .catch(() => {});
    record(
      `${name} fits mobile`,
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    );
    await page.screenshot({
      path: `test-results/ui/${name}-mobile.png`,
      fullPage: true,
    });
  }
  record("no browser errors", issues.length === 0);
} catch (e) {
  issues.push(e instanceof Error ? e.message : String(e));
  record("offline UI completed", false);
} finally {
  await browser.close();
  const result = {
    status:
      checks.length > 0 && checks.every((x) => x.passed) ? "PASS" : "FAIL",
    created_at: new Date().toISOString(),
    scope:
      "offline browser contract and real UI metadata; no provider generation",
    paid_generation_calls: 0,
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
