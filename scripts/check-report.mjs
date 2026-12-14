import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile, access } from "node:fs/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import { resolve, dirname } from "node:path";
import { chromium } from "playwright";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const report = (await readFile(resolve(root, "Report.md"), "utf8")).replace(
  /\r\n/g,
  "\n",
);
const html = await readFile(resolve(root, "Report.html"), "utf8");
const output = resolve(root, "test-results/block09/docs");
await mkdir(output, { recursive: true });
const checks = [];
function record(name) {
  checks.push(name);
}
const digest = createHash("sha256").update(report).digest("hex");
assert(
  html.includes('name="report-source-sha256" content="' + digest + '"'),
  "Report.html must be regenerated",
);
record("HTML source hash matches Report.md");
for (const doc of ["README.md", "Report.md"]) {
  const text = await readFile(resolve(root, doc), "utf8");
  assert(!text.includes("\ufffd"), "Invalid UTF-8 in " + doc);
  for (const m of text.matchAll(/!?\[[^\]]*\]\(([^)]+)\)/g)) {
    if (!/^(https?:|#)/.test(m[1])) await access(resolve(root, m[1]));
  }
}
record("README and report local links/assets exist, UTF-8 is intact");
const b = await chromium.launch();
const errors = [],
  remote = [];
try {
  const page = await b.newPage({ viewport: { width: 1440, height: 1000 } });
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("request", (r) => {
    if (/^https?:/.test(r.url())) remote.push(r.url());
  });
  await page.route("https://**/*", (r) => r.abort());
  await page.route("http://**/*", (r) => r.abort());
  await page.goto(pathToFileURL(resolve(root, "Report.html")).href);
  await page.locator("figure img").first().waitFor();
  await page.evaluate(() =>
    Promise.all(
      [...document.querySelectorAll("figure img")].map((i) => i.decode()),
    ),
  );
  const headings = [...report.matchAll(/^#{1,3} (.+)$/gm)].map((m) => m[1]);
  assert.deepEqual(
    await page.locator("article h1,article h2,article h3").allTextContents(),
    headings,
  );
  const tables = (report.match(/^\|\s*-+/gm) || []).length;
  assert.equal(await page.locator("article table").count(), tables);
  record("All report headings and tables are present in HTML");
  assert.equal(await page.locator("article svg").count(), 3);
  assert.equal(await page.locator("article figure").count(), 5);
  assert(
    await page.evaluate(() =>
      [...document.querySelectorAll("figure img")].every(
        (i) => i.complete && i.naturalWidth > 0,
      ),
    ),
  );
  assert(
    await page.evaluate(() => {
      const ids = [...document.querySelectorAll("[id]")].map((n) => n.id);
      return ids.length === new Set(ids).size;
    }),
  );
  record("Three SVG diagrams and two UI captures load offline with unique IDs");
  const expectedText = report
    .split("\n")
    .filter((l) => /^\|/.test(l) && !/^\|\s*-/.test(l))
    .flatMap((l) =>
      l
        .trim()
        .replace(/^\||\|$/g, "")
        .split("|"),
    )
    .map((s) => s.trim().replace(/[`*]/g, ""));
  const cells = await page.locator("article th,article td").allTextContents();
  assert.deepEqual(cells, expectedText);
  record("Every API/case/decision table cell matches Markdown");
  const decisions = await page.locator('h3[id^="7-"]').evaluateAll((headings) =>
    headings.map((heading) => {
      const labels = [];
      for (
        let p = heading.nextElementSibling;
        p && p.tagName !== "H3" && p.tagName !== "H2";
        p = p.nextElementSibling
      ) {
        if (p.tagName === "P" && p.querySelector("strong"))
          labels.push(p.querySelector("strong").textContent);
      }
      return labels;
    }),
  );
  assert.equal(decisions.length, 9);
  for (const labels of decisions)
    assert.deepEqual(labels, [
      "Quyết định:",
      "Cách hoạt động:",
      "Phương án thay thế:",
      "Đánh đổi:",
    ]);
  assert.deepEqual(
    await page
      .locator("ol[start]")
      .evaluateAll((lists) => lists.map((list) => list.start)),
    [3, 5],
  );
  record(
    "Nine decisions retain four parts; F8 steps continue numbering across phases",
  );
  const clipping = await page.locator("article svg").evaluateAll((svgs) =>
    svgs.flatMap((svg) => {
      const v = svg.viewBox.baseVal;
      return [...svg.querySelectorAll("text")]
        .filter((t) => {
          const r = t.getBBox();
          return (
            r.x < 0 ||
            r.y < 0 ||
            r.x + r.width > v.width + 1 ||
            r.y + r.height > v.height + 1
          );
        })
        .map((t) => t.textContent);
    }),
  );
  assert.deepEqual(clipping, [], "Clipped SVG text: " + clipping.join(", "));
  record("No diagram labels extend outside the SVG canvas");
  for (const [index, name] of [
    "architecture",
    "summary-flow",
    "retry",
  ].entries()) {
    await page
      .locator("article svg")
      .nth(index)
      .screenshot({ path: resolve(output, name + ".png") });
  }
  await page
    .locator("aside")
    .screenshot({ path: resolve(output, "navigation.png") });
  await page.locator('a[href="#5-cac-case-chay-tu-ui"]').click();
  await page.waitForFunction(() => {
    const y = document
      .getElementById("5-cac-case-chay-tu-ui")
      .getBoundingClientRect().top;
    return y >= 0 && y < 150;
  });
  assert(
    (await page.locator('[id="5-cac-case-chay-tu-ui"]').boundingBox()).y < 150,
  );
  record("TOC navigates to the demo instructions");
  await page.locator("figure .zoom").first().click();
  await page.locator("#zoom-image").evaluate((i) => i.decode());
  assert(await page.locator("#image-viewer").isVisible());
  await page.keyboard.press("Escape");
  assert(!(await page.locator("#image-viewer").isVisible()));
  record("Diagram viewer opens offline and closes with Escape");
  await page.goto(pathToFileURL(resolve(root, "Report.html")).href);
  await page.screenshot({ path: resolve(output, "desktop.png") });
  await page.setViewportSize({ width: 390, height: 844 });
  assert(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  );
  await page.screenshot({ path: resolve(output, "mobile.png") });
  await page.locator("figure .zoom").first().click();
  assert(await page.locator("#image-viewer").isVisible());
  assert(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  );
  await page.locator("#close-zoom").click();
  record(
    "Mobile body and image viewer fit 390px; wide tables/diagrams scroll locally",
  );
  await page.setViewportSize({ width: 1000, height: 1000 });
  await page.emulateMedia({ media: "print" });
  assert(!(await page.locator("aside").isVisible()));
  assert(!(await page.locator(".zoom").first().isVisible()));
  await page
    .locator("article svg")
    .nth(1)
    .screenshot({ path: resolve(output, "print-flow.png") });
  record("Print view keeps diagrams and hides navigation/interactive controls");
  if (process.argv.includes("--pdf-preview")) {
    const pdfPath = resolve(root, "tmp/pdfs/Block09-report-preview.pdf");
    await mkdir(dirname(pdfPath), { recursive: true });
    await page.pdf({
      path: pdfPath,
      preferCSSPageSize: true,
      printBackground: true,
    });
    record("A4 PDF preview exported for page-by-page visual review");
  }
  assert.deepEqual(errors, []);
  assert.deepEqual(remote, []);
  record("No browser errors or external network requests");
} finally {
  await b.close();
}
const result = {
  status: "PASS",
  created_at: new Date().toISOString(),
  source_sha256: digest,
  checks,
  app_mutations: 0,
  paid_calls: 0,
};
await writeFile(
  resolve(output, "result.json"),
  JSON.stringify(result, null, 2),
);
console.log(JSON.stringify(result, null, 2));
