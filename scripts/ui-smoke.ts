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
  record(
    "normal tab only offers user input and results",
    !(await p.locator("#case-picker").isVisible()) &&
      !(await p.locator("#history-panel").isVisible()) &&
      !(await p.locator("#queue-panel").isVisible()),
  );
  record(
    "shared version and API controls live in the header",
    (await p.locator("header #settings").count()) === 1 &&
      !(await p.locator("#settings").getAttribute("open")),
  );
  await p.locator("#settings > summary").click();
  await p.locator("#version").selectOption("SYNC");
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
    "normal submission uses shared version and BYOK without demo inputs",
    body.case_id === "CUSTOM" &&
      body.tab === "normal" &&
      body.execution_mode === "SYNC" &&
      body.count === undefined &&
      body.marker === undefined &&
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
  await p.locator("#demo-tab").click();
  const caseIds = await p
    .locator("#case option")
    .evaluateAll((options) =>
      options.map((o) => (o as HTMLOptionElement).value),
    );
  record(
    "all samples moved to demo",
    ["B0", "H0", "H1", "F1", "F2", "F3", "F4", "F5", "F6", "F7", "F8"].every(
      (id) => caseIds.includes(id),
    ),
  );
  await p.locator("#case").selectOption("F3");
  record(
    "missing transcript sample uses actual captionless video",
    (await p.locator("#youtube-url").inputValue()).includes("aqz-KE-bpKQ") &&
      !(await p.locator("#case-note").textContent())!.includes(
        "không có âm thanh",
      ),
  );
  record(
    "moving a sample does not introduce a crash marker",
    !(await p.locator("#demo-inputs").isVisible()) &&
      (await p.locator("#version").isDisabled()),
  );
  await p.locator("#case").selectOption("CUSTOM");
  record(
    "settings are shared and custom mode restored",
    (await p.locator("#version").inputValue()) === "SYNC" &&
      (await p.locator("#api-style").inputValue()) === "chat_completions" &&
      (await p.locator("#credential-source").inputValue()) === "user",
  );
  await p.locator("#case").selectOption("H1");
  await p.locator("#settings > summary").click();
  await p.locator("#credential-source").selectOption("server");
  await p.locator("#submit").click();
  await p.locator("#notice").waitFor({ state: "visible" });
  record(
    "H1 keeps its preset inputs in demo",
    body.case_id === "H1" &&
      body.tab === "demo" &&
      body.execution_mode === "QUEUE" &&
      body.count === undefined &&
      body.marker === undefined &&
      !(await p.locator("#demo-inputs").isVisible()),
  );
  await p.locator("#normal-tab").click();
  record(
    "normal draft and shared mode survive a tab switch",
    (await p.locator("#youtube-url").inputValue()).includes("JnfBXjWm7hc") &&
      (await p.locator("#version").inputValue()) === "SYNC" &&
      !(await p.locator("#history-panel").isVisible()),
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
  record(
    "message monitor and history are collapsed initially",
    !(await p
      .locator("#queue-panel")
      .evaluate((e) => (e as HTMLDetailsElement).open)) &&
      !(await p
        .locator("#history-panel")
        .evaluate((e) => (e as HTMLDetailsElement).open)),
  );
  await p.locator("#queue-panel > summary").click();
  await p.waitForResponse(
    (r) => r.url().includes("/api/workspace/messages?") && r.ok(),
  );
  record(
    "message monitor opens with a live queue count",
    (await p.locator("#queue-strip").isVisible()) &&
      !!(await p.locator("#queue-summary").textContent()),
  );
  await p.locator("#history-panel > summary").click();
  const historyResponse = await p.waitForResponse(
    (r) => r.url().endsWith("/api/workspace/history") && r.ok(),
  );
  const savedRuns = await historyResponse.json();
  await p.waitForFunction(
    (count) =>
      document.querySelectorAll("#history [data-run-id]").length === count,
    savedRuns.length,
  );
  if (await p.locator("#history [data-run-id]").count()) {
    await p.locator("#history [data-run-id]").first().click();
    await p.locator("#video-link").waitFor();
    record(
      "history opens the original YouTube link and saved result",
      (await p.locator("#video-link").getAttribute("href"))!.startsWith(
        "https://www.youtube.com/watch?v=",
      ),
    );
  }
  await p.screenshot({
    path: "test-results/ui/workspace-demo-expanded.png",
    fullPage: true,
  });
  await p.locator("#queue-panel > summary").click();
  await p.locator("#history-panel > summary").click();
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
    if (tab === "normal") {
      const brand = await p.locator(".brand").boundingBox(),
        settings = await p.locator("#settings > summary").boundingBox();
      record(
        "mobile keeps shared settings beside the brand",
        !!brand && !!settings && Math.abs(brand.y - settings.y) < 16,
      );
      await p.locator("#settings > summary").click();
      record(
        "shared settings fit the mobile viewport",
        await p.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      );
      await p.screenshot({
        path: "test-results/ui/workspace-settings-mobile.png",
        fullPage: true,
      });
      await p.keyboard.press("Escape");
    }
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
