(() => {
  const $ = (id) => document.getElementById(id);
  const el = (tag, text, cls) => {
    const n = document.createElement(tag);
    if (text != null) n.textContent = text;
    if (cls) n.className = cls;
    return n;
  };
  const state = {
    tab: "summary",
    pane: "overview",
    job: null,
    event: null,
    library: null,
    offset: 0,
    events: [],
    dispatches: [],
    jobs: [],
    catalog: [],
    providers: [],
    demo: null,
    runs: [],
    activeRun: null,
    workspaceReady: false,
    inflightJobs: 0,
    runPane: "timeline",
  };
  const params = new URLSearchParams(location.search);
  state.tab = ["summary", "library", "demo"].includes(params.get("tab"))
    ? params.get("tab")
    : "summary";
  state.job = params.get("job");
  state.event = params.get("event");
  if (
    ["overview", "dispatch", "outbox", "webhook", "inbox"].includes(
      params.get("pane"),
    )
  )
    state.pane = params.get("pane");
  let job = null,
    event = null,
    inbox = null,
    library = null,
    busy = false,
    refreshing = false,
    sourceTime = "";
  let jobReadAt = "";
  let guideData = null;
  let guideRenderKey = null;
  let guideUnavailable = false;
  let viewEpoch = 0;
  let refreshAgain = false;
  const restoreButton = $("restore");
  document.querySelector(".service-panel").append(restoreButton);
  let historyCursor = null;
  let historyLoading = false;
  async function loadHistory(reset = false) {
    if (historyLoading) return;
    historyLoading = true;
    $("history-case").disabled = $("history-status").disabled = true;
    $("history-more").disabled = true;
    $("history-message").textContent = "Đang tải…";
    try {
      const query = new URLSearchParams();
      if ($("history-case").value) query.set("case", $("history-case").value);
      if ($("history-status").value)
        query.set("status", $("history-status").value);
      if (!reset && historyCursor) query.set("cursor", historyCursor);
      const page = await api("/api/demo/history?" + query);
      if (reset) $("history-rows").replaceChildren();
      for (const run of page.items) {
        const row = el("article", null, "history-row");
        row.append(
          el("strong", run.case_id + " · " + run.case_title),
          el("p", run.title || run.youtube_url || "Chưa có thông tin video"),
          el(
            "small",
            time(run.created_at) +
              " · " +
              (run.versions || []).map((v) => "v" + v).join(" / "),
            "muted",
          ),
          el("p", run.hint),
        );
        const open = el(
          "button",
          run.category === "active" ? "Tiếp tục" : "Mở lại",
        );
        open.onclick = () => {
          $("demo-case").value = run.case_id;
          if (!state.runs.some((r) => r.id === run.id)) state.runs.push(run);
          caseInfo();
          setViewedDemo(run);
          $("demo-history").open = false;
          void refresh();
        };
        row.append(open);
        $("history-rows").append(row);
      }
      historyCursor = page.next_cursor;
      $("history-more").hidden = !historyCursor;
      $("history-message").textContent = $("history-rows").children.length
        ? "Chọn một lượt để xem lại. Mở lịch sử không tạo yêu cầu mới."
        : "Không có lượt nào khớp bộ lọc.";
    } catch (e) {
      $("history-message").textContent = e.message;
    } finally {
      historyLoading = false;
      $("history-case").disabled = $("history-status").disabled = false;
      $("history-more").disabled = false;
    }
  }
  $("demo-history").ontoggle = () => {
    if (!$("demo-history").open) return;
    const select = $("history-case");
    if (select.options.length === 1)
      for (const c of state.catalog) {
        const o = el("option", c.id + " · " + c.title);
        o.value = c.id;
        select.append(o);
      }
    void loadHistory(true);
  };
  $("history-more").onclick = () => void loadHistory();
  $("refresh-demo-history").onclick = () => void loadHistory(true);
  for (const id of ["history-case", "history-status"])
    $(id).onchange = () => void loadHistory(true);
  let timelineAutoScroll = true;
  let observationRun = null;
  let selectedObservation = null;
  let observationTimelineKey = null;
  let observationInspectorKey = null;
  let observationCheckpointKey = null;
  const readSaved = (key, fallback = null) => {
    try {
      return JSON.parse(sessionStorage.getItem(key)) ?? fallback;
    } catch {
      return fallback;
    }
  };
  const saveUi = (key, value) => {
    try {
      sessionStorage.setItem(key, JSON.stringify(value));
    } catch {}
  };
  function persistDisclosure(node, key, defaultOpen = false) {
    if (node.dataset.observationKey === key) return;
    node.dataset.observationKey = key;
    node.open = readSaved("briefly-fold:" + key, defaultOpen);
  }
  document.addEventListener(
    "toggle",
    (e) => {
      const node = e.target;
      if (node.tagName === "DETAILS" && node.dataset.observationKey)
        saveUi("briefly-fold:" + node.dataset.observationKey, node.open);
    },
    true,
  );
  function placeObservationPanels() {
    const technical = $("observation-technical");
    technical.hidden = state.tab === "demo" && !state.demo && !state.job;
    if (state.demo && state.tab === "demo") {
      if (technical.parentElement !== $("observation-comparison"))
        $("observation-comparison").append(technical);
    } else {
      $("observation-run-id").textContent = state.job
        ? "Yêu cầu đang chọn: " + state.job
        : "Chọn một yêu cầu để xem dữ liệu kỹ thuật.";
      if (technical.parentElement === $("observation-comparison"))
        $("demo-guide").after(technical);
    }
  }
  function renderDemoNavigation() {
    const active = state.activeRun;
    const caseId = $("demo-case").value;
    $("demo-case").disabled = busy;
    const draining = !active && state.inflightJobs > 0;
    $("demo-active-banner").hidden =
      (!active || active.id === state.demo?.id) &&
      !draining &&
      state.workspaceReady;
    $("demo-active-text").textContent = !state.workspaceReady
      ? "Chưa đọc được đầy đủ các lượt chạy. Lượt đang dở vẫn được lưu; chờ kết nối lại trước khi tạo lượt mới."
      : active
        ? `${active.case_id} còn dang dở. Bạn có thể xem case khác rồi quay lại tiếp tục; chỉ một tình huống lỗi được chạy tại một thời điểm.`
        : draining
          ? "Các job còn lại của lượt trước đang được hoàn tất sau khôi phục. Chờ worker xử lý xong trước khi tạo lượt mới."
          : "";
    $("demo-resume-active").hidden = !active;
    $("demo-resume-active").disabled = busy;
    $("demo-resume-active").textContent = active
      ? (state.demo?.id === active.id
          ? "Về bước đang chạy của "
          : "Tiếp tục ") + active.case_id
      : "Tiếp tục lượt đang dở";
    $("demo-selection-note").textContent = state.demo
      ? `${state.demo.case_id} · ${guideData?.run_id === state.demo.id ? "Đang xem đúng lượt đã chọn. Các thao tác bên dưới áp dụng cho lượt này." : "Đang đọc dữ liệu của lượt đã chọn…"}`
      : "Đang chuẩn bị lượt mới. Kiểm tra cấu hình rồi bấm Chạy. Muốn xem lại lượt cũ, mở Lịch sử lượt chạy ở cuối trang.";
    $("run-demo").disabled =
      busy || !state.workspaceReady || !!active || draining;
    $("run-demo").textContent = !state.workspaceReady
      ? "Đang đọc các lượt chạy…"
      : active
        ? "Hoàn tất " + active.case_id + " trước khi chạy lượt mới"
        : draining
          ? "Chờ các job của lượt trước hoàn tất"
          : "Chạy " + caseId + " với LLM thật";
  }
  async function refreshDemoWorkspace() {
    try {
      const workspace = await api("/api/demo/workspace");
      state.runs = workspace.items;
      state.activeRun = workspace.active;
      state.inflightJobs = workspace.inflight_jobs || 0;
      if (
        workspace.active &&
        !state.runs.some((r) => r.id === workspace.active.id)
      )
        state.runs.unshift(workspace.active);
      state.workspaceReady = true;
    } catch {
      state.workspaceReady = false;
    }
    renderDemoNavigation();
  }
  function setViewedDemo(run, keepJob = false) {
    const previousJob = state.job;
    state.demo = run
      ? { ...run, job_ids: run.job_ids || [], source: "youtube_llm" }
      : null;
    state.job = run
      ? keepJob && run.job_ids?.includes(previousJob)
        ? previousJob
        : run.job_ids?.[0] || null
      : null;
    state.event = null;
    job = event = inbox = null;
    viewEpoch++;
    guideData = null;
    guideRenderKey = null;
    guideUnavailable = false;
    observationRun = null;
    timelineAutoScroll = true;
    state.pane = "overview";
    state.runPane = run
      ? readSaved("briefly-run-pane:" + run.id, "timeline")
      : "timeline";
    if (run && !keepJob)
      saveUi("briefly-fold:" + run.id + ":observation-timeline", true);
    $("demo-guide").hidden = true;
    $("demo-generation").hidden = true;
    $("demo-controls").open = !run;
    saveUi("briefly-demo-view", {
      id: run?.id || null,
      case_id: $("demo-case").value,
    });
    if (run) saveUi("briefly-demo", state.demo);
    url();
    renderDemoNavigation();
  }
  function applyRunPane() {
    if (state.runPane === "delivery") state.runPane = "comparison";
    if (!["timeline", "comparison"].includes(state.runPane))
      state.runPane = "timeline";
    for (const b of document.querySelectorAll("[data-run-pane]"))
      b.setAttribute(
        "aria-selected",
        String(b.dataset.runPane === state.runPane),
      );
    $("observation-timeline").hidden = state.runPane !== "timeline";
    $("observation-comparison").hidden = state.runPane !== "comparison";
  }
  for (const b of document.querySelectorAll("[data-run-pane]"))
    b.onclick = () => {
      state.runPane = b.dataset.runPane;
      if (state.demo)
        saveUi("briefly-run-pane:" + state.demo.id, state.runPane);
      applyRunPane();
      if (state.runPane === "timeline") $("observation-timeline").open = true;
      if (state.runPane === "comparison")
        $("observation-comparison").open = true;
    };
  const time = (v) =>
    v
      ? new Date(v).toLocaleString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh" })
      : "—";
  const labels = {
    QUEUED: "Chờ xử lý",
    DONE: "Đã tóm tắt",
    FAILED: "Đã dừng",
    DEAD_LETTERED: "Lỗi xử lý",
    PENDING: "Chờ gửi",
    SENT: "Đã gửi sang RabbitMQ",
    RETRY_WAIT: "Chờ xử lý lại",
    DELIVERED: "Đã giao",
    DEAD: "Đã dừng",
    RECEIVED: "Đã nhận, chờ xử lý",
    PROCESSED: "Đã xử lý",
    STARTED: "Đã bắt đầu gửi",
    ACKNOWLEDGED: "Đã nhận phản hồi thành công",
    RETRYABLE: "Lỗi có thể thử lại",
    REJECTED: "Bị từ chối",
    UNKNOWN: "Chưa rõ kết quả lần gửi",
    FETCHING_TRANSCRIPT: "Đang lấy phụ đề",
    SUMMARIZING: "Đang tóm tắt",
  };
  const textStatus = (v) => labels[v] || v || "—";
  const badge = (v) =>
    el(
      "span",
      textStatus(v),
      "badge " +
        (["DONE", "SENT", "DELIVERED", "PROCESSED", "ACKNOWLEDGED"].includes(v)
          ? "good"
          : ["DEAD", "FAILED", "DEAD_LETTERED", "REJECTED"].includes(v)
            ? "bad"
            : ""),
    );
  function notice(s = "") {
    $("notice").textContent = s;
    $("notice").hidden = !s;
  }
  async function api(path, body) {
    const r = await fetch(path, {
      method: body === undefined ? "GET" : "POST",
      headers: { "content-type": "application/json", "x-lab-action": "1" },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(15000),
    });
    const d = await r.json();
    if (!r.ok) {
      const e = new Error(d.message || d.code || "Dịch vụ chưa truy cập được.");
      e.status = r.status;
      throw e;
    }
    return d;
  }
  function url() {
    const p = new URLSearchParams({ tab: state.tab });
    if (state.job) p.set("job", state.job);
    if (state.event) p.set("event", state.event);
    if (state.pane !== "overview") p.set("pane", state.pane);
    if (state.demo?.id) p.set("run", state.demo.id);
    if (state.tab === "demo" && $("demo-case").value)
      p.set("case", $("demo-case").value);
    history.replaceState(null, "", "/?" + p);
  }
  function tab(t) {
    state.tab = t;
    if (
      t === "demo" &&
      state.demo &&
      $("demo-case").value !== state.demo.case_id
    ) {
      $("demo-case").value = state.demo.case_id;
      caseInfo();
    }
    for (const name of ["summary", "library", "demo"])
      $(name + "-view").hidden = name !== t;
    document
      .querySelectorAll("[data-tab]")
      .forEach((b) =>
        b.setAttribute("aria-selected", String(b.dataset.tab === t)),
      );
    url();
    void refresh();
  }
  function facts(entries) {
    const dl = el("dl", null, "facts");
    for (const [k, v] of entries) {
      dl.append(el("dt", k), el("dd", v == null ? "—" : String(v)));
    }
    return dl;
  }
  const detailState = new Map();
  let trackingRenderKey = null;
  function raw(title, data, identity = title) {
    const d = el("details", null, "raw");
    const key = JSON.stringify([
      state.pane === "dispatch" ? job?.id : event?.event_id,
      state.pane,
      identity,
    ]);
    d.dataset.detailKey = key;
    const saved = detailState.get(key) || readSaved("briefly-raw:" + key, {});
    detailState.set(key, saved);
    d.open = saved.open || false;
    d.addEventListener("toggle", () => {
      detailState.set(key, {
        open: d.open,
        scrollTop: d.querySelector("pre")?.scrollTop || 0,
      });
      saveUi("briefly-raw:" + key, detailState.get(key));
    });
    d.append(
      el("summary", title),
      el(
        "pre",
        typeof data === "string" ? data : JSON.stringify(data, null, 2),
      ),
    );
    return d;
  }
  function markdown(value) {
    const box = el("div", null, "summary-text");
    for (const line of String(value || "").split(/\n/)) {
      if (/^#{1,4} /.test(line)) box.append(el("h3", line.replace(/^#+ /, "")));
      else if (line.trim()) box.append(el("p", line));
    }
    return box;
  }
  function link(text, href) {
    const a = el("a", text);
    a.href = href;
    a.target = "_blank";
    a.rel = "noopener noreferrer";
    return a;
  }
  function syncLabel() {
    if (!job?.event_id)
      return job?.status === "DONE"
        ? "Bản lịch sử chưa bật đồng bộ thư viện"
        : "Kết quả sẽ tự đồng bộ sau khi tóm tắt.";
    if (inbox?.status === "PROCESSED")
      return inbox.applied
        ? "Đã cập nhật thư viện"
        : "Đã xét sự kiện · Thư viện giữ bản mới hơn";
    if (inbox?.status === "RECEIVED") return "Thư viện đã nhận · Đang cập nhật";
    if (job.delivery_status === "DEAD")
      return "Đã tóm tắt · Đồng bộ chưa thành công";
    if (job.delivery_status === "DELIVERED")
      return "Đã giao · Chưa xác nhận tình trạng xử lý của thư viện";
    return "Đã tóm tắt · Đang đồng bộ thư viện";
  }
  function renderJob() {
    $("empty-result").hidden = !!job;
    $("job-result").hidden = !job;
    if (!job) return;
    $("job-status").replaceChildren(badge(job.status));
    $("job-title").textContent = job.title || "Video YouTube";
    $("job-link").textContent = job.canonical_url || "Fixture Block-09";
    $("job-link").href = job.canonical_url || "#";
    $("job-meta").textContent =
      "Phiên bản " +
      job.version +
      " · " +
      time(job.created_at) +
      (job.fixture ? " · Fixture, không gọi LLM" : "");
    $("job-error").hidden = !job.last_error;
    $("job-error").textContent =
      job.last_error?.message || job.last_error?.code || "";
    $("sync-label").textContent = syncLabel();
    $("trace-job").hidden = !job.event_id;
    if ($("summary-text").dataset.value !== job.summary) {
      $("summary-text").replaceChildren(
        job.summary
          ? markdown(job.summary)
          : el("p", textStatus(job.stage), "muted"),
      );
      $("summary-text").dataset.value = job.summary || "";
    }
    $("copy-summary").hidden = !job.summary;
    $("resummarize").hidden = !job.canonical_url || !!job.fixture;
    $("open-library").hidden = inbox?.status !== "PROCESSED";
  }
  function renderHistory() {
    const box = $("history-list");
    box.replaceChildren();
    for (const j of state.jobs.filter((x) => !x.fixture).slice(0, 14)) {
      const b = el(
        "button",
        j.title || j.canonical_url || j.id,
        j.id === state.job ? "selected" : "",
      );
      b.append(
        el(
          "small",
          "v" +
            j.version +
            " · " +
            textStatus(j.status) +
            " · " +
            time(j.created_at),
        ),
      );
      b.onclick = () => {
        state.job = j.id;
        state.event = j.event_id || null;
        url();
        void refresh();
      };
      box.append(b);
    }
    if (!box.children.length) box.append(el("p", "Chưa có yêu cầu.", "muted"));
  }
  function renderEvents() {
    const box = $("event-list");
    box.replaceChildren();
    const filter = $("event-filter").value;
    for (const e of state.events.filter(
      (e) =>
        (!state.demo || state.demo.job_ids.includes(e.job_id)) &&
        (!filter || e.status === filter),
    )) {
      const b = el(
        "button",
        e.title || e.video_id,
        e.event_id === state.event ? "selected" : "",
      );
      b.append(
        el("small", "v" + e.version + " · " + textStatus(e.status)),
        el("small", e.event_id.slice(0, 12) + "…"),
      );
      b.onclick = () => {
        state.event = e.event_id;
        state.job = e.job_id;
        if (state.demo && !state.demo.job_ids.includes(e.job_id)) {
          state.demo = null;
          $("demo-generation").hidden = true;
        }
        url();
        void refresh();
      };
      box.append(b);
    }
    if (!box.children.length)
      box.append(el("p", "Chưa có sự kiện trong nhóm này.", "muted"));
  }
  let dispatchListKey = null;
  function renderDispatches() {
    const key = JSON.stringify([
      state.dispatches,
      $("dispatch-filter").value,
      state.job,
      state.demo?.id,
    ]);
    if (key === dispatchListKey) return;
    dispatchListKey = key;
    const box = $("dispatch-list");
    box.replaceChildren();
    for (const d of state.dispatches.filter(
      (d) =>
        (!state.demo || state.demo.job_ids.includes(d.job_id)) &&
        (!$("dispatch-filter").value ||
          d.status === $("dispatch-filter").value),
    )) {
      const b = el(
        "button",
        d.title || d.canonical_url || d.video_id,
        d.job_id === state.job ? "selected" : "",
      );
      b.append(
        el("small", "v" + d.version + " · " + textStatus(d.status)),
        el(
          "small",
          d.attempts + " lượt gửi · " + d.message_id.slice(0, 12) + "…",
        ),
      );
      b.onclick = () => {
        state.job = d.job_id;
        state.event = d.event_id || null;
        if (state.demo && !state.demo.job_ids.includes(d.job_id)) {
          state.demo = null;
          $("demo-generation").hidden = true;
        }
        url();
        void refresh();
      };
      box.append(b);
    }
    if (!box.children.length)
      box.append(el("p", "Chưa có bản ghi dispatch trong nhóm này.", "muted"));
  }
  function renderDeliveryOverview(box, sourceLabel) {
    const j = job?.id === state.job ? job : null;
    const e =
      event && (!state.job || event.job_id === state.job) ? event : null;
    const received = e && inbox?.event_id === e.event_id ? inbox : null;
    $("tracking-context").textContent = j
      ? `${j.title || j.canonical_url || j.video_id} · v${j.version}`
      : e
        ? "Sự kiện " + e.event_id
        : "Chọn một yêu cầu để xem toàn bộ luồng giao nhận.";
    box.append(el("p", sourceLabel, "source"));
    if (!j && !e) {
      box.append(
        el(
          "p",
          state.job
            ? "Đang đọc trạng thái job đã chọn…"
            : "Chọn một job ở danh sách bên trái; không cần có result event.",
          "empty",
        ),
      );
      return;
    }
    const marker = j?.markers?.[0];
    const sent = j?.dispatch?.status === "SENT";
    const lastHttp = e?.attempts?.at(-1);
    const unavailableEvent = !!j?.event_id && !e;
    const cards = [
      [
        "1 · Dispatch → RabbitMQ",
        j?.dispatch?.status || "Chưa đọc được",
        sent
          ? `RabbitMQ đã nhận yêu cầu sau ${j.dispatch.attempts} lần gửi. Worker có thể vẫn đang xử lý.`
          : j?.demo_dispatch_ready === "false"
            ? "Đang chuẩn bị tình huống demo, chưa phát message."
            : "Yêu cầu đã lưu. Chờ bộ gửi chuyển sang RabbitMQ.",
      ],
      [
        "2 · Worker → AI → lưu kết quả",
        marker
          ? "Worker được giữ lại để thử Kill"
          : j?.status === "DONE"
            ? "DONE"
            : j?.stage || "Chưa đọc được",
        marker
          ? `Hệ thống chủ động giữ worker tại điểm thử Kill. ${j.result_prepared ? "Kết quả AI đã được lưu." : ""} Xem tab Đối chiếu dữ liệu để so sánh dữ liệu.`
          : j?.status === "DONE"
            ? "Bản tóm tắt đã lưu xong. Sự kiện kết quả nằm trong Result outbox."
            : j?.result_prepared
              ? "Kết quả AI vẫn còn, nhưng bản tóm tắt chưa lưu xong."
              : sent
                ? "Worker đang xử lý. Xem timeline để biết đã đến bước nào."
                : "Chưa có xác nhận gửi message tới broker.",
      ],
      [
        "3 · Result outbox",
        e?.status || j?.delivery_status || "Chưa tạo event",
        e
          ? "Bản tóm tắt và sự kiện kết quả đã được lưu cùng nhau."
          : unavailableEvent
            ? "Đã có mã sự kiện nhưng chưa tải được chi tiết. Chờ kết nối lại rồi thử xem tiếp."
            : "Sự kiện chỉ được tạo khi lưu xong bản tóm tắt. Đã gửi yêu cầu vào RabbitMQ không có nghĩa là đã có kết quả.",
      ],
      [
        "4 · Webhook → receiver",
        lastHttp?.outcome || (unavailableEvent ? "Chưa đọc được" : "Chưa gửi"),
        lastHttp
          ? `${e.attempts.length} lượt gửi; lần gần nhất ${lastHttp.http_status ? "HTTP " + lastHttp.http_status : lastHttp.error_code || "chưa lưu kết quả"}.`
          : e
            ? "Kết quả đã sẵn sàng nhưng chưa gửi. Relay có thể đang tạm dừng."
            : "Chưa thấy lần gửi webhook nào cho kết quả này.",
      ],
      [
        "5 · Inbox của receiver",
        received?.status ||
          (inbox === undefined && e
            ? "Chưa truy cập được"
            : "Chưa ghi nhận inbox"),
        received
          ? `Receiver đã nhận lúc ${time(received.received_at)}; nhận thêm ${received.duplicate_count} bản sao.`
          : inbox === undefined && e
            ? "Chưa kết nối được thư viện nên chưa biết đã nhận hay chưa."
            : e
              ? "Thư viện chưa lưu sự kiện này vào inbox."
              : "Chưa có sự kiện kết quả để tra inbox.",
      ],
      [
        "6 · Thư viện áp dụng kết quả",
        received?.status === "PROCESSED"
          ? "PROCESSED"
          : "Chưa xác nhận cập nhật",
        received?.status === "PROCESSED"
          ? received.applied
            ? "Thư viện đã cập nhật bản này."
            : "Đã xử lý xong. Thư viện giữ bản đang có vì bản này không mới hơn."
          : received
            ? "Thư viện đã nhận, nhưng worker chưa cập nhật xong."
            : "Chưa thấy thư viện cập nhật kết quả này.",
      ],
    ];
    const flow = el("div", null, "flow delivery-overview");
    for (const [name, status, description] of cards) {
      const card = el("article", null, "flow-step");
      card.append(
        el("strong", name),
        badge(status),
        el("p", description, "muted"),
      );
      flow.append(card);
    }
    box.append(flow);
  }
  function renderTracking() {
    const box = $("tracking-content");
    if (state.demo && state.pane === "overview") state.pane = "dispatch";
    const usesJobs = ["overview", "dispatch"].includes(state.pane);
    $("dispatch-list-panel").hidden = !usesJobs;
    $("result-event-list").hidden = usesJobs;
    document
      .querySelectorAll("[data-pane]")
      .forEach((b) =>
        b.setAttribute("aria-selected", String(b.dataset.pane === state.pane)),
      );
    const overviewTab = document.querySelector('[data-pane="overview"]');
    overviewTab.hidden = !!state.demo;
    $("copy-event").hidden = !event || state.pane === "dispatch";
    const renderKey = JSON.stringify([
      state.job,
      state.event,
      state.pane,
      event,
      inbox === undefined ? "unavailable" : inbox,
      ["overview", "dispatch"].includes(state.pane)
        ? {
            id: job?.id,
            dispatch: job?.dispatch,
            held: job?.demo_dispatch_ready,
            status: job?.status,
            stage: job?.stage,
            markers: job?.markers,
            result_prepared: job?.result_prepared,
            event_id: job?.event_id,
            delivery_status: job?.delivery_status,
          }
        : null,
    ]);
    const sourceLabel =
      "Cập nhật " +
      (state.pane === "dispatch" ? jobReadAt : sourceTime) +
      " · " +
      {
        overview: "Nguồn: sender + receiver",
        dispatch: "Nguồn: DB ứng dụng / job_dispatch_outbox",
        outbox: "Nguồn: DB ứng dụng / outbox_events",
        webhook: "Nguồn: HTTP / webhook_delivery_attempts",
        inbox: "Nguồn: DB thư viện / inbox",
      }[state.pane];
    if (trackingRenderKey === renderKey) {
      const source = box.querySelector(".source");
      if (source) source.textContent = sourceLabel;
      return;
    }
    for (const d of box.querySelectorAll("details[data-detail-key]")) {
      detailState.set(d.dataset.detailKey, {
        open: d.open,
        scrollTop: d.querySelector("pre")?.scrollTop || 0,
      });
      saveUi(
        "briefly-raw:" + d.dataset.detailKey,
        detailState.get(d.dataset.detailKey),
      );
    }
    trackingRenderKey = renderKey;
    box.replaceChildren();
    if (state.pane === "overview") {
      renderDeliveryOverview(box, sourceLabel);
      return;
    }
    if (state.pane === "dispatch") {
      $("tracking-context").textContent =
        job?.id === state.job
          ? (job.title || job.canonical_url || job.video_id) +
            " · v" +
            job.version +
            " · Job " +
            job.id
          : "Chọn một yêu cầu dispatch.";
      box.append(el("p", sourceLabel, "source"));
      if (!job || job.id !== state.job) {
        box.append(
          el(
            "p",
            "Chọn một job ở danh sách bên trái. Không cần chờ result event.",
            "empty",
          ),
        );
        return;
      }
      const d = job.dispatch;
      if (!d) {
        box.append(
          el(
            "p",
            "Job này chưa có bản ghi dispatch outbox (có thể là dữ liệu lịch sử).",
            "empty",
          ),
        );
        return;
      }
      box.append(
        badge(d.status),
        facts([
          ["Job ID", d.job_id],
          ["Message ID", d.message_id],
          ["Queue", "summaries"],
          ["Tạo lúc", time(d.created_at)],
          ["Lần gửi gần nhất", time(d.last_attempt_at)],
          ["Số lượt gửi", d.attempts],
          ["Đã gửi lúc", time(d.sent_at)],
          ["Lỗi gần nhất", d.last_error || "—"],
          ["Thời điểm lỗi", time(d.last_error_at)],
          [
            "Chuẩn bị case",
            job.demo_dispatch_ready === "false"
              ? "Đang chuẩn bị, chưa gửi yêu cầu"
              : "Đã cho phép gửi",
          ],
        ]),
      );
      if (d.payload)
        box.append(
          raw("Nội dung gửi tới RabbitMQ", d.payload, "dispatch-payload"),
        );
      else
        box.append(
          el("p", "Lượt cũ này chưa lưu nội dung gửi tới RabbitMQ.", "muted"),
        );
      for (const node of box.querySelectorAll("details[data-detail-key]")) {
        const pre = node.querySelector("pre");
        if (pre)
          pre.scrollTop =
            detailState.get(node.dataset.detailKey)?.scrollTop || 0;
      }
      return;
    }
    if (!event) {
      $("tracking-context").textContent = state.job
        ? "Job " + state.job + " · Chưa đọc được sự kiện."
        : "Chọn một sự kiện.";
      box.append(
        el(
          "p",
          job?.event_id
            ? "Yêu cầu đã có mã sự kiện nhưng chưa tải được chi tiết. Xem Tổng quan trong lúc chờ kết nối lại."
            : state.job
              ? "Chưa có sự kiện kết quả cho yêu cầu này. Xem Tổng quan để biết worker đang làm gì."
              : "Chọn một yêu cầu. Các phần gửi kết quả sẽ có dữ liệu sau khi worker lưu xong.",
          "empty",
        ),
      );
      return;
    }
    const payload = JSON.parse(event.raw_body);
    $("tracking-context").textContent =
      (payload.data.title || payload.data.video_id) +
      " · v" +
      payload.data.version +
      " · " +
      event.event_id;
    box.append(el("p", sourceLabel, "source"));
    if (state.pane === "outbox") {
      box.append(
        badge(event.status),
        facts([
          ["Event ID", event.event_id],
          ["Job ID", event.job_id],
          ["Version", payload.data.version],
          ["Tạo lúc", time(event.created_at)],
          ["Giao lúc", time(event.delivered_at)],
          ["Vòng", event.replay_round],
          ["Gửi tiếp", time(event.next_attempt_at)],
        ]),
      );
      if (event.status === "DEAD") {
        const b = el("button", "Gửi lại kết quả", "primary");
        b.onclick = () =>
          perform(() =>
            api("/api/events/" + event.event_id + "/replay", {
              reason: "Gửi lại từ UI Block-09",
            }),
          );
        box.append(b);
      }
      box.append(
        raw("Nội dung gửi và mã kiểm tra", {
          payload,
          body_hash: event.body_hash,
        }),
        raw("Lịch sử replay", event.replays),
      );
    }
    if (state.pane === "webhook") {
      if (!event.attempts.length)
        box.append(el("p", "Chưa có lần gửi HTTP.", "empty"));
      for (const a of event.attempts) {
        const c = el("article", null, "attempt-card");
        const h = el("div", null, "section-head");
        h.append(
          el("strong", "Vòng " + a.round + " · lần " + a.attempt_no),
          badge(a.outcome),
        );
        c.append(
          h,
          facts([
            ["Bắt đầu", time(a.started_at)],
            ["Kết thúc", time(a.finished_at)],
            ["HTTP", a.http_status || a.error_code || "Đang gửi"],
            ["Attempt ID", a.attempt_id],
          ]),
          raw(
            "Chi tiết lần gửi",
            {
              method: "POST",
              endpoint: "library-api /webhooks/summaries",
              timestamp: a.request_timestamp,
              attempt_id: a.attempt_id,
              payload,
              body_hash: event.body_hash,
            },
            a.attempt_id,
          ),
        );
        box.append(c);
      }
    }
    if (state.pane === "inbox") {
      if (!inbox) {
        box.append(
          el(
            "p",
            inbox === null
              ? "Chưa có bản ghi inbox cho sự kiện này."
              : "Chưa truy cập được receiver; chưa thể xác nhận inbox.",
            "empty",
          ),
        );
        return;
      }
      box.append(
        badge(inbox.status),
        facts([
          ["Event ID", inbox.event_id],
          ["Nguồn", inbox.source],
          ["Nhận lúc", time(inbox.received_at)],
          ["Xử lý lúc", time(inbox.processed_at)],
          ["Kiểm tra chữ ký", time(inbox.signature_verified_at)],
          ["Số lần nhận trùng", inbox.duplicate_count],
          [
            "Cập nhật bản này",
            inbox.applied == null
              ? "Chờ worker"
              : inbox.applied
                ? "Có"
                : "Giữ bản mới hơn",
          ],
          [
            "Nội dung khớp bên gửi",
            inbox.body_hash === event.body_hash ? "Có" : "Không",
          ],
        ]),
        raw("Dữ liệu gốc", inbox),
      );
      if (inbox.status === "PROCESSED") {
        const b = el("button", "Xem trong thư viện");
        b.onclick = () => openLibrary(payload.data.video_id);
        box.append(b);
      }
    }
    for (const d of box.querySelectorAll("details[data-detail-key]")) {
      const pre = d.querySelector("pre");
      if (pre)
        pre.scrollTop = detailState.get(d.dataset.detailKey)?.scrollTop || 0;
    }
  }
  async function openLibrary(id) {
    state.library = id;
    tab("library");
    try {
      const item = await api(
        "/api/library/videos/" + encodeURIComponent(id) + "/summary",
      );
      renderLibraryDetail(item);
    } catch (e) {
      notice(e.message);
    }
  }
  function renderLibraryDetail(item) {
    const box = $("library-detail");
    box.replaceChildren(
      el("span", "THƯ VIỆN · v" + item.version, "eyebrow"),
      el("h2", item.title || item.video_id),
    );
    if (item.video_url) box.append(link("Mở YouTube ↗", item.video_url));
    box.append(
      el(
        "p",
        "Cập nhật " +
          time(item.updated_at) +
          " · applied_count=" +
          item.applied_count,
        "muted",
      ),
    );
    const b = el("button", "Sao chép");
    b.onclick = () => navigator.clipboard.writeText(item.summary);
    box.append(b, markdown(item.summary));
    state.library = item.video_id;
  }
  async function loadLibrary() {
    try {
      const data = await api("/api/library/videos?offset=" + state.offset);
      library = data;
      $("library-state").textContent =
        "Nguồn: DB thư viện · Cập nhật " + time(new Date());
      const box = $("library-list");
      box.replaceChildren();
      for (const item of data.items) {
        const b = el(
          "button",
          item.title || item.video_id,
          item.video_id === state.library ? "selected" : "",
        );
        if (item.thumbnail_url) {
          const img = el("img");
          img.src = item.thumbnail_url;
          img.alt = "";
          img.className = "video-thumb";
          b.prepend(img);
        }
        b.append(
          el(
            "small",
            "v" +
              item.version +
              " · " +
              item.language +
              " · " +
              time(item.updated_at),
          ),
        );
        b.onclick = () => renderLibraryDetail(item);
        box.append(b);
      }
      if (!data.items.length)
        box.append(el("p", "Chưa có video đã đồng bộ.", "empty"));
      $("library-prev").disabled = state.offset === 0;
      $("library-next").disabled = data.items.length < 24;
      const selected = data.items.find((x) => x.video_id === state.library);
      if (selected) renderLibraryDetail(selected);
    } catch {
      $("library-state").textContent =
        "Thư viện tạm chưa truy cập được. Kết quả gốc vẫn ở tab Tóm tắt video.";
    }
  }
  const serviceNames = {
    api: "API tóm tắt",
    "worker-1": "Worker tóm tắt 1",
    "worker-2": "Worker tóm tắt 2",
    "job-dispatcher": "Bộ gửi yêu cầu",
    "webhook-relay": "Relay gửi webhook",
    "library-api": "API thư viện",
    "library-worker": "Worker thư viện",
  };
  async function services() {
    const response = await api("/api/services"),
      box = $("service-list");
    box.replaceChildren();
    for (const s of response.items) {
      const c = el("div", null, "service-item");
      c.append(
        el("strong", serviceNames[s.service] || s.service),
        el(
          "span",
          s.running ? "Đang chạy" : "Đã dừng",
          s.running ? "muted" : "error",
        ),
      );
      const actions = el("div", null, "actions");
      for (const [op, label] of s.running
        ? [
            ["stop", "Dừng"],
            ["kill", "Kill"],
          ]
        : [["start", "Bật"]]) {
        const b = el("button", label);
        b.onclick = () =>
          perform(() => api("/api/services/" + s.service + "/" + op, {}));
        actions.append(b);
      }
      c.append(actions);
      box.append(c);
    }
    const results = await Promise.allSettled([
      api("/api/runtime"),
      api("/api/library/runtime"),
    ]);
    const markers = $("marker-list");
    markers.replaceChildren();
    for (const r of results)
      if (r.status === "fulfilled")
        for (const m of r.value.markers.filter((m) => m.active)) {
          markers.append(
            el("p", "Đang giữ: " + m.name + " · PID " + m.detail.pid, "marker"),
          );
        }
    if (!markers.children.length)
      markers.append(
        el(
          "p",
          results.some((r) => r.status === "rejected")
            ? "Chưa đọc được đầy đủ trạng thái marker của các dịch vụ."
            : "Không có marker đang giữ.",
          "muted",
        ),
      );
  }
  async function refresh() {
    if (refreshing) {
      refreshAgain = true;
      return;
    }
    refreshing = true;
    placeObservationPanels();
    try {
      if (state.tab === "demo") await refreshDemoWorkspace();
      const epoch = viewEpoch;
      try {
        const jobs = await api("/api/jobs");
        state.jobs = jobs.items;
      } catch {
        notice(
          "API tóm tắt tạm chưa truy cập được; vẫn có thể xem Thư viện và điều khiển dịch vụ.",
        );
      }
      renderHistory();
      if (state.job) {
        try {
          const selectedJob = state.job;
          const fetchedJob = await api("/summaries/" + selectedJob);
          if (state.job !== selectedJob) return;
          job = fetchedJob;
          jobReadAt = time(new Date());
          if (job.event_id && (state.tab === "summary" || !state.event))
            state.event = job.event_id;
        } catch {}
      }
      try {
        state.events = (await api("/api/events")).items;
        $("event-list-state").textContent = "DB ứng dụng · " + time(new Date());
      } catch {
        $("event-list-state").textContent = "Chưa truy cập được sender.";
      }
      if (state.tab === "demo") {
        try {
          state.dispatches = (await api("/api/dispatch-outbox")).items;
          $("dispatch-list-state").textContent =
            "DB ứng dụng · " + time(new Date());
        } catch {
          $("dispatch-list-state").textContent =
            "Chưa đọc được dispatch outbox.";
        }
      }
      if (state.demo && !state.event) {
        const e = state.events.find((x) => x.job_id === state.job);
        if (e) state.event = e.event_id;
      }
      if (state.event) {
        try {
          event = await api("/api/events/" + state.event);
        } catch {
          event = null;
        }
        try {
          inbox = await api("/api/inbox/" + state.event);
        } catch (e) {
          inbox = e.status === 404 ? null : undefined;
        }
      } else {
        event = null;
        inbox = null;
      }
      sourceTime = time(new Date());
      if (epoch !== viewEpoch) {
        refreshAgain = true;
        return;
      }
      renderJob();
      renderEvents();
      renderDispatches();
      renderTracking();
      if (state.tab === "library") await loadLibrary();
      if (state.tab === "demo") {
        await services();
        if (state.demo) {
          await renderDemoGeneration();
          await renderDemoGuide();
        } else {
          $("demo-guide").hidden = true;
          $("demo-generation").hidden = true;
          guideData = null;
          renderDemoNavigation();
        }
      }
      url();
    } catch (e) {
      notice(e.message);
    } finally {
      refreshing = false;
      if (refreshAgain) {
        refreshAgain = false;
        queueMicrotask(() => {
          void refresh();
        });
      }
    }
  }
  async function perform(fn) {
    if (busy) return;
    busy = true;
    renderDemoNavigation();
    try {
      await fn();
      notice("");
      await refresh();
    } catch (e) {
      notice(e.message);
    } finally {
      busy = false;
      if (!guideUnavailable && guideData?.run_id === state.demo?.id)
        paintDemoGuide(guideData);
      renderDemoNavigation();
    }
  }
  async function openGuideEvidence(step) {
    if (step.job_id) state.job = step.job_id;
    state.event = step.event_id || null;
    if (step.target === "library") {
      const run = await api(
        "/api/demo/runs/" + encodeURIComponent(state.demo.id),
      );
      await openLibrary(run.detail.video_id);
      return;
    }
    if (step.target === "progress") {
      state.runPane = "timeline";
      if (state.demo) saveUi("briefly-run-pane:" + state.demo.id, "timeline");
      applyRunPane();
      $("observation-timeline").open = true;
      $("observation-timeline").scrollIntoView({
        behavior: "smooth",
        block: "nearest",
      });
      return;
    }
    if (step.target === "generation") {
      state.runPane = "comparison";
      applyRunPane();
      $("observation-comparison").open = true;
      $("observation-technical").open = true;
      $("demo-generation").open = true;
      await refresh();
      $("demo-generation").scrollIntoView({
        behavior: "smooth",
        block: "nearest",
      });
      return;
    }
    if (state.demo) {
      state.runPane = "comparison";
      saveUi("briefly-run-pane:" + state.demo.id, "comparison");
      applyRunPane();
      $("observation-comparison").open = true;
    }
    state.pane =
      step.target === "overview" ? "dispatch" : step.target || "dispatch";
    $("observation-technical").open = true;
    url();
    await refresh();
    $("tracking-title").scrollIntoView({ behavior: "smooth", block: "start" });
  }
  function paintObservationInspector(data) {
    const entry =
      selectedObservation?.entry || data.observation?.timeline.at(-1);
    const capturedAt =
      selectedObservation?.read_at || data.observation?.recorded_at;
    $("observation-mode").textContent = selectedObservation
      ? "Đang xem bước đã chọn · Dữ liệu lúc " + time(capturedAt)
      : "Đang xem mới nhất · Cập nhật lúc " + time(capturedAt);
    $("observation-follow").hidden = !selectedObservation;
    const key = JSON.stringify([
      data.run_id,
      entry,
      capturedAt && selectedObservation ? capturedAt : null,
    ]);
    if (key === observationInspectorKey) return;
    observationInspectorKey = key;
    const inspector = $("observation-inspector");
    const previousScroll = inspector.querySelector("pre")?.scrollTop || 0;
    inspector.replaceChildren();
    persistDisclosure(
      inspector,
      data.run_id + ":trace-inspector:" + (entry?.id || "empty"),
    );
    inspector.append(el("summary", "Xem dữ liệu"));
    if (!entry) {
      inspector.append(
        el("p", "Chưa có diễn biến được ghi nhận cho lượt chạy này.", "muted"),
      );
      return;
    }
    inspector.append(
      el(
        "p",
        selectedObservation
          ? "Dữ liệu lúc " + time(capturedAt)
          : "Dữ liệu ở bước này",
        "muted",
      ),
    );
    if (entry.facts?.length) inspector.append(facts(entry.facts));
    if (entry.data !== undefined) {
      const detail = el("details", null, "raw");
      persistDisclosure(detail, data.run_id + ":entry:" + entry.id);
      detail.append(
        el("summary", "Xem nội dung gửi/nhận"),
        el("pre", JSON.stringify(entry.data, null, 2)),
      );
      inspector.append(detail);
      detail.querySelector("pre").scrollTop = previousScroll;
    }
    if (entry.target) {
      const b = el("button", "Xem phần liên quan", "text-button");
      b.onclick = () => {
        void openGuideEvidence(entry).catch((e) => notice(e.message));
      };
      inspector.append(b);
    }
  }
  function paintComparison(data) {
    const comparison = data.comparison;
    const box = $("observation-checkpoints");
    const key = JSON.stringify([
      data.run_id,
      comparison?.rows,
      comparison?.columns.map((c) => ({ ...c, at: c.current ? null : c.at })),
    ]);
    if (key !== observationCheckpointKey) {
      observationCheckpointKey = key;
      const scroll = box.scrollLeft;
      box.replaceChildren();
      if (!comparison) {
        box.append(
          el(
            "p",
            "Chưa đọc được dữ liệu đối chiếu. Chờ lần cập nhật tiếp theo.",
            "muted",
          ),
        );
        return;
      }
      const table = el("table", null, "comparison-table");
      const caption = el(
        "caption",
        "Ô có nền xanh là thông tin thay đổi so với mốc liền trước. Xem chi tiết sẽ mở dữ liệu hiện tại của khâu đó.",
      );
      table.append(caption);
      const head = el("thead");
      const headings = el("tr");
      const corner = el("th", "Khâu xử lý");
      corner.scope = "col";
      headings.append(corner);
      for (const column of comparison.columns) {
        const th = el("th", null, column.current ? "comparison-current" : "");
        th.scope = "col";
        th.append(
          el("strong", column.title),
          el(
            "small",
            time(column.at),
            column.current ? "comparison-current-time" : "muted",
          ),
        );
        if (column.note) th.append(el("p", column.note, "comparison-note"));
        headings.append(th);
      }
      head.append(headings);
      table.append(head);
      const body = el("tbody");
      for (const row of comparison.rows) {
        const tr = el("tr");
        const label = el("th");
        label.scope = "row";
        label.append(el("strong", row.label));
        if (row.description)
          label.append(el("small", row.description, "muted"));
        if (row.version != null)
          label.append(el("small", "Bản v" + row.version, "muted"));
        const detail = el("button", "Xem chi tiết", "text-button");
        detail.onclick = () =>
          void openGuideEvidence(row).catch((e) => notice(e.message));
        label.append(detail);
        tr.append(label);
        comparison.columns.forEach((column, index) => {
          const value = column.values[row.id] || "Chưa kiểm tra được";
          const previous = comparison.columns[index - 1]?.values[row.id];
          const changed =
            previous &&
            value !== previous &&
            value !== "Chưa kiểm tra được" &&
            previous !== "Chưa kiểm tra được";
          const td = el("td", value, changed ? "comparison-changed" : "");
          if (value === "Chưa kiểm tra được")
            td.classList.add("comparison-unknown");
          tr.append(td);
        });
        body.append(tr);
      }
      table.append(body);
      box.append(table);
      box.scrollLeft = scroll;
    }
    const current = comparison?.columns.find((c) => c.current);
    const stamp = box.querySelector(".comparison-current-time");
    if (stamp && current) stamp.textContent = time(current.at);
  }
  function paintRunObservation(data) {
    const followAtStart = timelineAutoScroll && !selectedObservation;
    if (observationRun !== data.run_id) {
      observationRun = data.run_id;
      selectedObservation = readSaved("briefly-observation:" + data.run_id);
      if (
        !selectedObservation?.entry?.id ||
        selectedObservation.copy_revision !== data.copy_revision
      )
        selectedObservation = null;
      observationTimelineKey =
        observationInspectorKey =
        observationCheckpointKey =
          null;
    }
    placeObservationPanels();
    for (const id of [
      "observation-timeline",
      "observation-comparison",
      "observation-technical",
      "demo-generation",
    ])
      persistDisclosure(
        $(id),
        data.run_id + ":" + id,
        id === "observation-timeline",
      );
    persistDisclosure(
      document.querySelector(".service-panel"),
      data.run_id + ":services",
    );
    paintComparison(data);
    const timeline = data.observation?.timeline || [];
    $("observation-count").textContent = " · " + timeline.length + " mốc";
    const key = JSON.stringify([
      data.run_id,
      timeline,
      selectedObservation?.entry?.id,
    ]);
    if (key !== observationTimelineKey) {
      observationTimelineKey = key;
      const log = $("observation-log");
      const scroll = log.scrollTop;
      const follow = timelineAutoScroll && !selectedObservation;
      const focused = log.contains(document.activeElement)
        ? document.activeElement.dataset.traceId
        : null;
      const inspector = $("observation-inspector");
      inspector.remove();
      log.replaceChildren();
      const entries = [...timeline];
      if (
        selectedObservation &&
        !entries.some((e) => e.id === selectedObservation.entry.id)
      ) {
        entries.push(selectedObservation.entry);
        entries.sort((a, b) => new Date(a.at) - new Date(b.at));
      }
      const selectedId = selectedObservation?.entry?.id || entries.at(-1)?.id;
      for (const item of entries) {
        const entry =
          item.id === selectedObservation?.entry?.id
            ? selectedObservation.entry
            : item;
        const row = el("li");
        row.className = "timeline-event";
        row.dataset.tone = entry.tone || "info";
        const button = el("button", null, "timeline-entry");
        button.dataset.traceId = entry.id;
        button.setAttribute(
          "aria-pressed",
          String(
            entry.id ===
              (selectedObservation?.entry?.id || timeline.at(-1)?.id),
          ),
        );
        const version =
          state.jobs.find((j) => j.id === entry.job_id)?.version ||
          entry.facts?.find((f) => f[0] === "Phiên bản")?.[1];
        button.append(
          el(
            "small",
            time(entry.at) +
              " · " +
              entry.actor +
              (version ? " · v" + version : ""),
          ),
          el("strong", entry.title),
          el("p", entry.description),
        );
        button.onclick = () => {
          selectedObservation = {
            entry: JSON.parse(JSON.stringify(entry)),
            read_at: data.observation.recorded_at,
            copy_revision: data.copy_revision,
          };
          timelineAutoScroll = false;
          saveUi("briefly-observation:" + data.run_id, selectedObservation);
          observationTimelineKey = null;
          paintRunObservation(data);
          $("observation-inspector").open = true;
        };
        row.append(button);
        if (entry.id === selectedId) row.append(inspector);
        log.append(row);
      }
      if (!entries.length) log.after(inspector);
      log.scrollTop = follow ? log.scrollHeight : scroll;
      if (focused)
        [...log.querySelectorAll("button")]
          .find((b) => b.dataset.traceId === focused)
          ?.focus({ preventScroll: true });
    }
    paintObservationInspector(data);
    applyRunPane();
    if (
      followAtStart &&
      state.runPane === "timeline" &&
      $("observation-timeline").open
    )
      $("observation-log").scrollTop = $("observation-log").scrollHeight;
  }
  $("observation-follow").onclick = () => {
    if (!guideData) return;
    selectedObservation = null;
    timelineAutoScroll = true;
    saveUi("briefly-observation:" + guideData.run_id, null);
    observationTimelineKey = observationInspectorKey = null;
    paintRunObservation(guideData);
    $("observation-log").scrollTop = $("observation-log").scrollHeight;
  };
  $("observation-log").addEventListener(
    "scroll",
    () => {
      const node = $("observation-log");
      if (!selectedObservation)
        timelineAutoScroll =
          node.scrollHeight - node.scrollTop - node.clientHeight < 80;
    },
    { passive: true },
  );
  function paintDemoGuide(data) {
    if (data.run_id !== state.demo?.id) return;
    $("demo-guide").hidden = false;
    paintRunObservation(data);
    $("guide-context").textContent =
      (job?.title || state.demo?.youtube_url || "Lượt đang chọn") +
      " · Trạng thái hiện tại lúc " +
      time(data.comparison?.columns.find((c) => c.current)?.at || data.read_at);
    $("observation-run-id").textContent = "Lượt chạy: " + data.run_id;
    const active = data.status === "running";
    if (
      ["complete", "cancelled"].includes(data.status) &&
      state.activeRun?.id === data.run_id
    )
      state.activeRun = null;
    renderDemoNavigation();
    const key = JSON.stringify([
      data.run_id,
      data.status,
      data.message,
      data.current,
      data.steps,
      data.observation?.headline,
      data.observation?.lines,
      busy,
    ]);
    if (key === guideRenderKey) return;
    guideRenderKey = key;
    $("guide-title").textContent = data.case_id + " · " + data.title;
    const labels = {
      running: "Đang chạy",
      complete: "Đã kiểm tra xong",
      incomplete: "Chưa kiểm tra đủ",
      blocked: "Cần kiểm tra",
      cancelled: "Đã kết thúc",
    };
    $("guide-status").textContent = labels[data.status];
    $("guide-status").hidden = !["blocked", "incomplete"].includes(data.status);
    $("guide-status").className =
      "badge " +
      (data.status === "complete"
        ? "good"
        : ["blocked", "incomplete"].includes(data.status)
          ? "bad"
          : "");
    const metadata = state.catalog.find((c) => c.id === data.case_id)?.guide;
    $("guide-scenario").hidden = true;
    $("guide-message").textContent = data.message;
    $("guide-message").hidden = active;
    const content = $("guide-current");
    content.replaceChildren();
    const step = data.steps[data.current];
    if (step) {
      content.append(
        el(
          "span",
          step.actor +
            (step.action
              ? " · Thao tác tiếp theo"
              : " · Hệ thống đang theo dõi"),
          "eyebrow",
        ),
        el("h3", data.observation?.headline || step.title),
      );
      for (const line of (data.observation?.lines || [step.observed]).slice(
        0,
        2,
      ))
        content.append(el("p", line));
      content.append(el("p", "Cần thấy: " + step.expected, "muted"));
      const actions = el("div", null, "actions");
      if (step.action && active) {
        const b = el("button", step.action.label, "primary");
        b.disabled = busy || !step.action.enabled;
        b.setAttribute("aria-describedby", "guide-action-hint");
        b.onclick = () =>
          perform(async () => {
            b.disabled = true;
            const currentRun = state.demo.id;
            const updated = await api(
              "/api/demo/runs/" +
                encodeURIComponent(currentRun) +
                "/guide/action",
              { action: step.action.id },
            );
            if (state.demo?.id === currentRun) {
              guideData = updated;
              paintDemoGuide(updated);
            }
          });
        actions.append(b);
        const hint = el(
          "p",
          step.action.enabled
            ? "Thao tác này áp dụng cho đúng lượt chạy đang hướng dẫn."
            : step.action.reason,
          "muted",
        );
        hint.id = "guide-action-hint";
        content.append(hint);
      } else if (active && !step.done) {
        content.append(
          el("p", "Hệ thống đang tự xử lý bước này. Chưa cần bấm gì.", "muted"),
        );
      }
      const targetNames = {
        dispatch: "Xem Dispatch outbox",
        outbox: "Xem Result outbox",
        webhook: "Xem Webhook",
        inbox: "Xem Inbox",
        library: "Xem thư viện",
        progress: "Xem diễn biến",
        overview: "Xem Tổng quan",
      };
      const evidence = el(
        "button",
        "Mở " +
          (targetNames[step.target] || "chi tiết")
            .replace(/^Xem /, "")
            .toLowerCase(),
      );
      evidence.onclick = () => {
        void openGuideEvidence(step).catch((e) => notice(e.message));
      };
      actions.append(evidence);
      content.append(actions);
    }
    if (["blocked", "incomplete"].includes(data.status))
      content.append(restoreButton);
    else document.querySelector(".service-panel").append(restoreButton);
  }
  async function renderDemoGuide() {
    const id = state.demo.id;
    try {
      const data = await api(
        "/api/demo/runs/" + encodeURIComponent(id) + "/guide",
      );
      if (state.demo?.id !== id) return;
      guideUnavailable = false;
      guideData = data;
      paintDemoGuide(data);
    } catch {
      if (state.demo?.id !== id) return;
      guideUnavailable = true;
      const stamp = $("observation-checkpoints").querySelector(
        ".comparison-current-time",
      );
      if (stamp && !stamp.textContent.includes("mất kết nối"))
        stamp.textContent += " · Chưa cập nhật được, mất kết nối";
      $("demo-guide").hidden = false;
      $("guide-message").hidden = false;
      $("guide-message").textContent =
        "Chưa đọc được hướng dẫn mới nhất. Các thao tác hướng dẫn tạm khóa; chờ kết nối lại.";
      for (const b of $("guide-current").querySelectorAll("button"))
        b.disabled = true;
      guideRenderKey = null;
    }
  }
  let demoGenerationKey = null;
  async function renderDemoGeneration() {
    const id = state.demo.id;
    const run = await api("/api/demo/runs/" + encodeURIComponent(id));
    if (state.demo?.id !== id) return;
    $("demo-generation").hidden = false;
    const selected = run.jobs.find((j) => j.id === state.job) || run.jobs[0];
    const key = JSON.stringify([run.jobs, run.calls, state.job]);
    const baseline = run.detail.receiver_baseline;
    $("demo-generation-meta").textContent =
      "Nguồn: YouTube + LLM thật · " +
      run.calls.length +
      " lời gọi đã ghi nhận · tối đa " +
      run.detail.max_llm_calls +
      "/job · Bản thư viện trước khi chạy: " +
      (baseline?.version == null ? "chưa có" : "v" + baseline.version);
    if (selected) {
      $("demo-generation-status").textContent =
        selected.result_prepared && selected.status === "QUEUED"
          ? "LLM đã trả · Chờ lưu kết quả"
          : textStatus(selected.stage);
      $("demo-generation-error").hidden = !selected.last_error;
      $("demo-generation-error").textContent =
        selected.last_error?.message || selected.last_error?.code || "";
    }
    if (key !== demoGenerationKey) {
      demoGenerationKey = key;
      const list = $("demo-job-list");
      list.replaceChildren();
      for (const j of run.jobs) {
        const button = el(
          "button",
          "Bản v" + j.version + " · " + textStatus(j.status),
          j.id === state.job ? "selected" : "",
        );
        button.onclick = () => {
          state.job = j.id;
          state.event = j.event_id || null;
          url();
          void refresh();
        };
        list.append(button);
      }
      const calls = $("demo-call-list");
      calls.replaceChildren();
      if (!run.calls.length)
        calls.append(
          el(
            "p",
            "Chưa gọi AI: job có thể đang chờ worker hoặc lấy phụ đề.",
            "muted",
          ),
        );
      for (const c of run.calls) {
        const card = el("div", null, "attempt-card");
        card.append(
          el("strong", c.provider + " · " + c.model),
          facts([
            ["Job", c.job_id],
            ["Kết quả", c.outcome || "Đang chờ phản hồi"],
            ["HTTP", c.http_status || "—"],
            ["Bắt đầu", time(c.request_started_at)],
            ["Kết thúc", time(c.request_finished_at)],
            [
              "Token vào/ra",
              (c.input_tokens ?? "—") + " / " + (c.output_tokens ?? "—"),
            ],
          ]),
        );
        calls.append(card);
      }
    }
    if ($("demo-summary-text").dataset.value !== job?.summary) {
      $("demo-summary-text").replaceChildren(
        job?.summary
          ? markdown(job.summary)
          : el("p", "Bản tóm tắt sẽ hiện khi worker lưu xong.", "muted"),
      );
      $("demo-summary-text").dataset.value = job?.summary || "";
    }
  }
  document
    .querySelectorAll("[data-tab]")
    .forEach((b) => (b.onclick = () => tab(b.dataset.tab)));
  document.querySelectorAll("[data-pane]").forEach(
    (b) =>
      (b.onclick = () => {
        state.pane = b.dataset.pane;
        renderTracking();
      }),
  );
  $("summary-form").onsubmit = async (e) => {
    e.preventDefault();
    if (busy) return;
    busy = true;
    $("submit").disabled = true;
    notice("");
    const pending = JSON.parse(
      sessionStorage.getItem("briefly-pending") || "null",
    );
    const payload = {
      request_id:
        pending?.youtube_url === $("youtube-url").value
          ? pending.request_id
          : crypto.randomUUID(),
      youtube_url: $("youtube-url").value,
      options: { language: $("language").value, length: $("length").value },
    };
    if ($("credential-source").value === "user")
      payload.llm = {
        api_key: $("provider-key").value,
        base_url: $("provider-url").value,
        model: $("provider-model").value,
        api_style: $("api-style").value,
      };
    // Persist only recovery ID and the public input. Never credentials.
    sessionStorage.setItem(
      "briefly-pending",
      JSON.stringify({
        request_id: payload.request_id,
        youtube_url: payload.youtube_url,
      }),
    );
    try {
      const result = await api("/youtube/summaries", payload);
      state.job = result.job_id;
      state.event = null;
      state.demo = null;
      sessionStorage.removeItem("briefly-pending");
      $("provider-key").value = "";
      url();
      await refresh();
    } catch (e) {
      notice(
        "Chưa xác nhận được yêu cầu. " +
          e.message +
          " Hãy kiểm tra lịch sử trước khi gửi lại.",
      );
    } finally {
      busy = false;
      $("submit").disabled = false;
    }
  };
  $("credential-source").onchange = () => {
    $("user-provider").hidden = $("credential-source").value !== "user";
  };
  $("provider-preset").onchange = () => {
    const p = state.providers.find((x) => x.id === $("provider-preset").value);
    if (p) {
      $("provider-url").value = p.base_url;
      $("provider-model").value = p.model;
      $("api-style").value = p.api_style;
    }
  };
  $("copy-summary").onclick = () =>
    navigator.clipboard.writeText(job?.summary || "");
  $("copy-event").onclick = () =>
    navigator.clipboard.writeText(state.event || "");
  $("trace-job").onclick = () => {
    if (!state.demo?.job_ids.includes(job.id)) {
      state.demo = null;
      $("demo-generation").hidden = true;
    }
    state.event = job.event_id;
    $("observation-technical").open = true;
    tab("demo");
  };
  $("open-library").onclick = () => openLibrary(job.video_id);
  $("resummarize").onclick = () => {
    $("youtube-url").value = job.canonical_url;
    $("youtube-url").focus();
  };
  $("refresh-library").onclick = () => loadLibrary();
  $("library-prev").onclick = () => {
    state.offset = Math.max(0, state.offset - 24);
    void loadLibrary();
  };
  $("library-next").onclick = () => {
    state.offset += 24;
    void loadLibrary();
  };
  $("event-filter").onchange = renderEvents;
  $("dispatch-filter").onchange = renderDispatches;
  function caseInfo() {
    const c = state.catalog.find((c) => c.id === $("demo-case").value);
    if (c) {
      if (!$("demo-youtube-url").value)
        $("demo-youtube-url").value = c.default_url;
      const preview = $("case-preview");
      preview.replaceChildren();
      if (c.guide)
        preview.append(
          el(
            "span",
            c.guide.mode === "automatic"
              ? "Tự động chạy · Bạn quan sát"
              : "Cần thao tác theo hướng dẫn",
            "badge",
          ),
          el("p", c.guide.scenario),
          facts([
            ["Để kiểm tra", c.guide.goal],
            ["Tự động", c.guide.automatic],
            ["Bạn thao tác", c.guide.user],
          ]),
        );
    }
  }
  $("demo-case").onchange = () => {
    setViewedDemo(null);
    caseInfo();
    void refresh();
  };
  $("demo-resume-active").onclick = () =>
    perform(async () => {
      const previous = state.activeRun;
      await refreshDemoWorkspace();
      const run =
        state.activeRun || state.runs.find((r) => r.id === previous?.id);
      if (!run) return;
      $("demo-case").value = run.case_id;
      saveUi("briefly-observation:" + run.id, null);
      saveUi("briefly-fold:" + run.id + ":observation-timeline", true);
      saveUi("briefly-run-pane:" + run.id, "timeline");
      caseInfo();
      setViewedDemo(run);
      state.runPane = "timeline";
    });
  $("demo-default-link").onclick = () => {
    $("demo-youtube-url").value =
      state.catalog.find((c) => c.id === $("demo-case").value)?.default_url ||
      "https://www.youtube.com/watch?v=JnfBXjWm7hc";
  };
  $("run-demo").onclick = () =>
    perform(async () => {
      if (
        !$("demo-youtube-url").reportValidity() ||
        !$("demo-call-limit").reportValidity()
      )
        return;
      $("run-demo").disabled = true;
      try {
        const input = {
          case_id: $("demo-case").value,
          youtube_url: $("demo-youtube-url").value,
          options: {
            language: $("demo-language").value,
            length: $("demo-length").value,
          },
          max_llm_calls: Number($("demo-call-limit").value),
        };
        const publicConfig = {
          ...input,
          provider_source: $("credential-source").value,
          provider_url: $("provider-url").value,
          provider_model: $("provider-model").value,
          api_style: $("api-style").value,
        };
        const fingerprint = JSON.stringify(publicConfig);
        const pending = JSON.parse(
          sessionStorage.getItem("briefly-demo-pending") || "null",
        );
        const request_id =
          pending?.fingerprint === fingerprint
            ? pending.request_id
            : crypto.randomUUID();
        sessionStorage.setItem(
          "briefly-demo-pending",
          JSON.stringify({ request_id, fingerprint }),
        );
        const payload = { ...input, request_id };
        if ($("credential-source").value === "user")
          payload.llm = {
            api_key: $("provider-key").value,
            base_url: $("provider-url").value,
            model: $("provider-model").value,
            api_style: $("api-style").value,
          };
        const createdRun = await api("/api/demo/runs", payload);
        state.activeRun = createdRun;
        state.workspaceReady = true;
        state.runs = [
          createdRun,
          ...state.runs.filter((r) => r.id !== createdRun.id),
        ];
        setViewedDemo(createdRun);
        sessionStorage.removeItem("briefly-demo-pending");
        $("provider-key").value = "";
      } finally {
        renderDemoNavigation();
      }
    });
  $("restore").onclick = () =>
    perform(async () => {
      await api("/api/demo/configure", { action: "restore" });
      sessionStorage.removeItem("briefly-demo-pending");
    });
  async function init() {
    const pendingDemo = JSON.parse(
      sessionStorage.getItem("briefly-demo-pending") || "null",
    );
    if (pendingDemo) {
      try {
        const accepted = await api(
          "/api/demo/runs/block09-" + pendingDemo.request_id,
        );
        if (
          accepted.status === "RUNNING" &&
          accepted.source === "youtube_llm"
        ) {
          const recovered = {
            id: accepted.id,
            case_id: accepted.case_id,
            job_ids: accepted.detail.job_ids,
            source: accepted.source,
          };
          sessionStorage.setItem("briefly-demo", JSON.stringify(recovered));
          sessionStorage.removeItem("briefly-demo-pending");
        }
      } catch {}
    }
    const savedDemo = JSON.parse(
      sessionStorage.getItem("briefly-demo") || "null",
    );
    if (
      savedDemo?.source === "youtube_llm" &&
      (!params.get("run") || params.get("run") === savedDemo.id) &&
      (!state.job || savedDemo.job_ids.includes(state.job))
    ) {
      state.demo = savedDemo;
      if (!state.job) state.job = savedDemo.job_ids[0];
    }
    if (!state.demo && params.get("run")) {
      try {
        const run = await api(
          "/api/demo/runs/" + encodeURIComponent(params.get("run")),
        );
        if (run.source === "youtube_llm") {
          state.demo = {
            id: run.id,
            case_id: run.case_id,
            job_ids: run.detail.job_ids,
            source: run.source,
          };
          if (!state.job || !state.demo.job_ids.includes(state.job))
            state.job = state.demo.job_ids[0];
        }
      } catch {
        notice(
          "Chưa khôi phục được lượt chạy từ đường dẫn. Hãy kiểm tra kết nối trước khi tạo lượt mới.",
        );
      }
    }
    const pending = JSON.parse(
      sessionStorage.getItem("briefly-pending") || "null",
    );
    if (pending) {
      try {
        const saved = await api("/api/requests/" + pending.request_id);
        state.job = saved.job_id;
        sessionStorage.removeItem("briefly-pending");
      } catch {
        notice(
          "Yêu cầu trước chưa được xác nhận. Xem lịch sử; gửi lại cùng link sẽ dùng lại request ID.",
        );
      }
    }
    try {
      const [providerResult, catalogResult] = await Promise.allSettled([
        api("/api/providers"),
        api("/api/demo/catalog"),
      ]);
      const providers =
        providerResult.status === "fulfilled"
          ? providerResult.value
          : {
              presets: [],
              defaults: {
                model: "Chưa tải được cấu hình AI",
                configured: false,
              },
            };
      const catalog =
        catalogResult.status === "fulfilled" ? catalogResult.value : [];
      state.providers = providers.presets;
      state.catalog = catalog;
      $("provider-default").textContent =
        providers.defaults.model +
        " · " +
        (providers.defaults.configured
          ? "Đã có key mặc định"
          : "Chưa có key mặc định");
      for (const p of state.providers) {
        const o = el("option", p.name);
        o.value = p.id;
        $("provider-preset").append(o);
      }
      $("provider-preset").dispatchEvent(new Event("change"));
      for (const c of catalog) {
        const o = el("option", c.id + " · " + c.title);
        o.value = c.id;
        $("demo-case").append(o);
      }
      await refreshDemoWorkspace();
      const savedView = readSaved("briefly-demo-view");
      const chosenCase =
        (params.get("run") && state.demo?.case_id) ||
        params.get("case") ||
        savedView?.case_id ||
        state.demo?.case_id ||
        state.activeRun?.case_id ||
        "H0";
      $("demo-case").value = catalog.some((c) => c.id === chosenCase)
        ? chosenCase
        : "H0";
      if (state.tab === "demo") {
        const caseId = $("demo-case").value;
        const explicit =
          params.get("run") && state.demo?.case_id === caseId
            ? state.demo
            : null;
        setViewedDemo(explicit || null, true);
      }
      caseInfo();
      renderDemoNavigation();
    } catch (e) {
      notice(e.message);
    }
    tab(state.tab);
    setInterval(() => {
      if (!document.hidden) void refresh();
    }, 2000);
  }
  void init();
})();
