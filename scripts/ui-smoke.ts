import "dotenv/config";
import { chromium } from "playwright";
import { mkdir, writeFile } from "node:fs/promises";
const base = process.env.API_URL || "http://127.0.0.1:3000",
  checks: { name: string; passed: boolean }[] = [],
  issues: string[] = [];
const record = (name: string, passed: boolean) => checks.push({ name, passed });
await mkdir("test-results/ui", { recursive: true });
const b = await chromium.launch();
try {
  const p = await b.newPage({ viewport: { width: 1440, height: 1000 } });
  p.on("pageerror", (e) => issues.push(e.message));
  await p.goto(base);
  await p.locator("#case option").first().waitFor({ state: "attached" });
  record(
    "one page exposes exactly two primary tabs",
    (await p.locator(".tabs button").count()) === 2,
  );
  record(
    "expected-behavior, save and run-all controls removed",
    (await p.locator("#expected-view,#cleanup,#run-all,#demo-next").count()) ===
      0,
  );
  await p.locator("#case").selectOption("F3");
  record(
    "missing transcript sample uses actual captionless video",
    (await p.locator("#youtube-url").inputValue()).includes("aqz-KE-bpKQ") &&
      !(await p.locator("#case-note").textContent())!.includes(
        "không có âm thanh",
      ),
  );
  await p.locator("#case").selectOption("CUSTOM");
  await p.locator("#settings > summary").click();
  await p.locator("#credential-source").selectOption("user");
  await p
    .locator("#provider-preset option")
    .first()
    .waitFor({ state: "attached" });
  await p.locator("#provider-preset").selectOption("river");
  await p.locator("#api-style").selectOption("chat_completions");
  await p.locator("#provider-key").fill("offline-key-for-contract");
  await p
    .locator("#youtube-url")
    .fill("https://www.youtube.com/watch?v=JnfBXjWm7hc");
  let body: any;
  await p.route("**/api/workspace/runs", async (r) => {
    body = r.request().postDataJSON();
    await r.fulfill({
      status: 400,
      contentType: "application/json",
      body: JSON.stringify({ message: "Offline contract; no job created" }),
    });
  });
  await p.locator("#submit").click();
  await p.locator("#notice").waitFor({ state: "visible" });
  record(
    "BYOK is per request and protocol selection survives",
    body.llm.api_key === "offline-key-for-contract" &&
      body.llm.api_style === "chat_completions",
  );
  record(
    "credential cleared and never stored",
    (await p.locator("#provider-key").inputValue()) === "" &&
      (await p.evaluate(
        () =>
          !JSON.stringify(localStorage).includes("offline-key-for-contract") &&
          !JSON.stringify(sessionStorage).includes("offline-key-for-contract"),
      )),
  );
  await p.goto(base + "/?tab=demo");
  await p.locator('[data-service="api"]').waitFor();
  record(
    "demo contains independent service buttons",
    (await p.locator("[data-service]").count()) === 4,
  );
  record(
    "manual demo has no step runner",
    (await p.locator("#demo-next,#start-demo").count()) === 0,
  );
  let posts = 0;
  p.on("request", (r) => {
    if (r.method() === "POST") posts++;
  });
  await p.reload();
  await p.locator('[data-service="api"]').waitFor();
  record("reload performs zero mutations", posts === 0);
  await p.screenshot({
    path: "test-results/ui/workspace-demo-desktop.png",
    fullPage: true,
  });
  await p.locator("#normal-tab").click();
  await p.screenshot({
    path: "test-results/ui/workspace-normal-desktop.png",
    fullPage: true,
  });
  await p.setViewportSize({ width: 390, height: 844 });
  for (const tab of ["normal", "demo"]) {
    await p.locator("#" + tab + "-tab").click();
    record(
      tab + " fits mobile",
      await p.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    );
    await p.screenshot({
      path: `test-results/ui/workspace-${tab}-mobile.png`,
      fullPage: true,
    });
  }
  record("no browser runtime errors", issues.length === 0);
} catch (e) {
  issues.push(e instanceof Error ? e.message : String(e));
  record("UI walkthrough completed", false);
} finally {
  await b.close();
  const result = {
    status: checks.length && checks.every((c) => c.passed) ? "PASS" : "FAIL",
    created_at: new Date().toISOString(),
    checks,
    issues,
    actual_provider_calls: 0,
  };
  await writeFile(
    "test-results/ui/result.json",
    JSON.stringify(result, null, 2),
  );
  console.log(JSON.stringify(result));
  if (result.status !== "PASS") process.exitCode = 1;
}
