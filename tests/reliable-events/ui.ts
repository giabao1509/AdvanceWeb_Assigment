import { chromium } from "playwright";
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
if (!process.argv.includes("--real"))
  throw new Error(
    "Demo hiện gọi YouTube/LLM thật. Chỉ chạy script này với --real khi chủ động chấp nhận phí.",
  );
const root = "http://127.0.0.1:3000",
  dir = "test-results/block09/ui";
await mkdir(dir, { recursive: true });
const browser = await chromium.launch();
const checks: string[] = [],
  errors: string[] = [];
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
page.on("pageerror", (e) => errors.push(e.message));
try {
  await page.goto(root);
  await page
    .locator("#demo-case option")
    .first()
    .waitFor({ state: "attached" });
  assert.equal(await page.locator("#main-tabs button").count(), 3);
  checks.push("Three main tabs; no processing-mode picker");
  assert.equal(await page.locator("#version").count(), 0);
  const sync = await page.request.post(root + "/youtube/summaries", {
    headers: { "x-lab-action": "1" },
    data: {
      execution_mode: "SYNC",
      youtube_url: "https://www.youtube.com/watch?v=JnfBXjWm7hc",
    },
  });
  assert.equal(sync.status(), 400);
  await page.locator('[data-tab="demo"]').click();
  await page.locator("#demo-controls > summary").click();
  await page.locator("#demo-case").selectOption("H0");
  const response = page.waitForResponse(
    (r) =>
      r.url().endsWith("/api/demo/runs") && r.request().method() === "POST",
  );
  await page.locator("#run-demo").click();
  const run = await (await response).json();
  assert(run.job_ids?.length);
  await page.waitForFunction(
    () =>
      document
        .querySelector("#case-observed")
        ?.textContent?.includes("Đã giao"),
    {},
    { timeout: 30000 },
  );
  await page.locator('[data-pane="outbox"]').click();
  await page.getByText("Outbox —", { exact: false }).count();
  await page.locator("#tracking-content .facts").waitFor();
  assert.equal(
    await page.locator("#tracking-content details[open]").count(),
    0,
  );
  await page.screenshot({ path: dir + "/outbox.png", fullPage: true });
  await page.locator('[data-pane="webhook"]').click();
  await page.locator(".attempt-card").first().waitFor();
  await page.screenshot({ path: dir + "/webhook.png", fullPage: true });
  await page.locator('[data-pane="inbox"]').click();
  await page.waitForFunction(
    () =>
      document
        .querySelector("#tracking-content")
        ?.textContent?.includes("Đã xử lý"),
    {},
    { timeout: 15000 },
  );
  await page.screenshot({ path: dir + "/inbox.png", fullPage: true });
  checks.push(
    "Demo H0: real generation, outbox, HTTP attempts, verified inbox, JSON collapsed",
  );
  await page.locator("#demo-case").selectOption("F10");
  const next = page.waitForResponse(
    (r) =>
      r.url().endsWith("/api/demo/runs") && r.request().method() === "POST",
  );
  await page.locator("#run-demo").click();
  await (await next).json();
  await page.waitForFunction(
    () =>
      document
        .querySelector("#case-observed")
        ?.textContent?.includes("Đã nhận, chờ xử lý"),
    {},
    { timeout: 30000 },
  );
  checks.push("F10 UI separates DELIVERED from RECEIVED");
  await page.locator("#restore").click();
  await page.waitForFunction(
    () =>
      document
        .querySelector("#case-observed")
        ?.textContent?.includes("Đã xử lý"),
    {},
    { timeout: 30000 },
  );
  if (process.argv.includes("--real")) {
    await page.route("**/youtube/summaries", (route) =>
      route.continue({
        postData: JSON.stringify({
          ...route.request().postDataJSON(),
          max_llm_calls: 1,
        }),
      }),
    );
    await page.locator('[data-tab="summary"]').click();
    await page
      .locator("#youtube-url")
      .fill("https://www.youtube.com/watch?v=JnfBXjWm7hc");
    const accepted = page.waitForResponse(
      (r) =>
        r.url().endsWith("/youtube/summaries") &&
        r.request().method() === "POST",
    );
    await page.locator("#submit").click();
    const r = await accepted;
    assert.equal(r.status(), 202);
    const submitted = await r.json();
    await page.waitForFunction(
      () =>
        document
          .querySelector("#job-status")
          ?.textContent?.includes("Đã tóm tắt"),
      {},
      { timeout: 240000 },
    );
    await page.waitForFunction(
      () =>
        document
          .querySelector("#sync-label")
          ?.textContent?.includes("Đã cập nhật thư viện"),
      {},
      { timeout: 30000 },
    );
    const data = await (
      await page.request.get(root + "/summaries/" + submitted.job_id)
    ).json();
    assert(data.summary && data.llm_calls > 0 && !data.fixture);
    await page.screenshot({ path: dir + "/real-summary.png", fullPage: true });
    await page.reload();
    await page.locator("#summary-text p").first().waitFor();
    const libraryData = await (
      await page.request.get(
        root +
          "/api/library/videos/" +
          encodeURIComponent(data.video_id) +
          "/summary",
      )
    ).json();
    assert.equal(libraryData.job_id, data.id);
    assert.equal(libraryData.summary, data.summary);
    assert.equal(libraryData.version, data.version);
    await page.locator("#open-library").click();
    await page.locator("#library-detail .summary-text p").first().waitFor();
    await page.screenshot({ path: dir + "/real-library.png", fullPage: true });
    checks.push(
      "Real YouTube + LLM + broker + webhook + library, identical content/job/version and reload recovery",
    );
  }
  await page.setViewportSize({ width: 390, height: 844 });
  for (const tab of ["summary", "library", "demo"]) {
    await page.locator('[data-tab="' + tab + '"]').click();
    await page.waitForTimeout(500);
    assert(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth + 1,
      ),
    );
    await page.screenshot({
      path: dir + "/mobile-" + tab + ".png",
      fullPage: true,
    });
  }
  checks.push("390px mobile: all tabs fit viewport");
  assert.deepEqual(errors, []);
  checks.push("No browser JavaScript errors");
  console.log(JSON.stringify({ checks, errors }, null, 2));
} finally {
  await writeFile(
    dir + "/result.json",
    JSON.stringify({ checks, errors }, null, 2),
  );
  await browser.close();
}
