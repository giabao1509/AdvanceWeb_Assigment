(() => {
  const $ = (id) => document.getElementById(id);
  const node = (tag, text, cls) => {
    const n = document.createElement(tag);
    if (text != null) n.textContent = text;
    if (cls) n.className = cls;
    return n;
  };
  const time = (value) =>
    value
      ? new Date(value).toLocaleString("vi-VN", {
          timeZone: "Asia/Ho_Chi_Minh",
        })
      : "—";
  const labels = {
    RUNNING: "Đang chạy",
    PASS: "Đạt",
    FAIL: "Chưa đạt",
    INTERRUPTED: "Bị gián đoạn",
  };
  let state,
    overview,
    execution,
    busy = false,
    loading = false,
    detailGeneration = 0;
  let selectedId = new URLSearchParams(location.search).get("execution");
  let renderedResults = "",
    renderedActivity = "";
  async function api(path, body) {
    const response = await fetch(path, {
      method: body === undefined ? "GET" : "POST",
      headers:
        body === undefined
          ? {}
          : { "content-type": "application/json", "x-lab-action": "1" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const data = await response.json();
    if (!response.ok)
      throw new Error(data.message || data.code || "Không tải được dữ liệu.");
    return data;
  }
  function error(e) {
    $("dashboard-error").textContent = e.message;
    $("dashboard-error").hidden = false;
  }
  function selectExecution(id) {
    selectedId = id;
    const url = new URL(location.href);
    if (id) url.searchParams.set("execution", id);
    else url.searchParams.delete("execution");
    history.replaceState(null, "", url);
  }
  async function run(caseId) {
    if (busy || state?.active) return;
    if (
      !$("lab-video-url").reportValidity() ||
      !$("lab-call-budget").reportValidity()
    )
      return;
    busy = true;
    buttons();
    $("dashboard-error").hidden = true;
    try {
      execution = await api("/api/lab/executions", {
        case_id: caseId,
        youtube_url: $("lab-video-url").value,
        max_real_calls: Number($("lab-call-budget").value),
      });
      selectExecution(execution.id);
      await load();
    } catch (e) {
      error(e);
    } finally {
      busy = false;
      buttons();
    }
  }
  function buttons() {
    const disabled = busy || !!state?.active || !state?.enabled;
    $("run-all").disabled = disabled;
    $("cleanup").disabled = busy || !!state?.active || !state?.controls_enabled;
    $("lab-video-url").disabled = busy || !!state?.active;
    $("lab-call-budget").disabled = busy || !!state?.active;
    document
      .querySelectorAll("[data-run-case]")
      .forEach((b) => (b.disabled = disabled));
  }
  function renderCases() {
    const version = $("version").value;
    $("version-current").textContent = version || "Tất cả";
    for (const id of ["auto-cases", "variant-cases", "demo-cases"])
      $(id).replaceChildren();
    for (const c of state.catalog.filter(
      (c) => !version || c.mode === version,
    )) {
      const card = node("article", null, "case-card");
      card.dataset.caseId = c.id;
      card.append(
        node("span", `${c.id} · ${c.mode}`, "eyebrow"),
        node("h3", c.title),
        node("p", c.description, "muted help"),
      );
      card.append(
        node(
          "p",
          `API thật: tối thiểu ${c.minimum_real_calls} lời gọi thành công.`,
          "muted small",
        ),
      );
      if (c.kind === "auto") {
        const button = node("button", "Chạy bài này");
        button.type = "button";
        button.dataset.runCase = c.id;
        button.addEventListener("click", () => run(c.id));
        card.append(button);
      } else {
        const details = node("details");
        details.append(node("summary", "Cách trình diễn"));
        const list = node("ol");
        for (const step of c.steps) list.append(node("li", step));
        details.append(list);
        card.append(details);
      }
      $(
        c.kind === "demo"
          ? "demo-cases"
          : c.variant
            ? "variant-cases"
            : "auto-cases",
      ).append(card);
    }
    $("run-all").textContent = `Chạy toàn bộ ${state.default_cases.length} bài`;
    buttons();
  }
  function renderExecution() {
    $("execution").hidden = !execution;
    if (!execution) return;
    const completed = execution.results.length,
      total = execution.case_ids.length;
    $("execution-title").textContent =
      total === 1
        ? state.catalog.find((c) => c.id === execution.case_ids[0])?.title ||
          "Lượt kiểm thử"
        : "Lượt kiểm thử tự động";
    $("execution-status").textContent =
      labels[execution.status] || execution.status;
    $("execution-status").className =
      `badge ${execution.status === "PASS" ? "pass" : execution.status === "RUNNING" ? "" : "fail"}`;
    $("execution-progress").max = total;
    $("execution-progress").value = completed;
    const current = state.catalog.find((c) => c.id === execution.current_case);
    $("execution-message").textContent =
      execution.status === "RUNNING"
        ? `Đã xong ${completed}/${total} bài.${current ? ` Đang kiểm tra: ${current.title.toLowerCase()} (${current.id}).` : " Đang chuẩn bị…"}`
        : execution.message;
    $("execution-time").textContent =
      `Bắt đầu ${time(execution.created_at)}${execution.finished_at ? ` · Kết thúc ${time(execution.finished_at)}` : " · Bạn có thể tải lại trang để tiếp tục theo dõi."}${execution.youtube_url ? ` · Video: ${execution.youtube_url} · Giới hạn: ${execution.max_real_calls} lời gọi thật` : ""}`;
    const resultsKey = JSON.stringify([execution.id, execution.results]);
    if (resultsKey === renderedResults) return;
    renderedResults = resultsKey;
    $("execution-results").replaceChildren();
    for (const r of execution.results) {
      const row = node("div", null, "result-row");
      row.append(
        node(
          "strong",
          `${r.case_id} · ${state.catalog.find((c) => c.id === r.case_id)?.title || r.case_id}`,
        ),
        node(
          "span",
          `${labels[r.status]} · ${r.assertions.filter((a) => a.passed).length}/${r.assertions.length} điều kiện`,
        ),
      );
      const b = node("button", "Xem bằng chứng");
      b.addEventListener("click", () => showDetail(r.run_id));
      row.append(b);
      $("execution-results").append(row);
    }
  }
  function renderOverview(messages) {
    const h = overview.health;
    const unhealthy =
      !h ||
      ["api", "postgres", "rabbitmq"].some((k) => h[k] !== "ok") ||
      !h.llm?.configured ||
      h.workers?.filter((w) => w.healthy).length < 2;
    $("health-summary").textContent = unhealthy
      ? "Hệ thống chưa sẵn sàng hoàn toàn. Kiểm tra kết nối và worker trước khi chạy."
      : "Hệ thống sẵn sàng · API, database, broker và worker đã kết nối.";
    $("health-summary").className = unhealthy
      ? "health-line warning"
      : "health-line";
    $("updated").textContent = `Cập nhật ${time(overview.captured_at)}`;
    const counts = new Map(
      (overview.jobs || []).map((r) => [r.status, r.count]),
    );
    const qs = overview.queues;
    const main = qs?.find((q) => q.name === "summaries"),
      dlq = qs?.find((q) => q.name === "summaries.dlq");
    const retry = qs
      ?.filter((q) => q.name.startsWith("summaries.retry"))
      .reduce((n, q) => n + (q.ready || 0), 0);
    $("metrics").replaceChildren();
    for (const [label, value] of [
      ["Chờ trong queue", main?.ready ?? "—"],
      ["Đang được worker giữ", main?.unacked ?? "—"],
      ["Chờ thử lại", retry ?? "—"],
      ["Cần xử lý (DLQ)", dlq?.ready ?? "—"],
    ]) {
      const metric = node("div", null, "metric");
      metric.append(node("strong", value), node("span", label));
      $("metrics").append(metric);
    }
    $("queue-note").textContent =
      `Số liệu broker dùng chung cho mọi lượt. ${counts.get("DONE") || 0} công việc đã xong, ${counts.get("QUEUED") || 0} chưa hoàn tất trong lượt theo dõi hiện tại.`;
    const activityKey = JSON.stringify(messages.messages);
    if (activityKey === renderedActivity) return;
    renderedActivity = activityKey;
    const expanded = new Set(
      [...$("activity").querySelectorAll("details[open]")].map(
        (row) => row.dataset.jobId,
      ),
    );
    $("activity").replaceChildren();
    if (!messages.messages.length)
      $("activity").append(
        node(
          "p",
          "Chưa có hoạt động mới. Chọn một bài kiểm thử ở trên để bắt đầu.",
          "empty",
        ),
      );
    for (const m of messages.messages.slice(0, 12)) {
      const row = node("details", null, "activity-item");
      row.dataset.jobId = m.job_id;
      row.open = expanded.has(m.job_id);
      const summary = node("summary");
      const status =
        m.status === "DONE"
          ? "Đã tóm tắt xong"
          : m.status === "DEAD_LETTERED"
            ? "Đã dừng vì lỗi"
            : m.stage === "RETRY_WAIT"
              ? "Đang chờ thử lại"
              : !m.published_at
                ? "Đã lưu, chưa xác nhận gửi vào queue"
                : m.attempt_count
                  ? "Worker đang xử lý"
                  : "Đang chờ worker";
      summary.append(
        node("strong", status),
        node(
          "span",
          `${m.provider_mode === "mock" ? "Lịch sử mock" : "API thật"} · ${m.execution_mode} · ${time(m.activity_at)}`,
          "muted small",
        ),
      );
      row.append(summary);
      row.append(
        node(
          "p",
          `${m.attempt_count} lần xử lý${m.error_code ? ` · Lỗi: ${m.error_code}` : ""}.`,
        ),
        node(
          "p",
          `Message: ${m.message_id || "V0 (sync)"}\nJob: ${m.job_id}\nRun: ${m.test_run_id || "Yêu cầu người dùng"}\nTạo lúc: ${time(m.created_at)}\nGửi vào queue: ${time(m.published_at)}\nNhận xử lý: ${time(m.delivered_at)}\nChuyển DLQ: ${time(m.dlq_at)}`,
          "ids",
        ),
      );
      $("activity").append(row);
    }
  }
  async function load() {
    if (loading) return;
    loading = true;
    try {
      const [next, o, m] = await Promise.all([
        api("/api/lab/state"),
        api("/api/evidence/overview"),
        api("/api/evidence/messages?state=all&limit=12&include_sync=1"),
      ]);
      const catalogChanged = !state;
      state = next;
      if (catalogChanged) {
        $("lab-video-url").value = state.default_video_url;
        $("lab-call-budget").value = state.default_call_budget;
      }
      $("lab-provider").textContent = state.provider.configured
        ? `Provider: ${state.provider.base_url} · Model: ${state.provider.model}. Dùng key mặc định của server.`
        : "Chưa có API key thật. Hãy cấu hình OPENAI_API_KEY trong .env rồi khởi động lại stack.";
      overview = o;
      if (state.active?.kind === "TEST") selectExecution(state.active.id);
      execution = selectedId
        ? state.execution?.id === selectedId
          ? state.execution
          : await api(`/api/lab/executions/${encodeURIComponent(selectedId)}`)
        : state.execution;
      if (execution && !selectedId) selectExecution(execution.id);
      if (execution?.status === "RUNNING") {
        $("lab-video-url").value = execution.youtube_url;
        $("lab-call-budget").value = execution.max_real_calls;
      }
      if (catalogChanged) renderCases();
      renderExecution();
      renderOverview(m);
      buttons();
    } catch (e) {
      error(e);
    } finally {
      loading = false;
    }
  }
  async function showDetail(id) {
    const generation = ++detailGeneration;
    try {
      const r = await api(`/api/evidence/runs/${encodeURIComponent(id)}`);
      if (generation !== detailGeneration) return;
      $("detail").hidden = false;
      $("detail-title").textContent = `${r.case_id} · ${labels[r.status]}`;
      $("detail-provider").textContent =
        r.provider_mode === "real"
          ? "API thật · xem llm_invocations trong snapshots"
          : "Lịch sử mock (trước khi chuyển sang API thật)";
      $("detail-id").textContent = `${time(r.created_at)} · ${r.run_id}`;
      $("expected").textContent = JSON.stringify(r.expected, null, 2);
      $("actual").textContent = JSON.stringify(r.actual, null, 2);
      $("assertions").replaceChildren();
      for (const a of r.assertions)
        $("assertions").append(
          node("p", `${a.passed ? "✓" : "✕"} ${a.name}`, "assertion"),
        );
      $("timeline").textContent = "Đang tải các lần xử lý…";
      $("artifacts").replaceChildren();
      $("raw").textContent = "";
      const links = await api(
        `/api/evidence/runs/${encodeURIComponent(id)}/artifacts`,
      );
      if (generation !== detailGeneration) return;
      for (const item of links) {
        const a = node("a", item.name);
        a.href = item.url;
        a.target = "_blank";
        a.rel = "noopener";
        $("artifacts").append(a);
      }
      const attempts = await Promise.all(
        (r.evidence?.job_ids || []).map((job) =>
          api(`/summaries/${encodeURIComponent(job)}/attempts`),
        ),
      );
      if (generation !== detailGeneration) return;
      $("timeline").replaceChildren();
      for (const a of attempts.flat())
        $("timeline").append(
          node(
            "p",
            `Lần ${a.attempt_no} · ${a.worker_id} · ${a.result || "Đang xử lý"} · ${time(a.started_at)}${a.error_code ? ` · ${a.error_code}` : ""}`,
            "attempt",
          ),
        );
      $("raw").textContent = "Mở snapshots.json ở trên để xem bản chụp đầy đủ.";
      $("detail").scrollIntoView({ behavior: "smooth", block: "start" });
    } catch (e) {
      error(e);
    }
  }
  $("history").addEventListener("toggle", async () => {
    if (!$("history").open) return;
    try {
      const runs = await api("/api/evidence/runs");
      $("history-run").replaceChildren(node("option", "Chọn để xem…"));
      $("history-run").firstChild.value = "";
      for (const r of runs) {
        const option = node(
          "option",
          `${r.case_id} · ${labels[r.status]} · ${r.provider_mode === "real" ? "API thật" : "mock lịch sử"} · ${time(r.created_at)}`,
        );
        option.value = r.run_id;
        $("history-run").append(option);
      }
      $("history-empty").textContent = runs.length
        ? ""
        : "Chưa có bằng chứng được lưu.";
    } catch (e) {
      error(e);
    }
  });
  $("history-run").addEventListener("change", () => {
    if ($("history-run").value) void showDetail($("history-run").value);
  });
  $("cleanup").addEventListener("click", async () => {
    if (busy || state?.active) return;
    busy = true;
    buttons();
    $("cleanup-message").textContent = "Đang dọn message cũ…";
    try {
      const r = await api("/api/lab/cleanup", {});
      selectExecution(null);
      execution = null;
      $("detail").hidden = true;
      $("cleanup-message").textContent =
        `Đã dọn ${r.removed_messages} message, chuyển ${r.archived_jobs} công việc vào lịch sử. Sẵn sàng cho lượt mới.`;
      await load();
    } catch (e) {
      $("cleanup-message").textContent = e.message;
    } finally {
      busy = false;
      buttons();
    }
  });
  $("run-all").addEventListener("click", () => run("ALL"));
  $("version").addEventListener("change", () => {
    renderCases();
    window.dispatchEvent(new Event("dashboard-version-change"));
  });
  $("refresh").addEventListener("click", () => load());
  void load();
  setInterval(() => void load(), 2000);
})();
