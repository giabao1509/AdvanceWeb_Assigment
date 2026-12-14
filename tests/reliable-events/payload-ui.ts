import { chromium } from "playwright";
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";

const base = "http://127.0.0.1:3000";
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
const checks: string[] = [];
const errors: string[] = [];
page.on("pageerror", (e) => errors.push(e.message));
const dir = "test-results/block09/ui-payload";
await mkdir(dir, { recursive: true });
try {
  const jobs = await (await page.request.get(base + "/api/jobs")).json();
  const events = await (await page.request.get(base + "/api/events")).json();
  const fixtures = events.items.filter(
    (e: any) =>
      e.status === "DELIVERED" &&
      jobs.items.some((j: any) => j.id === e.job_id && j.fixture),
  );
  assert(
    fixtures.length >= 2,
    "Run the fixture UI smoke first to provide two local events.",
  );
  const selected = fixtures[0];
  let polls = 0;
  page.on("response", (r) => {
    if (r.url() === base + "/api/events/" + selected.event_id) polls++;
  });
  if (process.argv.includes("--source")) {
    await page.route("**/js/app.js", (route) =>
      route.fulfill({
        path: "apps/api/public/js/app.js",
        contentType: "text/javascript",
      }),
    );
  }
  await page.goto(base + "/?tab=demo&event=" + selected.event_id);
  await page
    .locator("#demo-case option")
    .first()
    .waitFor({ state: "attached" });
  async function waitPolls(count = 2) {
    const target = polls + count;
    const deadline = Date.now() + 15000;
    while (polls < target) {
      assert(
        Date.now() < deadline,
        "Polling should continue while payload is expanded.",
      );
      await page.waitForTimeout(100);
    }
    // Let the response body be rendered too, rather than only seeing its headers.
    await page.waitForTimeout(250);
  }
  for (const pane of ["outbox", "webhook", "inbox"]) {
    await page.locator('[data-pane="' + pane + '"]').click();
    const details = page.locator("#tracking-content details").first();
    await details.locator("summary").click();
    assert(await details.evaluate((n: HTMLDetailsElement) => n.open));
    const original = await details.elementHandle();
    await waitPolls(3);
    assert(
      await details.evaluate((n: HTMLDetailsElement) => n.open),
      pane + " payload stays open",
    );
    assert(
      await details.evaluate((n, previous) => n === previous, original),
      "Unchanged data keeps the same DOM node",
    );
    checks.push(
      pane + ": payload remains open across three real polls; DOM retained",
    );
  }
  const before = await (
    await page.request.get(base + "/api/inbox/" + selected.event_id)
  ).json();
  const changed = await page.request.post(base + "/api/demo/check-delivery", {
    headers: { "x-lab-action": "1" },
    data: { event_id: selected.event_id, variant: "duplicates" },
  });
  assert.equal(changed.status(), 200);
  await waitPolls();
  const after = await (
    await page.request.get(base + "/api/inbox/" + selected.event_id)
  ).json();
  assert.equal(after.duplicate_count, before.duplicate_count + 5);
  assert(
    await page
      .locator("#tracking-content details")
      .first()
      .evaluate((n: HTMLDetailsElement) => n.open),
  );
  checks.push(
    "Actual inbox update re-renders data while keeping payload expanded",
  );
  await page.locator("#tracking-content details summary").first().click();
  await waitPolls();
  assert(
    !(await page
      .locator("#tracking-content details")
      .first()
      .evaluate((n: HTMLDetailsElement) => n.open)),
  );
  checks.push("User collapse remains collapsed after polling");
  await page.locator('[data-pane="outbox"]').click();
  assert(
    await page
      .locator("#tracking-content details")
      .first()
      .evaluate((n: HTMLDetailsElement) => n.open),
  );
  await page
    .locator("#event-list button")
    .filter({ hasText: fixtures[1].event_id.slice(0, 12) })
    .click();
  await page.waitForFunction(
    (id) =>
      document.querySelector("#tracking-context")?.textContent?.includes(id),
    fixtures[1].event_id,
  );
  assert(
    !(await page
      .locator("#tracking-content details")
      .first()
      .evaluate((n: HTMLDetailsElement) => n.open)),
  );
  checks.push("Expanded state is scoped to each event and tab");
  assert.deepEqual(errors, []);
  await page.screenshot({ path: dir + "/result.png", fullPage: true });
  console.log(JSON.stringify({ checks, errors }, null, 2));
} finally {
  await writeFile(
    dir + "/result.json",
    JSON.stringify({ checks, errors }, null, 2),
  );
  await browser.close();
}
