const $ = (id) => document.getElementById(id);
const hints = {
  V0: "Xử lý trực tiếp trong request. Có thể phải chờ lâu; kết quả trả về khi hoàn tất.",
  V1: "Hàng đợi → worker → lưu kết quả → xác nhận. Không tự thử lại khi lỗi.",
  V2: "Xử lý qua hàng đợi. Lỗi tạm thời thử lại sau 1 / 3 / 9 giây, tối đa 4 lần.",
  V3: "Như V2, thêm quan sát và kiểm chứng khôi phục khi worker bị gián đoạn.",
};
let currentJob = null,
  pollGeneration = 0,
  summaryContent = "";
let providerSettings = null;
function llmInput() {
  if ($("credential-source").value !== "user") return undefined;
  return {
    base_url: $("provider-url").value,
    api_style: $("api-style").value,
    model: $("provider-model").value,
    api_key: $("provider-key").value,
  };
}
function chooseProvider() {
  const p = providerSettings?.presets.find(
    (p) => p.id === $("provider-preset").value,
  );
  if (p) {
    $("provider-url").value = p.base_url;
    $("api-style").value = p.api_style;
    $("provider-model").value = p.model;
  }
}
$("credential-source").addEventListener("change", () => {
  $("byok-fields").hidden = $("credential-source").value !== "user";
  for (const id of ["provider-url", "provider-model", "provider-key"])
    $(id).required = $("credential-source").value === "user";
});
$("provider-preset").addEventListener("change", chooseProvider);
void fetch("/api/providers")
  .then((r) => r.json())
  .then((p) => {
    providerSettings = p;
    $("default-provider").textContent =
      `${new URL(p.defaults.base_url).hostname} · ${p.defaults.model}`;
    for (const preset of p.presets) {
      const opt = document.createElement("option");
      opt.value = preset.id;
      opt.textContent = preset.name;
      $("provider-preset").append(opt);
    }
    const custom = document.createElement("option");
    custom.value = "custom";
    custom.textContent = "Endpoint tương thích khác";
    $("provider-preset").append(custom);
    $("provider-preset").value =
      p.presets.find((x) => x.base_url === p.defaults.base_url)?.id || "openai";
    chooseProvider();
  })
  .catch(() => {});
const saved = localStorage.getItem("execution_mode");
if (hints[saved])
  document.querySelector(`input[value="${saved}"]`).checked = true;
