(() => {
  const $ = (id) => document.getElementById(id);
  const el = (tag, text, cls) => {
    const n = document.createElement(tag);
    if (text !== undefined && text !== null) n.textContent = String(text);
    if (cls) n.className = cls;
    return n;
  };
  const params = new URLSearchParams(location.search);
  const view = {
    caseId: params.get("case") || null,
    runId: params.get("run") || null,
    messageId: params.get("message") || null,
    executionId: params.get("execution") || null,
    version: params.get("version") || "",
    search: params.get("search") || "",
    status: params.get("status") || "",
    history: params.get("history") === "1",
    offset: 0,
    tab: params.get("tab") === "observed" ? "observed" : "expected",
  };
  let catalog = [],
    runs = [],
    lab,
    overview,
    page,
    execution,
    runData,
    messageData,
    busy = false,
    loading = false,
    queued = false,
    revision = 0,
    follow = false;
  let caseKey = "",
    runKey = "",
    detailKey = "",
    storyKey = "";
  const stateLabels = {
    waiting: "Chờ xử lý",
    processing: "Đang xử lý",
    retrying: "Chờ thử lại",
    attention: "Cần xử lý lỗi",
    done: "Hoàn thành",
    unconfirmed: "Chưa xác nhận gửi",
  };
  const clock = (value) =>
    value
      ? new Date(value).toLocaleTimeString("vi-VN", {
          timeZone: "Asia/Ho_Chi_Minh",
          hour12: false,
        })
      : "—";
  const date = (value) =>
    value
      ? new Date(value).toLocaleString("vi-VN", {
          timeZone: "Asia/Ho_Chi_Minh",
          hour12: false,
        })
      : "—";
  const short = (id) => (id ? `…${id.slice(-6)}` : "");
  const caseById = (id) => catalog.find((c) => c.id === id);
  async function api(path, body) {
    const r = await fetch(path, {
      method: body === undefined ? "GET" : "POST",
      headers:
        body === undefined
          ? {}
          : { "content-type": "application/json", "x-lab-action": "1" },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(20000),
    });
    const data = await r.json();
    if (!r.ok)
      throw new Error(
        data.message || "Chưa thể tải dữ liệu. Hãy thử cập nhật lại.",
      );
    return data;
  }
  let loadError = false;
  function error(e, kind = "action") {
    loadError = kind === "load";
    $("dashboard-error").textContent =
      e instanceof TypeError || e.name === "TimeoutError"
        ? kind === "load"
          ? "Tạm mất kết nối với API. Trang sẽ tự cập nhật khi kết nối trở lại."
          : "Mất kết nối trong khi gửi thao tác. Hãy cập nhật dữ liệu để xem kết quả trước khi thử lại."
        : e.message;
    $("dashboard-error").hidden = false;
  }
  function url() {
    const u = new URL(location.href);
    u.search = "";
    for (const [key, value] of Object.entries({
      case: view.caseId,
      run: view.runId,
      message: view.messageId,
      execution: view.executionId,
      version: view.version,
      search: view.search,
      status: view.status,
      history: view.history ? "1" : null,
      tab: view.tab === "observed" ? "observed" : null,
    }))
      if (value) u.searchParams.set(key, value);
    history.replaceState(null, "", u);
  }
  function mobile(tab) {
    document.querySelector(".workspace").dataset.mobileView = tab;
    document.querySelectorAll("[data-mobile-tab]").forEach((b) => {
      if (b.dataset.mobileTab === tab) b.setAttribute("aria-current", "page");
      else b.removeAttribute("aria-current");
    });
  }
  function change(fn) {
    fn();
    revision++;
    view.offset = 0;
    detailKey = "";
    url();
    void load();
  }
  function chooseCase(id) {
    change(() => {
      follow = false;
      view.caseId = id;
      view.runId = null;
      view.messageId = null;
      view.tab = "expected";
      view.status = "";
      if (!lab?.active) view.executionId = null;
    });
    mobile(id ? "detail" : "messages");
  }
  function chooseMessage(id) {
    change(() => {
      follow = false;
      view.messageId = id;
      view.tab = "observed";
    });
    mobile("detail");
  }
  function chooseRun(id) {
    change(() => {
      view.runId = id || null;
      view.messageId = null;
      follow = false;
      if (id) {
        const r = runs.find((r) => r.id === id);
        if (r) {
          view.caseId = r.case_id;
          view.history = true;
        }
      }
      view.tab = "observed";
    });
    mobile("messages");
  }
  function renderCases() {
    const key = JSON.stringify([catalog, view.version]);
    if (key !== caseKey) {
      caseKey = key;
      $("case-list").replaceChildren();
      const visible = catalog.filter(
        (c) => !view.version || c.mode === view.version,
      );
      $("case-count").textContent = visible.length;
      for (const [name, match] of [
        ["Tự động", (c) => c.kind === "auto" && !c.variant],
        ["Demo & xử lý trực tiếp", (c) => c.kind === "demo"],
        ["Biến thể", (c) => c.variant],
      ]) {
        const group = visible.filter(match);
        if (!group.length) continue;
        $("case-list").append(el("h3", name, "case-group-label"));
        for (const c of group) {
          const b = el("button", null, "case-button");
          b.dataset.caseId = c.id;
          b.append(
            el("span", c.id, `case-code ${c.id.length > 5 ? "long" : ""}`),
          );
          const text = el("span", c.title, "case-name");
          text.append(
            el(
              "span",
              `${c.mode}${c.kind === "demo" ? " · thao tác trên UI" : ""}`,
              "case-mode",
            ),
          );
          b.append(text);
          b.addEventListener("click", () => chooseCase(c.id));
          $("case-list").append(b);
        }
      }
      if (!visible.length)
        $("case-list").append(
          el("p", "Không có ca ở phiên bản này.", "sidebar-note"),
        );
    }
    document.querySelectorAll("[data-case-id]").forEach((b) => {
      const selected = b.dataset.caseId === view.caseId;
      b.classList.toggle("selected", selected);
      b.setAttribute("aria-pressed", String(selected));
    });
    $("all-messages").classList.toggle("selected", !view.caseId);
    $("version-current").textContent = view.version || "Tất cả";
  }
  function renderHeader() {
    const h = overview?.health;
    const ready =
      h &&
      ["api", "postgres", "rabbitmq"].every((k) => h[k] === "ok") &&
      h.workers?.filter((w) => w.healthy).length >= 2 &&
      h.llm?.configured;
    $("health-summary").textContent = ready
      ? "Hệ thống sẵn sàng"
      : lab?.active?.kind === "DEMO"
        ? "Demo: có thành phần đang dừng"
        : "Cần kiểm tra kết nối";
    $("health-dot").classList.toggle("attention", !ready);
    $("system-info").replaceChildren();
    for (const [name, value] of [
      ["Tiếp nhận yêu cầu", h?.api === "ok" ? "Đã kết nối" : "Chưa kết nối"],
      ["Lưu trữ", h?.postgres === "ok" ? "Đã kết nối" : "Chưa kết nối"],
      ["Bộ phân phối", h?.rabbitmq === "ok" ? "Đã kết nối" : "Chưa kết nối"],
      [
        "Bộ xử lý",
        `${h?.workers?.filter((w) => w.healthy).length || 0}/2 đang hoạt động`,
      ],
      ["Dịch vụ AI", h?.llm?.configured ? "Đã cấu hình" : "Chưa cấu hình"],
    ]) {
      const r = el("div", null, "system-line");
      r.append(el("span", name), el("span", value));
      $("system-info").append(r);
    }
    $("broker-info").replaceChildren();
    for (const q of overview.queues || []) {
      const title =
        q.name === "summaries"
          ? "Đang chờ giao việc"
          : q.name === "summaries.dlq"
            ? "Đang giữ ở danh sách lỗi"
            : "Đang chờ thử lại";
      const r = el("div", null, "system-line");
      r.append(
        el("span", title),
        el("span", `${q.ready ?? "—"} chờ · ${q.unacked ?? "—"} đã giao`),
      );
      $("broker-info").append(r);
    }
    $("updated").textContent = `Cập nhật ${clock(overview.captured_at)}`;
    const selected = caseById(view.caseId);
    $("list-title").textContent = selected ? selected.title : "Tất cả messages";
    $("list-description").textContent = selected
      ? `${selected.id} · ${selected.goal}`
      : "Chọn một message để xem diễn biến xử lý.";
    $("settings-caption").textContent =
      `API thật · tối đa ${$("lab-call-budget").value} lần`;
    $("lab-provider").textContent = lab.provider.configured
      ? `Dùng dịch vụ ${new URL(lab.provider.base_url).hostname} · ${lab.provider.model}.`
      : "Cần cấu hình key AI trên server trước khi chạy.";
    $("lab-cost").textContent =
      `Chạy cả bộ cần tối thiểu ${lab.default_minimum_calls} lời gọi thành công với video ngắn. Giới hạn áp dụng cho cả lượt, kể cả lần gọi lỗi; có thể phát sinh phí.`;
    $("run-all").textContent = `Chạy bộ ${lab.default_cases.length} ca`;
  }
  function renderRunSelector() {
    const visible = runs
      .filter(
        (r) =>
          (!view.caseId || r.case_id === view.caseId) &&
          (!view.version || caseById(r.case_id)?.mode === view.version) &&
          (view.history || !r.archived || r.id === view.runId),
      )
      .map((r) =>
        r.id === runData?.id ? { ...r, conclusion: runData.conclusion } : r,
      );
    const key = JSON.stringify([visible, view.runId]);
    if (key !== runKey) {
      runKey = key;
      const first = el(
        "option",
        view.history ? "Tất cả lịch sử đang xem" : "Hoạt động hiện tại",
      );
      first.value = "";
      $("run-selector").replaceChildren(first);
      for (const r of visible) {
        const op = el(
          "option",
          `${r.case_id} · ${date(r.created_at)} · ${r.conclusion.label}${r.archived ? " · Đã lưu" : ""}`,
        );
        op.value = r.id;
        $("run-selector").append(op);
      }
      $("run-selector").value = view.runId || "";
    }
    $("history-toggle").setAttribute("aria-pressed", String(view.history));
    $("scope-note").textContent = view.runId
      ? "Đang xem một lần chạy"
      : view.history
        ? "Bao gồm dữ liệu đã lưu"
        : "Chỉ hoạt động chưa lưu";
  }
  function renderTable() {
    for (const [key, label] of [
      ["", "Tất cả"],
      ...Object.entries(stateLabels),
    ]) {
      let b = [...$("status-tabs").children].find(
        (b) => b.dataset.status === key,
      );
      if (!b) {
        b = el("button", label, "status-tab");
        b.type = "button";
        b.dataset.status = key;
        b.append(el("span"));
        b.addEventListener("click", () =>
          change(() => {
            view.status = key;
            view.messageId = null;
          }),
        );
        $("status-tabs").append(b);
      }
      b.setAttribute("aria-selected", String(view.status === key));
      b.querySelector("span").textContent = page.counts[key || "all"] || 0;
    }
    const existing = new Map(
      [...$("messages").children].map((r) => [r.dataset.messageId, r]),
    );
    for (const [rowIndex, m] of page.items.entries()) {
      let row = existing.get(m.id);
      if (!row) {
        row = el("tr");
        row.dataset.messageId = m.id;
        row.tabIndex = 0;
        row.setAttribute("aria-label", `Xem diễn biến: ${m.video_title}`);
        const title = el("button", null, "message-title");
        title.addEventListener("click", (e) => {
          e.stopPropagation();
          chooseMessage(m.id);
        });
        const a = el("td");
        a.append(title, el("div", null, "message-subtitle"));
        const b = el("td");
        b.append(el("span", null, "state-pill"));
        row.append(a, b, el("td"), el("td"));
        row.addEventListener("click", () => chooseMessage(m.id));
        row.addEventListener("keydown", (e) => {
          if (e.target === row && ["Enter", " "].includes(e.key)) {
            e.preventDefault();
            chooseMessage(m.id);
          }
        });
      }
      existing.delete(m.id);
      row.classList.toggle("selected", view.messageId === m.id);
      row.setAttribute("aria-selected", String(view.messageId === m.id));
      row.querySelector(".message-title").textContent = m.video_title;
      row.querySelector(".message-subtitle").textContent =
        `${m.case_id || "Yêu cầu người dùng"} · ${m.message_id ? short(m.message_id) : "Xử lý trực tiếp"}${m.legacy ? " · Báo cáo cũ" : ""}`;
      const pill = row.querySelector(".state-pill");
      pill.textContent = m.status_label;
      pill.className = `state-pill ${m.status}`;
      row.children[2].textContent = String(m.attempts);
      row.children[3].textContent = clock(m.updated_at);
      row.children[3].title = date(m.updated_at);
      if ($("messages").children[rowIndex] !== row)
        $("messages").insertBefore(
          row,
          $("messages").children[rowIndex] || null,
        );
    }
    for (const row of existing.values()) row.remove();
    $("message-empty").hidden = page.items.length > 0;
    $("messages").closest("table").hidden = page.items.length === 0;
    const filtered = !!view.search || !!view.status;
    $("empty-title").textContent = filtered
      ? "Không có message khớp bộ lọc"
      : view.history
        ? "Chưa có dữ liệu ở phạm vi này"
        : "Chưa có hoạt động mới";
    $("empty-description").textContent = filtered
      ? "Thử bỏ tìm kiếm hoặc chọn trạng thái khác."
      : view.history
        ? "Chọn một lần chạy khác để xem lại diễn biến."
        : "Chọn một ca bên trái, đọc mong đợi rồi chạy thử. Bạn cũng có thể xem lại lịch sử.";
    $("empty-history").hidden = view.history;
    $("message-page").textContent = page.total
      ? `${page.offset + 1}–${Math.min(page.offset + page.limit, page.total)} trong ${page.total} yêu cầu`
      : "0 yêu cầu";
    $("message-prev").disabled = page.offset === 0;
    $("message-next").disabled = page.offset + page.limit >= page.total;
  }
  function renderExecution() {
    $("execution").hidden = !execution;
    if (!execution) return;
    const completed = execution.results.length,
      total = execution.case_ids.length;
    $("execution-status").textContent =
      {
        RUNNING: "Đang kiểm tra",
        PASS: "Đúng như mong đợi",
        FAIL: "Khác mong đợi",
        INTERRUPTED: "Bị gián đoạn",
      }[execution.status] || "Đang đối chiếu";
    $("execution-message").textContent =
      `${completed}/${total} ca đã đối chiếu${execution.current_case ? ` · Đang chạy ${execution.current_case}` : ""}`;
    $("execution-progress").max = Math.max(total, 1);
    $("execution-progress").value = completed;
    $("execution-error").hidden = !["FAIL", "INTERRUPTED"].includes(
      execution.status,
    );
    $("execution-error").textContent = execution.message || "";
  }
  function renderStory(story) {
    const key = JSON.stringify(story);
    if (key === storyKey) return;
    storyKey = key;
    $("story").replaceChildren();
    for (const item of story?.items || []) {
      const li = el("li", null, item.tone);
      const t = el("time", clock(item.at));
      t.dateTime = item.at;
      t.title = date(item.at);
      li.append(t, el("strong", item.text));
      if (item.description) li.append(el("p", item.description));
      if (!view.messageId && item.job_id) {
        const b = el("button", `Xem message ${short(item.job_id)}`);
        b.addEventListener("click", () => chooseMessage(item.job_id));
        li.append(b);
      }
      $("story").append(li);
    }
    $("story-heading").hidden = !story?.items?.length;
    $("story-note").textContent = story?.truncated
      ? "Đang hiển thị 200 diễn biến gần nhất. Chọn một message để xem riêng công việc đó."
      : "";
  }
  function renderDemoBanner() {
    const d = lab?.demo,
      active = lab?.active?.kind === "DEMO";
    $("demo-banner").hidden = !active;
    if (!active || !d) return;
    $("demo-banner-title").textContent =
      `Demo ${d.case_id} · ${{ RUNNING: "Đang thực hiện thao tác", WAITING_OPERATOR: "Đang chờ bạn bấm bước tiếp theo", FAIL: "Cần kiểm tra và khôi phục", INTERRUPTED: "Bị gián đoạn" }[d.status] || "Đang trình diễn"}`;
    $("demo-banner-message").textContent =
      d.message ||
      "Chọn Mở demo để tiếp tục. Tải lại trang không lặp thao tác.";
  }
  function renderDemo(selected) {
    const isDemo = selected?.kind === "demo";
    $("demo-controls").hidden = !isDemo;
    if (!isDemo) return;
    const d = lab?.demo;
    const matches =
      d?.case_id === selected.id && (!view.runId || view.runId === d.run_id);
    const active = matches && lab?.active?.id === d.id;
    $("start-demo").hidden = active;
    $("start-demo").textContent = matches ? "Bắt đầu demo mới" : "Bắt đầu demo";
    $("demo-progress").textContent = matches
      ? `${Math.min(d.step + 1, d.steps.length)}/${d.steps.length} bước · ${{ RUNNING: "Đang thao tác", WAITING_OPERATOR: "Chờ bạn thực hiện", PASS: "Đã hoàn tất", FAIL: "Có điều chưa khớp", STOPPED: "Đã dừng", INTERRUPTED: "Bị gián đoạn" }[d.status]}`
      : "THAO TÁC TỪNG BƯỚC";
    $("demo-observe").textContent =
      matches && d.steps[d.step]
        ? d.steps[d.step].observe
        : "Bấm bắt đầu để mở lượt trình diễn. Sau đó bạn tự chọn thời điểm thực hiện từng bước trên dashboard.";
    $("demo-next").hidden = !active || !d.steps[d.step];
    $("demo-next").textContent =
      active && d.steps[d.step] ? d.steps[d.step].label : "";
    $("demo-message").textContent =
      matches && d.status !== "WAITING_OPERATOR" ? d.message : "";
    $("demo-observations").replaceChildren();
    if (matches)
      for (const o of d.observations)
        $("demo-observations").append(el("li", `${clock(o.at)} · ${o.text}`));
    $("restore-demo").hidden =
      !matches || ["PASS", "STOPPED"].includes(d.status);
    $("restore-hint").hidden = $("restore-demo").hidden;
  }
  function renderDetail() {
    const selected = caseById(
      view.caseId || messageData?.case_id || runData?.case_id,
    );
    const key = JSON.stringify([
      selected?.id,
      runData,
      messageData,
      view.tab,
      lab?.demo,
      lab?.active,
    ]);
    $("detail-empty").hidden = !!selected || !!messageData;
    $("detail").hidden = !selected && !messageData;
    if (key === detailKey) {
      buttons();
      return;
    }
    detailKey = key;
    $("detail-kicker").textContent = selected
      ? `${selected.id} · ${selected.mode}${selected.kind === "demo" ? " · DEMO" : ""}`
      : "YÊU CẦU NGƯỜI DÙNG";
    $("detail-title").textContent =
      selected?.title || messageData?.video_title || "";
    $("detail-goal").textContent =
      selected?.goal || "Theo dõi các bước công việc đã thực hiện.";
    $("case-actions").hidden = !selected;
    $("run-case").hidden = selected?.kind !== "auto";
    $("run-case").dataset.runCase = selected?.id || "";
    $("case-cost").textContent = selected
      ? `${selected.minimum_real_calls} lời gọi AI thật tối thiểu khi hoàn tất. ${selected.kind === "demo" ? "Bạn tự bấm từng bước và quan sát kết quả." : "Có thể phát sinh phí."}`
      : "";
    $("demo-guide").hidden = selected?.kind !== "demo";
    renderDemo(selected);
    $("demo-steps").replaceChildren();
    if (selected?.kind === "demo")
      for (const text of selected.steps)
        $("demo-steps").append(el("li", text.replaceAll("worker", "bộ xử lý")));
    $("expected-steps").replaceChildren();
    const comparisons =
      runData && runData.case_id === selected?.id ? runData.comparison : null;
    for (const [i, text] of (selected?.expected || []).entries()) {
      const c = comparisons?.[i];
      const li = el("li", text, c?.state || "pending");
      li.append(el("span", c?.label || "Chờ đối chiếu", "step-label"));
      $("expected-steps").append(li);
    }
    $("expected-note").textContent = !selected
      ? "Công việc này không thuộc một ca kiểm thử. Mở “Đã ghi nhận” để xem diễn biến."
      : !runData
        ? "Đây là điều cần xảy ra. Chọn một lần chạy hoặc chạy ca này để đối chiếu."
        : "Chỉ đánh dấu đã xác nhận khi có kết quả kiểm tra; lỗi của công việc có thể là điều case cần chứng minh.";
    $("expected-view").hidden = view.tab !== "expected";
    $("observed-view").hidden = view.tab !== "observed";
    $("expected-tab").setAttribute(
      "aria-selected",
      String(view.tab === "expected"),
    );
    $("observed-tab").setAttribute(
      "aria-selected",
      String(view.tab === "observed"),
    );
    const conclusion = runData?.conclusion;
    $("case-conclusion").hidden = !conclusion;
    $("case-conclusion").className = `conclusion ${conclusion?.tone || ""}`;
    $("conclusion-title").textContent = conclusion?.label || "";
    $("conclusion-description").textContent = conclusion?.description || "";
    $("observed-empty").hidden = !!runData || !!messageData;
    $("message-focus").hidden = !messageData;
    $("observed-facts").replaceChildren();
    for (const text of messageData?.facts || runData?.observed || [])
      $("observed-facts").append(el("li", text));
    if (messageData) {
      $("message-focus-title").textContent = messageData.video_title;
      $("message-focus-status").textContent =
        `${messageData.status_label} · ${messageData.attempts} lượt xử lý · ${messageData.calls} lời gọi AI thật`;
      $("message-focus-error").hidden = !messageData.error;
      $("message-focus-error").textContent = messageData.error || "";
      $("retry-message").hidden = !messageData.retry.allowed;
      $("retry-hint").textContent =
        messageData.status === "attention" ? messageData.retry.reason : "";
      $("summary-section").hidden = !messageData.summary;
      $("summary-text").textContent = messageData.summary || "";
      $("message-identifiers").replaceChildren();
      for (const [label, value] of [
        ["Message", messageData.message_id],
        ["Công việc", messageData.id],
        ["Lần chạy", messageData.run_id],
        ["Được tạo", date(messageData.created_at)],
      ])
        if (value)
          $("message-identifiers").append(el("dt", label), el("dd", value));
      $("copy-message").textContent = messageData.message_id
        ? "Sao chép mã message"
        : "Sao chép mã công việc";
    }
    renderStory(messageData?.story || runData?.story || null);
    $("reports-section").hidden = !runData?.reports?.length;
    $("report-links").replaceChildren();
    for (const report of runData?.reports || []) {
      const a = el("a", report.label);
      a.href = report.url;
      a.target = "_blank";
      a.rel = "noopener";
      $("report-links").append(a);
    }
    buttons();
  }
  function buttons() {
    const disabled = busy || !!lab?.active || !lab?.enabled;
    $("run-all").disabled = disabled;
    $("run-case").disabled = disabled;
    $("lab-video-url").disabled = busy || !!lab?.active;
    $("lab-call-budget").disabled = busy || !!lab?.active;
    $("retry-message").disabled = busy || !!lab?.active;
    $("start-demo").disabled = disabled;
    $("demo-next").disabled = busy || lab?.demo?.status !== "WAITING_OPERATOR";
    $("restore-demo").disabled =
      busy ||
      lab?.demo?.status === "RUNNING" ||
      (!!lab?.active && lab.active.id !== lab?.demo?.id);
    const archived = runs.find((r) => r.id === view.runId)?.archived;
    $("cleanup").disabled =
      busy ||
      !!lab?.active ||
      !lab?.controls_enabled ||
      !!archived ||
      (!view.runId && !!view.caseId) ||
      (!view.runId && !page?.counts?.all);
    $("cleanup").textContent = view.runId
      ? "Lưu lần chạy này"
      : "Lưu tất cả hoạt động";
    $("archive-hint").textContent = archived
      ? "Lần chạy này đã được lưu vào lịch sử."
      : view.caseId && !view.runId
        ? "Chọn một lần chạy ở phía trên để lưu riêng ca đó."
        : view.runId
          ? "Chỉ lưu lần chạy đang xem; các lần chạy khác được giữ nguyên."
          : "Áp dụng cho tất cả hoạt động hiện tại. Giữ lại kết quả, diễn biến và các yêu cầu chưa gửi được.";
  }
  async function load() {
    if (loading) {
      queued = true;
      return;
    }
    loading = true;
    const current = revision;
    try {
      const [s, o, c, rs] = await Promise.all([
        api("/api/lab/state"),
        api("/api/evidence/overview"),
        catalog.length ? Promise.resolve(catalog) : api("/api/monitor/catalog"),
        api("/api/monitor/runs"),
      ]);
      if (current !== revision) return;
      const first = !lab;
      lab = s;
      overview = o;
      catalog = c;
      runs = rs;
      if (view.caseId && !caseById(view.caseId)) view.caseId = null;
      if (first) {
        $("lab-video-url").value = s.default_video_url;
        $("lab-call-budget").value = s.default_call_budget;
      }
      const execId = s.active?.kind === "TEST" ? s.active.id : view.executionId;
      execution = execId
        ? s.execution?.id === execId
          ? s.execution
          : await api(`/api/lab/executions/${encodeURIComponent(execId)}`)
        : null;
      if (current !== revision) return;
      if (follow && execution) {
        const id = execution.current_case || execution.results.at(-1)?.case_id;
        if (id) {
          view.caseId = id;
          view.messageId = null;
        }
      }
      if (execution?.status === "RUNNING") {
        $("lab-video-url").value = execution.youtube_url;
        $("lab-call-budget").value = execution.max_real_calls;
      }
      if (s.active?.kind === "DEMO" && s.demo) {
        $("lab-video-url").value = s.demo.youtube_url;
        $("lab-call-budget").value = s.demo.max_real_calls;
      }
      if (
        execution &&
        (follow || s.active?.id === execution.id) &&
        !view.messageId
      ) {
        const live = runs.find(
          (r) => r.execution_id === execution.id && r.case_id === view.caseId,
        );
        if (live) view.runId = live.id;
      }
      if (view.runId && runs.find((r) => r.id === view.runId)?.archived)
        view.history = true;
      const query = new URLSearchParams({
        limit: "20",
        offset: String(view.offset),
      });
      if (view.caseId) query.set("case_id", view.caseId);
      if (view.runId) query.set("run_id", view.runId);
      if (view.version) query.set("mode", view.version);
      if (view.status) query.set("view", view.status);
      if (view.search) query.set("search", view.search);
      if (view.history) query.set("include_archived", "1");
      const [p, rd, md] = await Promise.all([
        api(`/api/monitor/messages?${query}`),
        view.runId
          ? api(`/api/monitor/runs/${encodeURIComponent(view.runId)}`)
          : Promise.resolve(null),
        view.messageId
          ? api(`/api/monitor/messages/${encodeURIComponent(view.messageId)}`)
          : Promise.resolve(null),
      ]);
      if (current !== revision) return;
      page = p;
      view.offset = p.offset;
      runData = rd;
      messageData = md;
      if (messageData?.run_id && !runData) {
        try {
          runData = await api(
            `/api/monitor/runs/${encodeURIComponent(messageData.run_id)}`,
          );
        } catch {
          runData = null;
        }
      }
      if (current !== revision) return;
      if (loadError) {
        $("dashboard-error").hidden = true;
        loadError = false;
      }
      renderHeader();
      renderCases();
      renderRunSelector();
      renderTable();
      renderExecution();
      renderDemoBanner();
      renderDetail();
      buttons();
      url();
    } catch (e) {
      if (current === revision) error(e, "load");
    } finally {
      loading = false;
      if (queued) {
        queued = false;
        void load();
      }
    }
  }
  async function run(caseId) {
    if (busy || lab?.active) return;
    if (
      !$("lab-video-url").reportValidity() ||
      !$("lab-call-budget").reportValidity()
    ) {
      $("settings-menu").open = true;
      return;
    }
    busy = true;
    buttons();
    $("dashboard-error").hidden = true;
    try {
      const result = await api("/api/lab/executions", {
        case_id: caseId,
        youtube_url: $("lab-video-url").value,
        max_real_calls: Number($("lab-call-budget").value),
      });
      revision++;
      view.executionId = result.id;
      view.caseId = caseId === "ALL" ? result.case_ids[0] : caseId;
      view.runId = null;
      view.messageId = null;
      view.history = false;
      view.version = "";
      $("version").value = "";
      view.search = "";
      view.status = "";
      view.offset = 0;
      view.tab = "expected";
      $("message-search").value = "";
      follow = true;
      detailKey = "";
      url();
      mobile("messages");
      await load();
    } catch (e) {
      error(e);
    } finally {
      busy = false;
      buttons();
    }
  }
  $("version").value = view.version;
  $("message-search").value = view.search;
  $("all-messages").addEventListener("click", () => chooseCase(null));
  $("resume-demo").addEventListener("click", () => {
    const d = lab?.demo;
    if (!d) return;
    change(() => {
      follow = false;
      view.caseId = d.case_id;
      view.runId = d.run_id;
      view.messageId = null;
      view.executionId = null;
      view.version = "";
      $("version").value = "";
      view.history = false;
      view.tab = "observed";
    });
    mobile("detail");
  });
  $("start-demo").addEventListener("click", async () => {
    if (busy || lab?.active) return;
    $("settings-menu").open = true;
    if (
      !$("lab-video-url").reportValidity() ||
      !$("lab-call-budget").reportValidity()
    )
      return;
    $("settings-menu").open = false;
    busy = true;
    buttons();
    $("dashboard-error").hidden = true;
    try {
      const d = await api("/api/demos", {
        case_id: view.caseId,
        youtube_url: $("lab-video-url").value,
        max_real_calls: Number($("lab-call-budget").value),
      });
      change(() => {
        follow = false;
        view.runId = d.run_id;
        view.messageId = null;
        view.executionId = null;
        view.history = false;
        view.version = "";
        view.search = "";
        view.status = "";
        $("version").value = "";
        $("message-search").value = "";
      });
      mobile("detail");
    } catch (e) {
      error(e);
    } finally {
      busy = false;
      buttons();
    }
  });
  async function demoAction(recover) {
    const d = lab?.demo;
    if (busy || !d || d.status === "RUNNING") return;
    busy = true;
    buttons();
    $("dashboard-error").hidden = true;
    try {
      const next = await api(
        `/api/demos/${encodeURIComponent(d.id)}/${recover ? "restore" : "step"}`,
        recover ? {} : { step: d.step },
      );
      lab.demo = next;
      detailKey = "";
      renderDetail();
      await load();
    } catch (e) {
      error(e);
    } finally {
      busy = false;
      buttons();
    }
  }
  $("demo-next").addEventListener("click", () => void demoAction(false));
  $("restore-demo").addEventListener("click", () => void demoAction(true));
  $("run-all").addEventListener("click", () => run("ALL"));
  $("run-case").addEventListener("click", () =>
    run($("run-case").dataset.runCase),
  );
  $("version").addEventListener("change", () => {
    change(() => {
      view.version = $("version").value;
      view.caseId = null;
      view.runId = null;
      view.messageId = null;
      follow = false;
    });
    $("version-menu").open = false;
  });
  $("run-selector").addEventListener("change", () =>
    chooseRun($("run-selector").value),
  );
  const toggleHistory = () =>
    change(() => {
      view.history = !view.history;
      view.runId = null;
      view.messageId = null;
      follow = false;
    });
  $("history-toggle").addEventListener("click", toggleHistory);
  $("empty-history").addEventListener("click", toggleHistory);
  let searchTimer;
  $("message-search").addEventListener("input", () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(
      () =>
        change(() => {
          view.search = $("message-search").value.trim();
          view.messageId = null;
        }),
      250,
    );
  });
  $("message-filters").addEventListener("submit", (e) => {
    e.preventDefault();
    clearTimeout(searchTimer);
    change(() => {
      view.search = $("message-search").value.trim();
      view.messageId = null;
    });
  });
  $("message-prev").addEventListener("click", () => {
    revision++;
    view.offset = Math.max(0, view.offset - 20);
    void load();
  });
  $("message-next").addEventListener("click", () => {
    revision++;
    view.offset += 20;
    void load();
  });
  $("expected-tab").addEventListener("click", () => {
    view.tab = "expected";
    detailKey = "";
    url();
    renderDetail();
  });
  $("observed-tab").addEventListener("click", () => {
    view.tab = "observed";
    detailKey = "";
    url();
    renderDetail();
  });
  $("refresh").addEventListener("click", () => void load());
  document
    .querySelectorAll("[data-mobile-tab]")
    .forEach((b) =>
      b.addEventListener("click", () => mobile(b.dataset.mobileTab)),
    );
  $("lab-call-budget").addEventListener("input", () => {
    $("settings-caption").textContent =
      `API thật · tối đa ${$("lab-call-budget").value} lần`;
  });
  $("copy-message").addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(
        messageData.message_id || messageData.id,
      );
      $("copy-message").textContent = "Đã sao chép";
    } catch {
      $("cleanup-message").textContent =
        "Hãy chọn và sao chép mã trong phần đối chiếu.";
    }
  });
  $("retry-message").addEventListener("click", async () => {
    if (busy || !messageData?.retry.allowed) return;
    busy = true;
    buttons();
    try {
      const r = await api(
        `/api/monitor/messages/${encodeURIComponent(messageData.id)}/retry`,
        {},
      );
      $("cleanup-message").textContent = r.message;
      await load();
    } catch (e) {
      error(e);
    } finally {
      busy = false;
      buttons();
    }
  });
  $("cleanup").addEventListener("click", async () => {
    if (busy || lab?.active) return;
    busy = true;
    buttons();
    $("cleanup-message").textContent = "Đang lưu hoạt động vào lịch sử…";
    try {
      const r = await api(
        "/api/lab/cleanup",
        view.runId ? { run_id: view.runId } : {},
      );
      revision++;
      view.runId = null;
      view.messageId = null;
      view.executionId = null;
      view.history = false;
      follow = false;
      detailKey = "";
      url();
      $("cleanup-message").textContent =
        `Đã lưu ${r.archived_jobs} công việc và lấy ${r.removed_messages} message ra khỏi danh sách lỗi. Kết quả và diễn biến vẫn được giữ.`;
      await load();
    } catch (e) {
      $("cleanup-message").textContent = e.message;
    } finally {
      busy = false;
      buttons();
    }
  });
  void load();
  setInterval(() => void load(), 2500);
})();
