(() => {
  const $ = (id) => document.getElementById(id),
    node = (tag, text, cls) => {
      const n = document.createElement(tag);
      if (text != null) n.textContent = String(text);
      if (cls) n.className = cls;
      return n;
    };
  const params = new URLSearchParams(location.search);
  const view = {
    tab: params.get("tab") === "demo" ? "demo" : "normal",
    caseId:
      params.get("case") || (params.get("tab") === "demo" ? "B0" : "CUSTOM"),
    run: params.get("run"),
    request: params.get("request"),
    job: params.get("job"),
  };
  let catalog = [],
    state = null,
    detail = null,
    provider = null,
    loading = false,
    again = false,
    busy = false,
    controlPending = false,
    revision = 0,
    summary = "",
    selectedPerTab = { normal: "CUSTOM", demo: "B0" },
    drafts = {},
    customMode = "QUEUE";
  let historyKey = "",
    detailKey = "",
    servicesKey = "";
  const time = (v) =>
    v
      ? new Date(v).toLocaleString("vi-VN", {
          timeZone: "Asia/Ho_Chi_Minh",
          hour12: false,
        })
      : "—";
  const clock = (v) =>
    v
      ? new Date(v).toLocaleTimeString("vi-VN", {
          timeZone: "Asia/Ho_Chi_Minh",
          hour12: false,
        })
      : "—";
  const modeLabel = (v) => (v === "SYNC" ? "Đồng bộ" : "Qua hàng đợi");
  const savedStateLabel = (state) =>
    ({
      DONE: "Hoàn thành",
      DEAD_LETTERED: "Đã chuyển vào hàng đợi lỗi",
      FAILED: "Đã dừng vì lỗi",
      QUEUED: "Đang chờ hoặc xử lý",
    })[state] ||
    state ||
    "—";
  function url() {
    const p = new URLSearchParams();
    if (view.tab === "demo") p.set("tab", "demo");
    if (view.tab === "demo" || view.caseId !== "CUSTOM")
      p.set("case", view.caseId);
    if (view.run) p.set("run", view.run);
    if (view.request) p.set("request", view.request);
    if (view.job) p.set("job", view.job);
    history.replaceState(null, "", p.size ? "/?" + p : "/");
  }
  async function api(path, body) {
    let r;
    try {
      r = await fetch(path, {
        method: body === undefined ? "GET" : "POST",
        headers:
          body === undefined
            ? {}
            : { "content-type": "application/json", "x-lab-action": "1" },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(360000),
      });
    } catch {
      throw new Error(
        "Chưa nhận được phản hồi. Hãy xem lịch sử trước khi gửi lại; yêu cầu trước có thể đã được tiếp nhận.",
      );
    }
    const d = await r.json();
    if (!r.ok) {
      const e = new Error(d.message || "Chưa thực hiện được thao tác.");
      e.payload = d;
      throw e;
    }
    return d;
  }
  function notice(message) {
    $("notice").textContent = message || "";
    $("notice").hidden = !message;
  }
  function caseSpec() {
    return (
      catalog.find((c) => c.id === view.caseId) ||
      catalog.find((c) => c.tab === view.tab)
    );
  }
  function manualCase() {
    return (
      view.tab === "demo" &&
      (view.caseId === "CUSTOM" || "marker" in (caseSpec() || {}))
    );
  }
  function selectCase(id, prefill = true) {
    const c = catalog.find((c) => c.id === id);
    if (!c) return;
    view.caseId = id;
    selectedPerTab[view.tab] = id;
    $("case").value = id;
    $("case-note").textContent = c.note;
    $("version").value = id === "CUSTOM" ? customMode : c.mode;
    $("version").disabled = id !== "CUSTOM";
    $("settings-version").textContent =
      $("version").value === "SYNC" ? "Đồng bộ" : "Hàng đợi";
    $("version-note").textContent =
      id === "CUSTOM"
        ? "Dùng cho link của bạn ở cả hai tab."
        : `Mẫu ${id} dùng ${modeLabel(c.mode)}. Chọn Link của bạn để tự đổi cách xử lý.`;
    $("demo-inputs").hidden = !manualCase();
    if (prefill) {
      $("youtube-url").value = c.url;
      $("count").value = c.count;
      $("marker").value = c.marker || "";
    }
    buttons();
    url();
  }
  function setTab(tab) {
    if (tab === view.tab) return;
    drafts[view.tab] = {
      caseId: view.caseId,
      run: view.run,
      request: view.request,
      job: view.job,
      fields: Object.fromEntries(
        ["youtube-url", "language", "length", "count", "marker"].map((id) => [
          id,
          $(id).value,
        ]),
      ),
    };
    view.tab = tab;
    revision++;
    view.run = null;
    view.request = null;
    view.job = null;
    detail = null;
    detailKey = "";
    historyKey = "";
    const draft = drafts[tab];
    view.caseId = draft?.caseId || selectedPerTab[tab];
    if (draft)
      for (const key of ["run", "request", "job"]) view[key] = draft[key];
    renderTab();
    if (draft)
      for (const [id, value] of Object.entries(draft.fields))
        $(id).value = value;
    buttons();
    url();
    void load();
  }
  function renderTab() {
    const demo = view.tab === "demo";
    document.body.dataset.tab = view.tab;
    $("normal-tab").setAttribute("aria-selected", String(!demo));
    $("demo-tab").setAttribute("aria-selected", String(demo));
    $("case-picker").hidden = !demo;
    $("services-panel").hidden = !demo;
    $("queue-panel").hidden = !demo;
    $("history-panel").hidden = !demo;
    $("section-eyebrow").textContent = demo
      ? "TỰ THAO TÁC · QUAN SÁT THỰC TẾ"
      : "YOUTUBE → Ý CHÍNH";
    $("section-title").textContent = demo
      ? "Chọn mẫu, quan sát xử lý."
      : "Tóm tắt một video.";
    $("section-description").textContent = demo
      ? "Chạy một mẫu hoặc dùng link riêng. Với mẫu dừng dịch vụ, bạn tự thao tác bên dưới."
      : "Dán link, chọn độ dài và đọc những ý chính từ phụ đề.";
    $("empty-description").textContent = demo
      ? "Chọn một mẫu để bắt đầu, hoặc mở lịch sử để xem lại kết quả. Bạn có thể mở phần theo dõi message bất cứ lúc nào."
      : "Dán link YouTube bên trái. Bản tóm tắt sẽ hiện ở đây.";
    $("case").replaceChildren();
    for (const c of catalog.filter((c) => demo || c.id === "CUSTOM")) {
      const o = node(
        "option",
        c.id === "CUSTOM" && demo ? "Link của bạn · tự thiết lập" : c.title,
      );
      o.value = c.id;
      $("case").append(o);
    }
    const wanted = catalog.find(
      (c) => c.id === view.caseId && (demo || c.id === "CUSTOM"),
    )
      ? view.caseId
      : selectedPerTab[view.tab];
    selectCase(wanted, true);
    renderDetail();
  }
  function runStatus(r) {
    if (r.jobs?.length !== undefined && Array.isArray(r.jobs)) {
      const js = r.jobs;
      if (js.length && js.every((j) => j.status === "DONE"))
        return ["Hoàn thành", ""];
      if (js.some((j) => ["FAILED", "DEAD_LETTERED"].includes(j.status)))
        return ["Có yêu cầu lỗi", "error"];
      if (r.error)
        return [
          r.error.code === "API_CONNECTION_LOST"
            ? "Kết nối bị gián đoạn"
            : r.case_id === "INVALID_MESSAGE"
              ? "Message không hợp lệ"
              : "Chưa hoàn tất",
          "error",
        ];
      if (js.some((j) => j.stage === "RETRY_WAIT"))
        return ["Chờ thử lại", "waiting"];
      return [js.length ? "Đang xử lý" : "Đang tiếp nhận", "waiting"];
    }
    if (r.jobs > 0 && r.done === r.jobs) return ["Hoàn thành", ""];
    if (r.failed > 0) return ["Có yêu cầu lỗi", "error"];
    if (r.error) return ["Chưa hoàn tất", "error"];
    return [r.jobs ? "Đang xử lý" : "Đang tiếp nhận", "waiting"];
  }
  function buttons() {
    const c = caseSpec();
    $("submit").disabled = busy;
    $("submit").textContent = busy
      ? "Đang gửi…"
      : manualCase()
        ? `Gửi ${$("count").value || 1} yêu cầu`
        : c?.id === "CUSTOM"
          ? "Tóm tắt video"
          : `Chạy mẫu ${c?.id || ""}${c?.count > 1 ? ` · ${c.count} yêu cầu` : ""}`;
    const running = state?.actions?.some((a) => a.status === "RUNNING");
    document
      .querySelectorAll("[data-service]")
      .forEach(
        (b) => (b.disabled = controlPending || running || !state?.lab_enabled),
      );
    $("restore-services").disabled =
      controlPending || running || !state?.lab_enabled;
  }
  function renderServices() {
    if (!state) return;
    $("connection").textContent = state.services.find(
      (s) => s.service === "api",
    )?.running
      ? "API đang hoạt động"
      : "API đang dừng";
    const key = JSON.stringify([
      state.services,
      state.actions?.map((a) => [a.id, a.status]),
    ]);
    if (key !== servicesKey) {
      servicesKey = key;
      $("services").replaceChildren();
      for (const s of state.services) {
        const n = node(
            "div",
            null,
            `service ${s.running ? "running" : "stopped"}`,
          ),
          text = node("div"),
          name = {
            api: "API",
            rabbitmq: "RabbitMQ",
            "worker-1": "Worker 1",
            "worker-2": "Worker 2",
          }[s.service];
        text.append(
          node("span", name, "service-name"),
          node(
            "span",
            s.running === null
              ? "Chưa xác định"
              : s.running
                ? "Đang hoạt động"
                : "Đã dừng",
            "service-state",
          ),
        );
        const b = node("button", s.running ? "Dừng" : "Khởi động");
        b.dataset.service = s.service;
        b.dataset.operation = s.running
          ? s.service === "rabbitmq"
            ? "stop"
            : "kill"
          : "start";
        b.addEventListener(
          "click",
          () => void serviceAction(s.service, b.dataset.operation),
        );
        n.append(text, b);
        $("services").append(n);
      }
      $("service-actions").replaceChildren();
      for (const a of state.actions) {
        $("service-actions").append(
          node(
            "li",
            `${clock(a.created_at)} · ${a.service === "all" ? "Tất cả dịch vụ" : a.service} · ${{ kill: "Dừng đột ngột", stop: "Dừng", start: "Khởi động", restore: "Khôi phục" }[a.operation]} · ${{ RUNNING: "Đang thực hiện", SUCCEEDED: "Đã thực hiện", FAILED: "Không thành công", INTERRUPTED: "Bị gián đoạn" }[a.status]}${a.error ? " — " + a.error : ""}`,
          ),
        );
      }
    }
    const q = state.queues;
    $("queue-strip").replaceChildren();
    if (q) {
      const main = q.find((x) => x.name === "summaries"),
        dlq = q.find((x) => x.name === "summaries.dlq"),
        retry = q
          .filter((x) => x.name.startsWith("summaries.retry"))
          .reduce((n, q) => n + (q.ready || 0), 0);
      for (const [label, value] of [
        ["Chờ bộ xử lý", main?.ready],
        ["Bộ xử lý đang giữ", main?.unacked],
        ["Chờ thử lại", retry],
        ["Đã dừng vì lỗi", dlq?.ready],
      ]) {
        const item = node("span");
        item.append(
          node("strong", value ?? "—"),
          document.createTextNode(label),
        );
        $("queue-strip").append(item);
      }
      $("queue-summary").textContent =
        `· ${main?.ready ?? "—"} chờ · ${main?.unacked ?? "—"} đang xử lý · ${retry} chờ thử lại · ${dlq?.ready ?? "—"} lỗi`;
    } else {
      $("queue-summary").textContent = "· Chưa đọc được hàng đợi";
      $("queue-strip").append(
        node(
          "span",
          state.services.find((s) => s.service === "rabbitmq")?.running ===
            false
            ? "RabbitMQ đang dừng — chưa đọc được số message."
            : "Chưa đọc được số message từ RabbitMQ.",
        ),
      );
    }
    const failed = state.actions.find((a) => a.status === "FAILED");
    $("service-notice").textContent =
      state.actions[0]?.status === "RUNNING"
        ? "Đang thực hiện thao tác bạn vừa chọn…"
        : failed && failed.id === state.actions[0]?.id
          ? failed.error
          : "";
    buttons();
  }
  async function serviceAction(service, operation) {
    if (controlPending) return;
    controlPending = true;
    buttons();
    notice("");
    try {
      await api(`/api/services/${service}/${operation}`, {
        request_id: crypto.randomUUID(),
        ...(detail?.id ? { run_id: detail.id } : {}),
      });
      await load();
    } catch (e) {
      notice(e.message);
    } finally {
      controlPending = false;
      buttons();
    }
  }
  function renderHistory(rows) {
    $("history-count").textContent = rows.length
      ? `· ${rows.length} lần gần đây`
      : "";
    const key = JSON.stringify([rows, view.run]);
    if (key === historyKey) return;
    historyKey = key;
    $("history").replaceChildren();
    $("history-empty").hidden = rows.length > 0;
    for (const r of rows) {
      const tr = node("tr");
      tr.classList.toggle("selected", r.id === view.run);
      tr.tabIndex = 0;
      tr.dataset.runId = r.id;
      const a = node("td", time(r.created_at)),
        b = node("td"),
        title = node(
          "button",
          r.video_title || "Video YouTube",
          "history-title",
        );
      b.append(title, node("span", r.youtube_url, "history-url"));
      const c = node(
          "td",
          catalog.find((x) => x.id === r.case_id)?.title || r.case_id,
        ),
        d = node("td"),
        [text, cls] = runStatus(r);
      d.append(node("span", text, "status " + cls));
      tr.append(a, b, c, d);
      tr.addEventListener("click", () => chooseRun(r.id));
      tr.addEventListener("keydown", (e) => {
        if (e.target === tr && e.key === "Enter") chooseRun(r.id);
      });
      $("history").append(tr);
    }
  }
  let queueKey = "";
  function renderQueueMessages(items) {
    const key = JSON.stringify(items);
    if (key === queueKey) return;
    queueKey = key;
    $("queue-messages").replaceChildren();
    $("queue-empty").hidden = items.length > 0;
    for (const item of items) {
      const tr = node("tr"),
        video = node("td"),
        state = node("td");
      const button = node(
        "button",
        item.video_title || "Video YouTube",
        "history-title",
      );
      if (item.run_id)
        button.addEventListener("click", () => chooseRun(item.run_id));
      else button.disabled = true;
      video.append(
        button,
        node(
          "span",
          item.message_id
            ? "Message …" + item.message_id.slice(-8)
            : "Chưa có message",
          "history-url",
        ),
      );
      state.append(node("span", item.label));
      if (item.last_error?.message)
        state.append(node("p", item.last_error.message, "hint"));
      tr.append(video, state, node("td", clock(item.updated_at)));
      $("queue-messages").append(tr);
    }
  }
  function chooseRun(id) {
    revision++;
    view.run = id;
    view.request = null;
    view.job = null;
    detailKey = "";
    url();
    void load();
  }
  function renderMarkdown(text) {
    const f = document.createDocumentFragment();
    for (const line of text.split("\n")) {
      const h = /^#{1,3}\s/.test(line);
      f.append(
        node(
          h ? "h3" : "p",
          h ? line.replace(/^#{1,3}\s/, "") : line.replace(/^[-*]\s/, "• "),
        ),
      );
    }
    return f;
  }
  function jobHeld(j) {
    if (!j?.held) return false;
    const service = state?.services?.find((s) => s.service === j.worker);
    return (
      !!service?.running &&
      (!j.marker_at ||
        new Date(service.started_at).getTime() <=
          new Date(j.marker_at).getTime())
    );
  }
  function renderDetail() {
    const r = detail;
    $("reading-empty").hidden = !!r;
    $("run-panel").hidden = !r;
    if (!r) return;
    const key = JSON.stringify([
      r,
      view.job,
      view.tab,
      state?.services?.map((s) => [s.service, s.running]),
    ]);
    if (key === detailKey) return;
    detailKey = key;
    const jobs = r.jobs || [],
      j =
        jobs.find((j) => j.id === view.job) ||
        jobs.find((j) => j.summary) ||
        jobs[0];
    summary = j?.summary || "";
    $("run-label").textContent =
      view.tab === "normal"
        ? "Ý CHÍNH TỪ PHỤ ĐỀ"
        : `${catalog.find((c) => c.id === r.case_id)?.title || r.case_id} · ${modeLabel(r.execution_mode)}`;
    $("video-title").textContent = j?.video_title || "Video YouTube";
    $("video-link").textContent = r.youtube_url;
    $("video-link").href = r.youtube_url;
    $("run-time").textContent =
      `${time(r.created_at)}${view.tab === "demo" ? " · Đã tự lưu" : ""}${r.calls ? ` · ${r.calls} lời gọi AI thật` : ""}`;
    $("run-actions").hidden = view.tab !== "demo";
    $("message-actions").hidden = view.tab !== "demo";
    const [status, cls] = runStatus(r);
    $("run-status").textContent = status;
    $("run-status").className = "status " + cls;
    const error =
      j &&
      (["FAILED", "DEAD_LETTERED"].includes(j.status) ||
        j.stage === "RETRY_WAIT")
        ? j.last_error
        : r.error;
    $("run-error").hidden = !error;
    $("run-error").textContent = error
      ? `${j?.notice || error.message || "Chưa thể hoàn tất yêu cầu."}${error.code ? " [" + error.code + "]" : ""}`
      : "";
    $("clear-fault").hidden = !(r.case_id === "F4" && r.faults_enabled);
    $("fault-note").textContent = ["F2", "F4"].includes(r.case_id)
      ? r.faults_enabled
        ? "Lỗi của mẫu được chèn trước lời gọi AI và được ghi rõ trong diễn biến."
        : "Đã gỡ lỗi của mẫu. Việc xử lý lại do bạn chủ động chọn."
      : "";
    $("job-picker").hidden = jobs.length <= 1;
    $("selected-job").replaceChildren();
    for (const x of jobs) {
      const o = node(
        "option",
        `Bản ${x.version}${x.id === r.latest_job_id && x.summary ? " · Mới nhất" : ""} · ${time(x.summary_at || x.created_at)} · ${x.status_label}`,
      );
      o.value = x.id;
      $("selected-job").append(o);
    }
    $("selected-job").value = j?.id || "";
    $("result-meta").textContent = j
      ? `Bản ${j.version}${j.id === r.latest_job_id && j.summary ? " · Mới nhất đã hoàn thành" : ""} · Tạo: ${time(j.created_at)}${j.summary_at ? " · Hoàn thành: " + time(j.summary_at) + " · Sau " + Math.max(0, Math.round((new Date(j.summary_at) - new Date(j.created_at)) / 1000)) + " giây" : ""}`
      : "";
    $("view-latest").hidden = !j || j.id === r.latest_job_id;
    $("copy").hidden = !summary;
    $("summary-text").hidden = !summary;
    $("result-empty").hidden = !!summary;
    $("summary-text").replaceChildren(
      ...(summary ? [renderMarkdown(summary)] : []),
    );
    $("result-caption").textContent = summary ? "BẢN TÓM TẮT" : "KẾT QUẢ";
    $("result-empty").textContent = error
      ? "Chưa có bản tóm tắt cho yêu cầu này."
      : j && jobHeld(j)
        ? `Yêu cầu đang giữ ở ${j.worker}. Bạn có thể tự dừng dịch vụ hoặc bấm tiếp tục xử lý.`
        : j?.state === "unconfirmed"
          ? "Yêu cầu đã lưu nhưng chưa xác nhận gửi vào hàng đợi. Khởi động dịch vụ không tự gửi lại yêu cầu này."
          : "Đang chờ xử lý và lưu bản tóm tắt…";
    $("retry-job").hidden = !j?.can_retry;
    $("retry-job").dataset.jobId = j?.id || "";
    $("release-job").hidden = !jobHeld(j);
    $("release-job").dataset.jobId = j?.id || "";
    $("redeliver-job").hidden = !(
      view.tab === "demo" &&
      r.case_id === "DUPLICATE" &&
      j?.status === "DONE"
    );
    $("redeliver-job").dataset.jobId = j?.id || "";
    $("messages-panel").hidden = view.tab !== "demo";
    $("message-count").textContent = `${jobs.length} message/yêu cầu`;
    $("messages").replaceChildren();
    for (const x of jobs) {
      const tr = node("tr");
      tr.dataset.jobId = x.id;
      const held = jobHeld(x);
      tr.append(
        node(
          "td",
          `Bản ${x.version} · ` +
            (x.message_id ? "…" + x.message_id.slice(-8) : "Đồng bộ"),
          "mono",
        ),
        node(
          "td",
          held
            ? x.worker === "api"
              ? "Giữ tại API · chưa gửi"
              : "Đang giữ tại worker"
            : x.status_label,
        ),
        node("td", x.worker || "—"),
        node("td", clock(x.updated_at)),
      );
      tr.addEventListener("click", () => {
        view.job = x.id;
        detailKey = "";
        url();
        renderDetail();
      });
      $("messages").append(tr);
    }
    $("story").replaceChildren();
    for (const e of r.story || []) {
      const li = node("li");
      li.append(node("time", time(e.at)), node("strong", e.text));
      if (e.description) li.append(node("p", e.description));
      $("story").append(li);
    }
    renderJobData(j, r);
  }
  function renderJobData(j, r) {
    $("job-data").replaceChildren();
    const fields = j
      ? [
          ["Công việc", j.id],
          ["Message", j.message_id || "Không qua broker"],
          ["Trạng thái", j.status_label],
          ["Kết quả", j.summary ? "Đã có bản tóm tắt" : "Chưa có bản tóm tắt"],
          [
            "Lý do dừng",
            j.status === "DONE"
              ? "—"
              : j.terminal_reason === "RETRIES_EXHAUSTED"
                ? "Đã hết lượt thử lại"
                : j.terminal_reason === "PERMANENT_ERROR"
                  ? "Lỗi vĩnh viễn"
                  : j.terminal_reason === "SYNC_FAILURE"
                    ? "Đồng bộ gặp lỗi"
                    : "—",
          ],
          ["Số lần gọi AI thật", j.calls],
        ]
      : [
          ["Công việc", "Chưa xác định (message không hợp lệ)"],
          ["Message", r.broker_events?.[0]?.message_id || "Đang chờ broker"],
          ["Lý do", r.error?.message || "Đang tiếp nhận"],
        ];
    for (const [label, value] of fields)
      $("job-data").append(node("dt", label), node("dd", value));
    $("attempt-rows").replaceChildren();
    $("attempt-count").textContent = `· ${j?.attempt_rows?.length || 0} lượt`;
    for (const a of j?.attempt_rows || []) {
      const tr = node("tr"),
        decision = a.decision;
      tr.append(
        node(
          "td",
          a.result === "DUPLICATE"
            ? "Nhận lại"
            : `${a.turn_no}/${j.max_attempts || r.max_attempts}${a.replay_generation ? " · Sau gửi lại" : ""}`,
        ),
        node("td", a.worker_id === "api-v0" ? "API" : a.worker_id),
        node("td", time(a.started_at)),
        node(
          "td",
          a.result === "SUCCEEDED"
            ? "Thành công"
            : a.result === "DUPLICATE"
              ? "Đã xong trước đó"
              : a.result === "CRASHED"
                ? "Tiến trình đã dừng"
                : a.error_label || a.error_code || "Đang xử lý",
        ),
        node(
          "td",
          decision?.event === "RETRY_CONFIRMED"
            ? `Đã hẹn thử lại sau ${decision.detail.delay_ms / 1000} giây`
            : decision?.event === "DLQ_CONFIRMED"
              ? "Đã chuyển vào hàng đợi lỗi"
              : ["SUCCEEDED", "DUPLICATE"].includes(a.result)
                ? "Xác nhận hoàn tất"
                : "—",
        ),
      );
      $("attempt-rows").append(tr);
    }
    $("call-rows").replaceChildren();
    $("calls-count").textContent = `· ${j?.calls || 0}`;
    $("calls-empty").textContent = j?.calls
      ? ""
      : "Chưa gọi AI thật. Lượt lỗi kiểm thử được ghi riêng trong diễn biến.";
    for (const c of j?.call_rows || []) {
      const tr = node("tr");
      tr.append(
        node("td", time(c.request_started_at)),
        node("td", c.http_status || "Chưa có phản hồi"),
        node(
          "td",
          c.outcome === "SUCCEEDED"
            ? "Thành công"
            : c.outcome === "FAILED"
              ? "Không thành công"
              : "Đang chờ kết quả",
        ),
      );
      $("call-rows").append(tr);
    }
    const replay = j?.replays?.at(-1);
    $("replay-details").hidden = !replay;
    $("replay-rows").replaceChildren();
    if (replay) {
      const b = replay.before_state,
        a = replay.after_state;
      for (const [label, before, after] of [
        ["Công việc", b?.job?.id, a?.job?.id],
        ["Message", b?.job?.message_id, a?.job?.message_id],
        [
          "Trạng thái",
          savedStateLabel(b?.job?.status),
          a ? savedStateLabel(a.job?.status) : "Đang xử lý",
        ],
        [
          "Bản tóm tắt",
          b?.summary ? "Đã có" : "Chưa có",
          a ? (a.summary ? "Đã có" : "Chưa có") : "Đang xử lý",
        ],
        ["Lượt xử lý", b?.attempts, a?.attempts],
        ["Lời gọi AI thật", b?.calls, a?.calls],
        [
          "Ghi nhận lúc",
          time(b?.captured_at),
          a ? time(a.captured_at) : "Chưa hoàn tất",
        ],
      ]) {
        const tr = node("tr");
        tr.append(
          node("td", label),
          node("td", before ?? "—"),
          node("td", after ?? "Đang xử lý"),
        );
        $("replay-rows").append(tr);
      }
    }
  }
  async function load() {
    if (loading) {
      again = true;
      return;
    }
    loading = true;
    const gen = revision;
    try {
      const demo = view.tab === "demo";
      const [s, h, messages] = await Promise.all([
        api("/api/workspace/state"),
        demo && $("history-panel").open ? api("/api/workspace/history") : null,
        demo && $("queue-panel").open
          ? api("/api/workspace/messages?filter=" + $("message-filter").value)
          : null,
      ]);
      if (gen !== revision) return;
      state = s;
      if (view.request) {
        try {
          const found = await api(
            "/api/workspace/requests/" + encodeURIComponent(view.request),
          );
          if (gen !== revision) return;
          view.run = found.run_id;
          view.request = null;
          url();
        } catch {}
      }
      const d = view.run
        ? await api("/api/workspace/runs/" + encodeURIComponent(view.run))
        : null;
      if (gen !== revision) return;
      detail = d;
      renderServices();
      if (h) renderHistory(h);
      if (messages)
        renderQueueMessages([
          ...messages.items,
          ...messages.invalid_messages.map((m) => ({
            ...m,
            video_title: "Message không hợp lệ",
            label: "Đã chuyển vào hàng đợi lỗi",
            last_error: {
              message:
                m.error_code === "MISSING_JOB_ID"
                  ? "Message thiếu job_id; không thử lại."
                  : "Message sai cấu trúc; không thử lại.",
            },
          })),
        ]);
      renderDetail();
    } catch (e) {
      notice(e.message);
    } finally {
      loading = false;
      if (again) {
        again = false;
        void load();
      }
    }
  }
  function llmInput() {
    if ($("credential-source").value !== "user") return undefined;
    return {
      base_url: $("provider-url").value,
      api_style: $("api-style").value,
      model: $("provider-model").value,
      api_key: $("provider-key").value,
    };
  }
  async function submit(e) {
    e.preventDefault();
    if (busy) return;
    busy = true;
    buttons();
    notice("");
    const requestId = crypto.randomUUID(),
      snapshot = {
        request_id: requestId,
        tab: view.tab,
        case_id: view.caseId,
        youtube_url: $("youtube-url").value,
        execution_mode: $("version").value,
        options: { language: $("language").value, length: $("length").value },
        max_real_calls: Number($("budget").value),
        ...(manualCase()
          ? { marker: $("marker").value, count: Number($("count").value) }
          : {}),
        llm: llmInput(),
      };
    $("provider-key").value = "";
    view.request = requestId;
    view.run = null;
    view.job = null;
    revision++;
    detail = null;
    detailKey = "";
    url();
    renderDetail();
    try {
      if (manualCase()) await api("/api/services/claim", {});
      const result = await api("/api/workspace/runs", snapshot);
      if (view.request === requestId) {
        view.run = result.run_id;
        view.request = null;
        url();
      }
      await load();
    } catch (e) {
      if (e.payload?.run_id && view.request === requestId) {
        view.run = e.payload.run_id;
        view.request = null;
        url();
      } else if (e.payload && view.request === requestId) {
        view.request = null;
        url();
      }
      notice(e.message);
      await load();
    } finally {
      busy = false;
      $("provider-key").value = "";
      buttons();
    }
  }
  $("normal-tab").addEventListener("click", () => setTab("normal"));
  $("demo-tab").addEventListener("click", () => setTab("demo"));
  $("case").addEventListener("change", () => selectCase($("case").value));
  $("version").addEventListener("change", () => {
    customMode = $("version").value;
    $("settings-version").textContent =
      customMode === "SYNC" ? "Đồng bộ" : "Hàng đợi";
  });
  for (const id of ["queue-panel", "history-panel"])
    $(id).addEventListener("toggle", () => {
      if ($(id).open) void load();
    });
  $("message-filter").addEventListener("change", () => void load());
  document.addEventListener(
    "invalid",
    (event) => {
      if ($("settings").contains(event.target)) $("settings").open = true;
    },
    true,
  );
  document.addEventListener("click", (event) => {
    if (!$("settings").contains(event.target)) $("settings").open = false;
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") $("settings").open = false;
  });
  $("count").addEventListener("input", buttons);
  $("marker").addEventListener("change", () => {
    if ($("marker").value === "after_job_commit_before_publish")
      $("count").value = 1;
    buttons();
  });
  $("summary-form").addEventListener("submit", submit);
  $("refresh").addEventListener("click", () => void load());
  $("restore-services").addEventListener(
    "click",
    () => void serviceAction("all", "restore"),
  );
  $("selected-job").addEventListener("change", () => {
    view.job = $("selected-job").value;
    detailKey = "";
    url();
    renderDetail();
  });
  $("view-latest").addEventListener("click", () => {
    if (detail?.latest_run_id && detail.latest_run_id !== detail.id) {
      chooseRun(detail.latest_run_id);
      return;
    }
    view.job = null;
    detailKey = "";
    url();
    renderDetail();
  });
  $("redeliver-job").addEventListener("click", async () => {
    const button = $("redeliver-job");
    button.disabled = true;
    try {
      const r = await api(
        `/api/workspace/jobs/${button.dataset.jobId}/redeliver`,
        {},
      );
      notice(r.message);
      await load();
    } catch (e) {
      notice(e.message);
    } finally {
      button.disabled = false;
    }
  });
  $("clear-fault").addEventListener("click", async () => {
    try {
      await api(`/api/workspace/runs/${detail.id}/clear-fault`, {});
      await load();
    } catch (e) {
      notice(e.message);
    }
  });
  $("retry-job").addEventListener("click", async () => {
    const b = $("retry-job");
    b.disabled = true;
    try {
      await api(`/api/workspace/jobs/${b.dataset.jobId}/retry`, {});
      await load();
    } catch (e) {
      notice(e.message);
    } finally {
      b.disabled = false;
    }
  });
  $("release-job").addEventListener("click", async () => {
    const b = $("release-job");
    b.disabled = true;
    try {
      await api(`/api/services/jobs/${b.dataset.jobId}/release`, {});
      await load();
    } catch (e) {
      notice(e.message);
    } finally {
      b.disabled = false;
    }
  });
  $("copy").addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(summary);
      $("copy").textContent = "Đã sao chép";
      setTimeout(() => ($("copy").textContent = "Sao chép"), 1500);
    } catch {
      notice("Bạn có thể chọn và sao chép trực tiếp bản tóm tắt.");
    }
  });
  $("credential-source").addEventListener("change", () => {
    $("byok-fields").hidden = $("credential-source").value !== "user";
    for (const id of ["provider-url", "provider-model", "provider-key"])
      $(id).required = $("credential-source").value === "user";
  });
  function providerChosen() {
    const p = provider?.presets.find(
      (p) => p.id === $("provider-preset").value,
    );
    if (p) {
      $("provider-url").value = p.base_url;
      $("api-style").value = p.api_style;
      $("provider-model").value = p.model;
    }
  }
  $("provider-preset").addEventListener("change", providerChosen);
  void api("/api/providers")
    .then((p) => {
      provider = p;
      $("default-provider").textContent =
        `${new URL(p.defaults.base_url).hostname} · ${p.defaults.model}`;
      for (const x of [
        ...p.presets,
        { id: "custom", name: "Endpoint tương thích khác" },
      ]) {
        const o = node("option", x.name);
        o.value = x.id;
        $("provider-preset").append(o);
      }
      $("provider-preset").value =
        p.presets.find((x) => x.base_url === p.defaults.base_url)?.id ||
        "custom";
      providerChosen();
    })
    .catch(() => {
      $("default-provider").textContent =
        "Cấu hình mặc định nằm trên server. Khởi động API để xem kết nối.";
    });
  void api("/api/workspace/catalog")
    .then((c) => {
      catalog = c;
      if (view.caseId !== "CUSTOM") view.tab = "demo";
      renderTab();
      void load();
    })
    .catch((e) => notice(e.message));
  setInterval(() => void load(), 2500);
})();
