import { chromium } from "playwright";
import { mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const origin = "http://127.0.0.1:3000";
const assets = resolve(root, "docs/report-assets");
const evidence = resolve(root, "docs/evidence/block09");
await mkdir(assets, { recursive: true });
await mkdir(evidence, { recursive: true });
const history = await fetch(origin + "/api/demo/history?case=F1").then((r) =>
  r.json(),
);
const selected = history.items.find((r) => r.versions?.includes(28));
if (!selected)
  throw new Error(
    "Expected saved F1 v28 is unavailable; do not invent a replacement run",
  );
const run = await fetch(origin + "/api/demo/runs/" + selected.id).then((r) =>
  r.json(),
);
const observed = run.detail.guide_observations;
await writeFile(
  resolve(evidence, "f1-readback.json"),
  JSON.stringify(
    {
      kind: "read-only export of an existing run; not a new execution",
      exported_at: new Date().toISOString(),
      run_id: run.id,
      case_id: run.case_id,
      baseline: run.detail.receiver_baseline,
      observations: Object.fromEntries(
        [
          "at_marker",
          "kill",
          "crash",
          "restarted",
          "recovery",
          "delivered",
          "applied",
        ].map((k) => [k, observed[k] || null]),
      ),
    },
    null,
    2,
  ),
);
const browser = await chromium.launch();
const blocked = [],
  errors = [];
try {
  const page = await browser.newPage({
    viewport: { width: 1660, height: 1050 },
    deviceScaleFactor: 1,
  });
  await page.route("**/*", (route) => {
    const request = route.request();
    if (!["GET", "HEAD"].includes(request.method())) {
      blocked.push(request.method());
      return route.abort();
    }
    if (!request.url().startsWith(origin) && /^https?:/.test(request.url()))
      return route.abort();
    return route.continue();
  });
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(origin, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(
    () => document.getElementById("provider-default").textContent.length > 0,
  );
  await page
    .locator("#summary-view")
    .screenshot({ path: resolve(assets, "dashboard-block09.png") });
  await page.goto(
    origin + "/?tab=demo&case=F1&run=" + encodeURIComponent(selected.id),
    { waitUntil: "domcontentloaded" },
  );
  await page.locator("#demo-guide").waitFor({ state: "visible" });
  await page.locator('[data-run-pane="comparison"]').click();
  await page.locator(".comparison-table tbody tr").first().waitFor();
  await page
    .locator("#observation-comparison")
    .screenshot({ path: resolve(assets, "comparison-block09.png") });
  if (errors.length || blocked.length)
    throw new Error(JSON.stringify({ errors, blocked }));
  await writeFile(
    resolve(evidence, "capture-manifest.json"),
    JSON.stringify(
      {
        captured_at: new Date().toISOString(),
        origin,
        run_id: selected.id,
        browser_errors: errors,
        blocked_mutations: blocked,
        new_jobs: 0,
        paid_calls: 0,
        captures: ["dashboard-block09.png", "comparison-block09.png"],
        scope:
          "Read-only screenshots of current UI and saved F1; not an end-to-end demo test",
      },
      null,
      2,
    ),
  );
  console.log(
    "Captured current UI and exported saved F1; no jobs or paid calls",
  );
} finally {
  await browser.close();
}