function selectedMode() {
  return document.querySelector('input[name="mode"]:checked').value;
}
function hint() {
  $("mode-hint").textContent = hints[selectedMode()];
  $("mode-current").textContent = selectedMode();
  localStorage.setItem("execution_mode", selectedMode());
}
document.querySelectorAll('input[name="mode"]').forEach((x) =>
  x.addEventListener("change", () => {
    hint();
    $("mode-menu").open = false;
  }),
);
hint();
async function api(path, init) {
  const res = await fetch(path, init);
  let body;
  try {
    body = await res.json();
  } catch {
    throw new Error(
      "Server chưa trả kết quả. Request V0 có thể vẫn đang xử lý; kiểm tra lại trước khi gửi mới.",
    );
  }
  if (!res.ok)
    throw new Error(body.message || body.code || `HTTP ${res.status}`);
  return body;
}
function failure(error) {
  $("error").textContent = error.message;
  $("error").hidden = false;
}
function markdown(text) {
  const fragment = document.createDocumentFragment();
  for (const line of text.split("\n")) {
    const heading = /^#{1,3} /.test(line);
    const node = document.createElement(heading ? "h2" : "p");
    node.textContent = heading
      ? line.replace(/^#{1,3} /, "")
      : line.replace(/^[-*] /, "• ");
    fragment.append(node);
  }
  return fragment;
}
async function render(job) {
  currentJob = job.job_id || job.id;
  $("job-panel").hidden = false;
  $("job-status").textContent = job.status;
  $("job-mode").textContent =
    `${job.execution_mode} · Bản #${job.summary_version ?? job.version}`;
  $("job-id").textContent = `Job ${currentJob}`;
  $("progress").textContent =
    {
      QUEUED: "Đang chờ worker…",
      FETCHING_TRANSCRIPT: "Đang lấy phụ đề…",
      TRANSCRIBING_AUDIO: "Đang chuyển audio thành văn bản…",
      SUMMARIZING: "Đang tóm tắt nội dung…",
      RETRY_WAIT: "Dịch vụ tạm bận. Đang chờ lần thử tiếp theo…",
      DONE: "Đã hoàn tất.",
      DEAD_LETTERED: "Không thể hoàn tất xử lý.",
    }[job.stage || job.status] || job.stage;
  if (job.last_error && job.status === "DEAD_LETTERED")
    failure(new Error(`${job.last_error.message} (${job.last_error.code})`));
  if (job.summary) {
    summaryContent = job.summary.content;
    $("summary-text").replaceChildren(markdown(summaryContent));
    $("result").hidden = false;
  }
  if (job.video_id)
    try {
      const v = await api(`/videos/${encodeURIComponent(job.video_id)}`);
      if (v.title) {
        const box = $("metadata");
        box.replaceChildren();
        if (v.thumbnail_url?.startsWith("https://i.ytimg.com/")) {
          const img = document.createElement("img");
          img.src = v.thumbnail_url;
          img.alt = "Ảnh đại diện video";
          box.append(img);
        }
        const div = document.createElement("div"),
          title = document.createElement("strong"),
          detail = document.createElement("p");
        title.textContent = v.title;
        detail.textContent = `${v.channel || ""} · ${Math.round(v.duration_sec || 0)} giây`;
        div.append(title, detail);
        box.append(div);
      }
      if (v.canonical_url && !$("youtube-url").value)
        $("youtube-url").value = v.canonical_url;
    } catch {}
}
async function poll(id) {
  const generation = ++pollGeneration,
    start = Date.now();
  $("resume").hidden = true;
  try {
    while (generation === pollGeneration) {
      const job = await api(`/summaries/${encodeURIComponent(id)}`);
      if (generation !== pollGeneration) return;
      await render(job);
      if (job.status !== "QUEUED") return;
      if (Date.now() - start > 600000) {
        $("progress").textContent =
          "Quá thời gian chờ giao diện. Job vẫn có thể đang chạy; kiểm tra lại theo Job ID.";
        $("resume").hidden = false;
        return;
      }
      await new Promise((r) => setTimeout(r, 1500));
    }
  } catch (e) {
    failure(e);
    $("resume").hidden = false;
  }
}
$("summary-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  ++pollGeneration;
  $("error").hidden = true;
  $("result").hidden = true;
  $("metadata").replaceChildren();
  $("transcript-panel").hidden = true;
  $("submit").disabled = true;
  const execution_mode = selectedMode();
  $("job-panel").hidden = false;
  $("progress").textContent =
    execution_mode === "V0"
      ? "Đang xử lý đồng bộ. Giữ trang mở trong khi chờ…"
      : "Đang gửi yêu cầu…";
  $("job-status").textContent = execution_mode;
  $("job-id").textContent = "";
  try {
    const job = await api("/youtube/summaries", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        youtube_url: $("youtube-url").value,
        execution_mode,
        options: { language: $("language").value, length: $("length").value },
        llm: llmInput(),
      }),
    });
    currentJob = job.job_id;
    history.replaceState(null, "", `/?job=${encodeURIComponent(currentJob)}`);
    await render(job);
    if (job.status === "QUEUED") void poll(currentJob);
  } catch (error) {
    failure(error);
  } finally {
    $("submit").disabled = false;
    $("provider-key").value = "";
  }
});
$("resume").addEventListener("click", () => currentJob && poll(currentJob));
$("again").addEventListener("click", () => $("summary-form").requestSubmit());
$("copy").addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText(summaryContent);
    $("copy").textContent = "Đã copy";
    setTimeout(() => ($("copy").textContent = "Copy"), 1500);
  } catch {
    failure(
      new Error(
        "Trình duyệt không cho phép copy. Bạn có thể chọn và sao chép văn bản.",
      ),
    );
  }
});
$("show-transcript").addEventListener("click", async () => {
  try {
    const t = await api(
      `/summaries/${encodeURIComponent(currentJob)}/transcript`,
    );
    $("transcript-text").textContent = t.text;
    $("transcript-panel").hidden = false;
    $("transcript-panel").open = true;
    $("timestamps").replaceChildren();
    const job = await api(`/summaries/${encodeURIComponent(currentJob)}`);
    const id = job.video_id.slice(3);
    if (/^[\w-]{11}$/.test(id))
      for (const s of t.segments.filter((_, i) => i % 10 === 0).slice(0, 40)) {
        const a = document.createElement("a"),
          sec = Math.floor(s.start_ms / 1000);
        a.href = `https://www.youtube.com/watch?v=${id}&t=${sec}s`;
        a.target = "_blank";
        a.rel = "noopener noreferrer";
        a.textContent = `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, "0")}`;
        $("timestamps").append(a);
      }
  } catch (e) {
    failure(e);
  }
});
const restored = new URLSearchParams(location.search).get("job");
if (restored) {
  currentJob = restored;
  void poll(restored);
}
