import "dotenv/config";
import { chromium } from "playwright";
import { mkdir, readFile, writeFile } from "node:fs/promises";
const base = process.env.API_URL || "http://127.0.0.1:3000";
const dir = "test-results/human-dashboard";
const manifest = JSON.parse(
  await readFile("docs/evidence/real-provider-suite/manifest.json", "utf8"),
);
const failed = JSON.parse(
  await readFile(
    "docs/evidence/real-provider-suite/initial-failure/H1/result.json",
    "utf8",
  ),
);
const checks: { name: string; passed: boolean }[] = [];
const issues: string[] = [];
const record = (name: string, passed: boolean) => checks.push({ name, passed });
await mkdir(dir, { recursive: true });
const browser = await chromium.launch();
try {
  const page = await browser.newPage({
    viewport: { width: 1440, height: 1000 },
  });
  let posts = 0;
  page.on("pageerror", (e) => issues.push(e.message));
  page.on("request", (r) => {
    if (r.method() === "POST") posts++;
  });
  for (const id of ["F2", "F3", "F4", "F8", "H1", "NO_TRANSCRIPT", "B0"]) {
    const run =
      id === "B0"
        ? manifest.baseline.run_id
        : manifest.cases.find((c: any) => c.case_id === id).run_id;
    await page.goto(`${base}/dashboard?case=${id}&run=${run}&history=1`);
    await page.waitForFunction(
      () =>
        document.getElementById("conclusion-title")?.textContent ===
        "Đúng như mong đợi",
    );
    record(
      `${id}: recorded assertions confirm every expected step`,
      (await page.locator("#expected-steps li.confirmed").count()) ===
        (await page.locator("#expected-steps li").count()),
    );
    record(
      `${id}: run selector agrees with the displayed conclusion`,
      (await page
        .locator("#run-selector option:checked")
        .textContent())!.includes("Đúng như mong đợi"),
    );
    const messageCount = await page.locator("#messages tr").count();
    record(
      `${id}: archived messages and timestamps visible`,
      messageCount > 0 &&
        !!(
          await page.locator("#messages tr td:last-child").first().textContent()
        )?.match(/\d{2}:\d{2}:\d{2}/),
    );
    if (id === "F2") {
      await page.screenshot({
        path: `${dir}/expectations-desktop.png`,
        fullPage: true,
      });
      await page.locator("#messages .message-title").first().click();
      await page.locator("#message-focus").waitFor({ state: "visible" });
      record(
        "F2: actual fault injection is disclosed separately",
        (await page.locator("#story").innerText()).includes("Chèn lỗi 429") &&
          (await page.locator("#story").innerText()).includes("AI thật"),
      );
      await page.locator(".identifiers > summary").click();
      await page.locator("#message-search").focus();
      const before = await page.locator("#updated").textContent();
      await page.waitForFunction(
        (previous) =>
          document.getElementById("updated")?.textContent !== previous,
        before,
      );
      record(
        "polling preserves focus, selected message and expanded details",
        (await page
          .locator("#message-search")
          .evaluate((n) => n === document.activeElement)) &&
          (await page
            .locator(".identifiers")
            .evaluate((n) => (n as HTMLDetailsElement).open)) &&
          new URL(page.url()).searchParams.has("message"),
      );
      await page.screenshot({
        path: `${dir}/message-desktop.png`,
        fullPage: true,
      });
      await page.reload();
      await page.locator("#message-focus").waitFor({ state: "visible" });
      record("refresh restores message without any mutation", posts === 0);
      await page.setViewportSize({ width: 390, height: 844 });
      await page.locator('[data-mobile-tab="messages"]').click();
      record(
        "mobile displays message list as readable cards",
        (await page.locator("#messages .message-title").first().isVisible()) &&
          (await page.evaluate(
            () => document.documentElement.scrollWidth <= innerWidth,
          )),
      );
      await page.screenshot({
        path: `${dir}/messages-mobile.png`,
        fullPage: true,
      });
      await page.locator("#messages .message-title").first().click();
      record(
        "mobile opens message detail",
        await page.locator("#message-focus").isVisible(),
      );
      await page.screenshot({
        path: `${dir}/message-mobile.png`,
        fullPage: true,
      });
      await page.locator('[data-mobile-tab="cases"]').click();
      record(
        "mobile case navigation is accessible",
        await page.locator('[data-case-id="H0"]').isVisible(),
      );
      await page.setViewportSize({ width: 1440, height: 1000 });
    }
    if (id === "F3" || id === "NO_TRANSCRIPT") {
      await page.locator("#messages .message-title").first().click();
      await page.locator("#message-focus").waitFor({ state: "visible" });
      record(
        `${id}: failed business job stays distinct from passing case`,
        (await page.locator("#message-focus-status").textContent())!.includes(
          "Cần xử lý lỗi",
        ) &&
          (await page.locator("#conclusion-title").textContent()) ===
            "Đúng như mong đợi",
      );
      record(
        `${id}: permanent error has explanation and no retry`,
        (await page.locator("#message-focus-error").isVisible()) &&
          (await page.locator("#retry-message").isHidden()),
      );
      if (id === "F3")
        await page.screenshot({
          path: `${dir}/permanent-error.png`,
          fullPage: true,
        });
    }
    if (id === "F8") {
      await page.locator("#observed-tab").click();
      record(
        "crash demo shows actual infrastructure stop",
        (await page.locator("#story").innerText()).includes(
          "đã được dừng thật",
        ),
      );
      await page.screenshot({
        path: `${dir}/demo-history.png`,
        fullPage: true,
      });
    }
    if (id === "H1") {
      record("H1 includes all twenty requests", messageCount === 20);
      await page
        .locator("#message-search")
        .fill("no-such-human-dashboard-video");
      await page.locator("#message-empty").waitFor({ state: "visible" });
      record(
        "search keeps run scope and filters message counts",
        new URL(page.url()).searchParams.get("run") === run &&
          (await page
            .locator('#status-tabs [data-status=""] span')
            .textContent()) === "0",
      );
    }
  }
  await page.goto(`${base}/dashboard?case=H1&run=${failed.run_id}&history=1`);
  await page.waitForFunction(
    () =>
      document.getElementById("conclusion-title")?.textContent ===
      "Khác mong đợi",
  );
  record(
    "failed historical H1 keeps mismatched expectations",
    (await page.locator("#expected-steps li.mismatch").count()) > 0,
  );
  await page.screenshot({
    path: `${dir}/failed-expectation.png`,
    fullPage: true,
  });
  await page.goto(base + "/dashboard");
  await page.locator("#case-list [data-case-id]").first().waitFor();
  record("reading archived evidence never sends mutations", posts === 0);
  record("browser has no runtime errors", issues.length === 0);
} catch (e) {
  issues.push(e instanceof Error ? e.message : String(e));
  record("read-only dashboard walkthrough completed", false);
} finally {
  await browser.close();
  const result = {
    status: checks.length && checks.every((c) => c.passed) ? "PASS" : "FAIL",
    created_at: new Date().toISOString(),
    scope:
      "Read-only review of previously executed real-provider evidence, desktop and mobile; no generation",
    paid_generation_calls: 0,
    checks,
    issues,
  };
  await writeFile(`${dir}/result.json`, JSON.stringify(result, null, 2));
  console.log(JSON.stringify(result));
  if (result.status !== "PASS") process.exitCode = 1;
}
