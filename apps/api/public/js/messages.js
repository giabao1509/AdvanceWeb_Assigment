(() => {
  const get = (id) => document.getElementById(id);
  const create = (tag, text, cls) => {
    const node = document.createElement(tag);
    if (text != null) node.textContent = String(text);
    if (cls) node.className = cls;
    return node;
  };
  const formatter = new Intl.DateTimeFormat("vi-VN", {
    dateStyle: "short",
    timeStyle: "medium",
    timeZone: "Asia/Ho_Chi_Minh",
  });
  function time(value) {
    const node = create(
      "time",
      value ? formatter.format(new Date(value)) : "—",
    );
    if (value) {
      node.dateTime = value;
      node.title = value;
    }
    return node;
  }
  function field(label, value) {
    const node = create("div", null, "message-line");
    node.append(create("span", label, "muted"), time(value));
    return node;
  }
  function ids(message) {
    const cell = create("td");
    const id = create("code", message.message_id || "Không có message_id");
    const link = create("a", message.job_id || "Không rõ job");
    if (message.job_id)
      link.href = `/?job=${encodeURIComponent(message.job_id)}`;
    cell.append(id, link);
    return cell;
  }
  function observation(m) {
    if (m.status === "DEAD_LETTERED")
      return m.stage === "DLQ_PENDING"
        ? "DLQ chờ confirm"
        : m.dlq_at
          ? "DLQ đã confirm (DB)"
          : "Dead-letter · chưa có DLQ event";
    if (m.status === "DONE")
      return m.ack_at &&
        m.summary_committed_at &&
        Date.parse(m.ack_at) >= Date.parse(m.summary_committed_at)
        ? "DONE · ACK đã gửi"
        : "DONE · chưa ghi nhận ACK sau commit";
    if (m.stage === "RETRY_WAIT") return "Chờ retry (DB)";
    if (m.stage !== "QUEUED") return "Đã nhận xử lý (DB)";
    return m.published_at ? "Đã publish · chờ worker" : "Chưa ghi nhận publish";
  }
  let applied = {
      state: "active",
      search: "",
      since: "",
      until: "",
      include_archived: "",
    },
    offset = 0,
    busy = false,
    queued = false,
    generation = 0;
  const params = new URLSearchParams(location.search);
  for (const key of ["state", "search", "since", "until", "include_archived"])
    if (params.has(`message_${key}`))
      applied[key] = params.get(`message_${key}`);
  if (!["active", "queued", "dlq", "done", "all"].includes(applied.state))
    applied.state = "active";
  get("message-state").value = applied.state;
  get("message-search").value = applied.search;
  get("message-archived").checked = applied.include_archived === "1";
  const toInput = (value) =>
    value && Number.isFinite(Date.parse(value))
      ? new Date(Date.parse(value) + 7 * 3600000).toISOString().slice(0, 16)
      : "";
  get("message-since").value = toInput(applied.since);
  get("message-until").value = toInput(applied.until);
  async function load() {
    if (busy) {
      queued = true;
      return;
    }
    busy = true;
    const current = ++generation;
    try {
      const query = new URLSearchParams({
        state: applied.state,
        limit: "50",
        offset: String(offset),
      });
      for (const key of ["search", "since", "until", "include_archived"])
        if (applied[key]) query.set(key, applied[key]);
      if (get("version").value) query.set("mode", get("version").value);
      const response = await fetch(`/api/evidence/messages?${query}`, {
        signal: AbortSignal.timeout(8000),
      });
      const data = await response.json();
      if (!response.ok)
        throw new Error(data.message || "Không đọc được messages.");
      if (current !== generation) return;
      offset = data.offset;
      get("message-error").hidden = true;
      get("messages").replaceChildren();
      for (const m of data.messages) {
        const row = create("tr");
        row.dataset.messageId = m.message_id;
        row.dataset.jobId = m.job_id;
        const group = create("td");
        group.append(
          create("code", m.test_run_id || "Luồng người dùng"),
          create(
            "div",
            `${m.execution_mode} / #${m.summary_version} · ${m.provider_mode.toUpperCase()}`,
          ),
        );
        const state = create("td");
        state.append(
          create("span", observation(m), "badge"),
          create("div", m.stage, "mono muted"),
        );
        const stamps = create("td");
        stamps.append(
          field("Tạo", m.created_at),
          field("Publish", m.confirmed_at || m.published_at),
        );
        if (m.delivered_at)
          stamps.append(field("Nhận gần nhất", m.delivered_at));
        if (m.dlq_at) stamps.append(field("DLQ confirm", m.dlq_at));
        if (m.replayed_at) stamps.append(field("Replay", m.replayed_at));
        if (m.ack_at) stamps.append(field("ACK worker", m.ack_at));
        const detail = create("td");
        detail.append(
          create(
            "div",
            `${m.attempt_count} attempts · replay #${m.replay_generation}`,
          ),
        );
        if (m.error_code) detail.append(create("code", m.error_code));
        if (m.redelivered) detail.append(create("div", "Có redelivery"));
        row.append(ids(m), group, state, stamps, detail);
        get("messages").append(row);
      }
      if (!data.messages.length) {
        const row = create("tr"),
          cell = create(
            "td",
            get("version").value === "V0"
              ? "V0 xử lý đồng bộ, không có broker message."
              : "Không có message phù hợp bộ lọc.",
            "empty",
          );
        cell.colSpan = 5;
        row.append(cell);
        get("messages").append(row);
      }
      get("message-updated").textContent =
        `DB/events · cập nhật ${formatter.format(new Date(data.captured_at))} · thời gian ISO đầy đủ khi rê chuột vào timestamp`;
      get("message-page").textContent =
        `${data.total ? offset + 1 : 0}–${offset + data.messages.length} / ${data.total} messages`;
      get("message-prev").disabled = offset === 0;
      get("message-next").disabled =
        offset + data.messages.length >= data.total;
    } catch (error) {
      get("message-error").textContent =
        `${error.message} Dữ liệu đã tải trước đó được giữ lại.`;
      get("message-error").hidden = false;
    } finally {
      busy = false;
      if (queued) {
        queued = false;
        void load();
      }
    }
  }
  get("message-filters").addEventListener("submit", (event) => {
    event.preventDefault();
    applied = {
      state: get("message-state").value,
      search: get("message-search").value.trim(),
      include_archived: get("message-archived").checked ? "1" : "",
      since: get("message-since").value
        ? new Date(`${get("message-since").value}+07:00`).toISOString()
        : "",
      until: get("message-until").value
        ? new Date(`${get("message-until").value}+07:00`).toISOString()
        : "",
    };
    offset = 0;
    ++generation;
    const url = new URL(location.href);
    for (const [key, value] of Object.entries(applied)) {
      if (value) url.searchParams.set(`message_${key}`, value);
      else url.searchParams.delete(`message_${key}`);
    }
    history.replaceState(null, "", url);
    void load();
  });
  get("version").addEventListener("change", () => {
    offset = 0;
    ++generation;
    void load();
  });
  get("refresh").addEventListener("click", () => void load());
  get("message-prev").addEventListener("click", () => {
    offset = Math.max(0, offset - 50);
    ++generation;
    void load();
  });
  get("message-next").addEventListener("click", () => {
    offset += 50;
    ++generation;
    void load();
  });
  get("broker-snapshot-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    get("snapshot-error").hidden = true;
    get("snapshot-submit").disabled = true;
    try {
      const queue = get("snapshot-queue").value;
      const response = await fetch(
        `/api/evidence/queues/${encodeURIComponent(queue)}/messages`,
        {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-lab-token": get("snapshot-token").value,
          },
          body: JSON.stringify({ limit: Number(get("snapshot-limit").value) }),
          signal: AbortSignal.timeout(20000),
        },
      );
      const data = await response.json();
      if (!response.ok) throw new Error(data.message || data.code);
      get("snapshot-messages").replaceChildren();
      for (const m of data.messages) {
        const row = create("tr"),
          stamps = create("td");
        stamps.append(
          time(m.message_timestamp),
          create(
            "div",
            m.timestamp_source || "Không có timestamp nguồn",
            "muted",
          ),
        );
        const metadata = create("td");
        metadata.append(
          create(
            "div",
            `Persistent: ${m.persistent ? "có" : "không"} · redelivered trước snapshot: ${m.redelivered_before_inspection ? "có" : "không"}`,
          ),
        );
        if (m.error_code)
          metadata.append(create("code", `${m.error_type} / ${m.error_code}`));
        row.append(
          ids(m),
          create(
            "td",
            `${m.execution_mode || "—"} / #${m.summary_version ?? "—"}`,
          ),
          stamps,
          metadata,
        );
        get("snapshot-messages").append(row);
      }
      get("snapshot-status").textContent =
        `RabbitMQ ${data.queue} · chụp ${formatter.format(new Date(data.captured_at))} · ${data.messages.length}/${data.ready_before} ready messages${data.truncated ? " (đã giới hạn)" : ""}. ${data.inspection_effect}`;
    } catch (error) {
      get("snapshot-error").textContent = error.message;
      get("snapshot-error").hidden = false;
    } finally {
      get("snapshot-submit").disabled = false;
      get("snapshot-token").value = "";
    }
  });
  get("advanced").addEventListener("toggle", () => {
    if (get("advanced").open) void load();
  });
  setInterval(() => {
    if (get("advanced").open) void load();
  }, 5000);
})();
