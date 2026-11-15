import "dotenv/config";
import { chromium } from "playwright";
import { mkdir, writeFile } from "node:fs/promises";
import { requireRealRun, until } from "../tests/helpers/lab.js";
import { demoSteps } from "../packages/shared/src/demos.js";
import { minimumRealCalls } from "../packages/shared/src/cases.js";
requireRealRun();
const base = process.env.API_URL || "http://127.0.0.1:3000";
const selected = process.argv.slice(2).filter((x) => x !== "--allow-paid");
const ids = selected.length ? selected : ["B0", "F1", "F5", "F8", "F6"];
const dir = "test-results/demo-ui";
await mkdir(dir, { recursive: true });
const checks: { name: string; passed: boolean }[] = [],
  results: any[] = [],
  issues: string[] = [];
const record = (name: string, passed: boolean) => checks.push({ name, passed });
const browser = await chromium.launch();
async function current() {
  return fetch(base + "/api/lab/state")
    .then((r) => r.json())
    .then((r) => r.demo)
    .catch(() => null);
}
try {
  const page = await browser.newPage({
    viewport: { width: 1440, height: 1000 },
  });
  page.on("pageerror", (e) => issues.push(e.message));
  for (const id of ids) {
    if (!demoSteps[id]) throw new Error("Unknown demo");
    await page.goto(`${base}/dashboard?case=${id}`);
    await page.locator("#start-demo:not([disabled])").waitFor();
    record(
      `${id}: instructions are UI actions, not terminal tests`,
      !(await page.locator("#demo-steps").textContent())!.includes("pnpm"),
    );
    await page.locator("#settings-menu > summary").click();
    await page
      .locator("#lab-call-budget")
      .fill(String(minimumRealCalls[id] + 3));
    await page.locator("#settings-menu > summary").click();
    const opening = page.waitForResponse(
      (r) => r.request().method() === "POST" && r.url().endsWith("/api/demos"),
    );
    await page.locator("#start-demo").click();
    const response = await opening;
    const created = await response.json();
    if (response.status() !== 201)
      throw Error(`Demo start rejected: ${created.code}`);
    record(
      `${id}: starts waiting for an operator without sending jobs`,
      created.status === "WAITING_OPERATOR" && created.step === 0,
    );
    let mutations = 0;
    const listener = (r: any) => {
      if (r.method() === "POST") mutations++;
    };
    page.on("request", listener);
    await page.reload();
    await page.locator("#demo-next:not([disabled])").waitFor();
    record(
      `${id}: reload restores same demo and never performs a step`,
      new URL(page.url()).searchParams.get("run") === created.run_id &&
        mutations === 0,
    );
    for (let i = 0; i < demoSteps[id].length; i++) {
      const action = page.waitForResponse(
        (r) =>
          r.request().method() === "POST" &&
          r.url().endsWith(`/api/demos/${created.id}/step`),
      );
      await page.locator("#demo-next:not([disabled])").click();
      const accepted = await action;
      if (accepted.status() !== 202) throw Error(`Step ${id}:${i} rejected`);
      const observed = await until(
        current,
        (d) =>
          d?.id === created.id &&
          (d.status === "FAIL" ||
            (d.step === i + 1 &&
              d.status ===
                (i === demoSteps[id].length - 1
                  ? "PASS"
                  : "WAITING_OPERATOR"))),
        700000,
      );
      if (observed.status === "FAIL")
        throw Error(`${id}:${i}: ${observed.message}`);
      record(
        `${id}: step ${i + 1} requires its own click and records an observation`,
        observed.observations.length === i + 1,
      );
      if (i === 0 && id !== "B0") {
        const stale = await fetch(`${base}/api/demos/${created.id}/step`, {
          method: "POST",
          headers: { "content-type": "application/json", "x-lab-action": "1" },
          body: JSON.stringify({ step: 0 }),
        });
        record(
          `${id}: stale duplicate action is rejected`,
          stale.status === 409,
        );
        const count = mutations;
        await page.reload();
        await page.locator("#demo-next:not([disabled])").waitFor();
        record(
          `${id}: refresh at a live infrastructure boundary sends no actions`,
          mutations === count,
        );
      }
      await page.locator("#refresh").click();
      await page.waitForFunction(
        (step) =>
          document.getElementById("demo-observations")!.children.length ===
          step,
        i + 1,
      );
      if (i === 0 || i === demoSteps[id].length - 1)
        await page.screenshot({
          path: `${dir}/${id}-${i + 1}.png`,
          fullPage: true,
        });
    }
    page.off("request", listener);
    const final = await current();
    results.push(final);
    const report = await fetch(
      `${base}/api/monitor/runs/${created.run_id}`,
    ).then((r) => r.json());
    record(
      `${id}: report confirms observed behavior`,
      report.conclusion.status === "PASS" &&
        report.comparison.every((s: any) => s.state === "confirmed"),
    );
    const action = await fetch(base + "/api/lab/executions", {
      method: "POST",
      headers: { "content-type": "application/json", "x-lab-action": "1" },
      body: JSON.stringify({ case_id: id }),
    });
    record(
      `${id}: automatic endpoint still rejects interactive demos`,
      action.status === 400,
    );
    await page.locator("#all-messages").click();
    await page.locator("#cleanup:not([disabled])").waitFor();
    const cleaning = page.waitForResponse(
      (r) =>
        r.request().method() === "POST" && r.url().endsWith("/api/lab/cleanup"),
    );
    await page.locator("#cleanup").click();
    record(`${id}: cleanup succeeds`, (await cleaning).ok());
    await page.locator("#message-empty").waitFor({ state: "visible" });
  }
  record("no browser errors", issues.length === 0);
} catch (e) {
  issues.push(e instanceof Error ? e.message : String(e));
  record("interactive walkthrough completed", false);
} finally {
  await browser.close();
  const result = {
    status: checks.length && checks.every((c) => c.passed) ? "PASS" : "FAIL",
    created_at: new Date().toISOString(),
    scope:
      "Browser validation clicks the same manual demo controls exposed to the user; application does not invoke tests/demos.ts",
    checks,
    issues,
    results,
  };
  await writeFile(dir + "/result.json", JSON.stringify(result, null, 2));
  console.log(
    JSON.stringify({
      status: result.status,
      checks,
      issues,
      runs: results.map((r) => r.run_id),
    }),
  );
  if (result.status !== "PASS") process.exitCode = 1;
}
