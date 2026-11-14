const $ = (id) => document.getElementById(id),
  fmt = (x) => JSON.stringify(x, null, 2),
  date = (x) =>
    x
      ? new Intl.DateTimeFormat("vi-VN", {
          dateStyle: "short",
          timeStyle: "medium",
          timeZone: "Asia/Ho_Chi_Minh",
        }).format(new Date(x))
      : "—";
let cases = [],
  runs = [],
  selectedRun = null;
async function api(path) {
  const r = await fetch(path);
  if (!r.ok) throw new Error(`Không đọc được dữ liệu (${r.status}).`);
  return r.json();
}
function el(tag, text, className) {
  const x = document.createElement(tag);
  if (text !== undefined) x.textContent = String(text);
  if (className) x.className = className;
  return x;
}
function status(value) {
  return el(
    "span",
    value,
    `status ${value === "PASS" ? "PASS" : value === "FAIL" ? "FAIL" : ""}`,
  );
}
function option(value, text) {
  const x = el("option", text);
  x.value = value;
  return x;
}
async function overview() {
  const d = await api("/api/evidence/overview"),
    h = d.health || {};
  $("health").replaceChildren();
  const services = [
    ["API", h.api === "ok"],
    ["PostgreSQL", h.postgres === "ok"],
    ["RabbitMQ", h.rabbitmq === "ok"],
    ["Worker 1", h.workers?.find((w) => w.worker_id === "worker-1")?.healthy],
    ["Worker 2", h.workers?.find((w) => w.worker_id === "worker-2")?.healthy],
    ["Mock-LLM", h.mock === "ok"],
  ];
  for (const [name, ok] of services) {
    const card = el("div", undefined, "health-card"),
      dot = el(
        "i",
        undefined,
        `dot ${ok === true ? "ok" : ok === false ? "down" : ""}`,
      );
    card.append(
      dot,
      document.createTextNode(name),
      el(
        "span",
        ok === true ? "HEALTHY" : ok === false ? "UNAVAILABLE" : "NOT SEEN",
      ),
    );
    $("health").append(card);
  }
  const q = d.queues,
    main = q?.find((x) => x.name === "summaries"),
    retry = q
      ? q
          .filter((x) => x.name.includes(".retry"))
          .reduce((s, x) => s + (x.ready || 0), 0)
      : null,
    dlq = q?.find((x) => x.name === "summaries.dlq");
  $("metrics").replaceChildren();
  for (const [label, value] of [
    ["Main · ready", main?.ready],
    ["Main · unacked", main?.unacked],
    ["Retry · ready", retry],
    ["DLQ · ready", dlq?.ready],
    [
      "Jobs · DONE",
      d.jobs?.find((j) => j.status === "DONE")?.count ?? (d.jobs ? 0 : null),
    ],
  ]) {
    const box = el("div", undefined, "metric");
    box.append(el("strong", value ?? "—"), el("span", label));
    $("metrics").append(box);
  }
  $("updated").textContent = `Cập nhật ${date(d.captured_at)}`;
  $("counts").textContent = d.jobs
    ? d.jobs.map((j) => `${j.status}: ${j.count}`).join(" · ")
    : "DB metrics chưa sẵn sàng";
  $("recent").replaceChildren();
  for (const j of d.recent_jobs) {
    const row = el("tr"),
      link = el("a", j.id.slice(0, 12) + "…");
    link.href = `/?job=${encodeURIComponent(j.id)}`;
    const id = el("td");
    id.append(link);
    row.append(
      id,
      el("td", j.provider_mode.toUpperCase()),
      el("td", `${j.execution_mode} / #${j.version}`),
      el("td", `${j.status} · ${j.stage}`),
    );
    $("recent").append(row);
  }
}
async function detail(runId) {
  selectedRun = runId;
  const [r, files] = await Promise.all([
    api(`/api/evidence/runs/${runId}`),
    api(`/api/evidence/runs/${runId}/artifacts`),
  ]);
  if (selectedRun !== runId) return;
  $("detail").hidden = false;
  $("detail-title").textContent = `${r.case_id} · ${r.status}`;
  $("detail-provider").textContent =
    `${r.execution_mode} / ${(r.provider_mode || "mock").toUpperCase()}`;
  $("detail-id").textContent = `${r.run_id} · ${date(r.created_at)}`;
  $("expected").textContent = fmt(r.expected || {});
  $("actual").textContent = fmt(r.actual || {});
  $("assertions").replaceChildren();
  for (const a of r.assertions || []) {
    const line = el(
      "div",
      undefined,
      `assertion ${a.passed ? "passed" : "failed"}`,
    );
    line.append(
      el("strong", a.passed ? "PASS" : "FAIL"),
      document.createTextNode(a.name),
    );
    $("assertions").append(line);
  }
  $("artifacts").replaceChildren();
  for (const file of files) {
    const a = el("a", `${file.name} ↗ (${Math.ceil(file.size / 1024)} KB)`);
    a.href = file.url;
    a.target = "_blank";
    a.rel = "noopener";
    $("artifacts").append(a);
  }
  $("timeline").replaceChildren();
  const snapshots = files.find((x) => x.name === "snapshots.json");
  if (snapshots) {
    const data = await api(snapshots.url);
    if (selectedRun !== runId) return;
    $("raw").textContent = fmt(data);
    for (const a of data.final?.db?.attempts || []) {
      const node = el("div", undefined, "attempt");
      node.append(
        el("span", `#${a.attempt_no}`, "badge"),
        el(
          "div",
          `${a.worker_id} · ${a.result || "RUNNING"}${a.redelivered ? " · redelivered" : ""}\n${date(a.started_at)} → ${date(a.finished_at)}${a.error_code ? " · " + a.error_code : ""}`,
        ),
      );
      $("timeline").append(node);
    }
  }
}
function renderCases() {
  const version = $("version").value,
    caseId = $("case").value,
    runId = $("run").value;
  $("cases").replaceChildren();
  let count = 0;
  for (const c of cases.filter(
    (c) =>
      (!version || c.application_version === version) &&
      (!caseId || c.case_id === caseId),
  )) {
    const run = runId
      ? runs.find((r) => r.run_id === runId && r.case_id === c.case_id)
      : runs.find(
          (r) =>
            r.case_id === c.case_id &&
            (!version || r.application_version === version),
        );
    if (runId && !run) continue;
    const row = el("tr");
    row.append(
      el("td", c.case_id),
      el("td", run?.execution_mode || c.application_version),
      el("td", c.expected),
      el(
        "td",
        run
          ? Object.entries(run.actual || {})
              .map(
                ([k, v]) =>
                  `${k}: ${typeof v === "object" ? JSON.stringify(v) : v}`,
              )
              .join(" · ")
          : "Chưa có kết quả",
      ),
    );
    const cell = el("td");
    if (run) {
      const button = el("button");
      button.append(status(run.status));
      button.addEventListener("click", () =>
        detail(run.run_id).catch(showError),
      );
      cell.append(button);
    } else cell.append(status("NOT RUN"));
    row.append(cell);
    $("cases").append(row);
    count++;
  }
  if (!count) {
    const row = el("tr"),
      cell = el("td", "Chưa có case/lần chạy phù hợp.", "empty");
    cell.colSpan = 5;
    row.append(cell);
    $("cases").append(row);
  }
  if (runId) void detail(runId).catch(showError);
}
function showError(e) {
  $("dashboard-error").hidden = false;
  $("dashboard-error").textContent = e.message;
}
function runOptions() {
  const previous = $("run").value,
    version = $("version").value,
    caseId = $("case").value;
  $("run").replaceChildren(option("", "Lần mới nhất theo case"));
  for (const r of runs
    .filter(
      (r) =>
        (!version || r.application_version === version) &&
        (!caseId || r.case_id === caseId),
    )
    .slice(0, 100))
    $("run").append(
      option(r.run_id, `${r.case_id} · ${date(r.created_at)} · ${r.status}`),
    );
  if ([...$("run").options].some((o) => o.value === previous))
    $("run").value = previous;
}
async function refresh() {
  $("dashboard-error").hidden = true;
  try {
    await overview();
    [cases, runs] = await Promise.all([
      api("/api/evidence/cases"),
      api("/api/evidence/runs"),
    ]);
    if ($("case").options.length === 1)
      for (const c of cases) $("case").append(option(c.case_id, c.case_id));
    runOptions();
    renderCases();
    const b = runs.find((r) => r.case_id === "B0");
    $("baseline").textContent = b
      ? `Baseline B0: ${b.samples?.length || 0} requests · mean ${Number(b.mean_ms).toFixed(1)} ms · ${b.status} · ${date(b.created_at)}`
      : "Baseline B0: NOT RUN";
  } catch (e) {
    showError(e);
  }
}
for (const id of ["version", "case"])
  $(id).addEventListener("change", () => {
    $("version-current").textContent = $("version").value || "Tất cả";
    if (id === "version") $("version-menu").open = false;
    runOptions();
    renderCases();
  });
$("run").addEventListener("change", renderCases);
$("refresh").addEventListener("click", refresh);
void refresh();
setInterval(() => overview().catch(showError), 5000);
