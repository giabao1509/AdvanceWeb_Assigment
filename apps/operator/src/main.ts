import Fastify from "fastify";
import { randomUUID, timingSafeEqual } from "node:crypto";
import { mkdir, writeFile, rename } from "node:fs/promises";
import { resolve } from "node:path";
import { pool, transaction } from "../../../packages/database/src/db.js";
import { migrate } from "../../../packages/database/src/migrate.js";
import { config } from "../../../packages/shared/src/config.js";
import { youtubeUrl } from "../../../packages/shared/src/validation.js";
import { LabError } from "../../../packages/shared/src/errors.js";
import { demoSteps, demoView } from "../../../packages/shared/src/demos.js";
import { minimumRealCalls } from "../../../packages/shared/src/cases.js";
import { start } from "../../api/src/lab.js";
import { liveQueues } from "../../api/src/evidence.js";
import { humanError } from "../../api/src/presentation.js";
import { openBroker } from "../../../packages/messaging/src/broker.js";
import { control, inspect, engine } from "./docker.js";
type Row = Record<string, any>;
const base = "http://api:3000";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until<T>(
  read: () => Promise<T>,
  check: (v: T) => boolean,
  timeout = 360000,
): Promise<T> {
  const end = Date.now() + timeout;
  for (;;) {
    const v = await read();
    if (check(v)) return v;
    if (Date.now() > end)
      throw new LabError(
        "DEMO_TIMEOUT",
        "Chưa quan sát được điều cần xảy ra. Dừng bước này và khôi phục hạ tầng để kiểm tra.",
        false,
        409,
      );
    await sleep(500);
  }
}
function ensure(ok: unknown, message: string): asserts ok {
  if (!ok) throw new LabError("DEMO_OBSERVATION_MISMATCH", message, false, 409);
}
async function api(path: string, body?: unknown) {
  const before = performance.now();
  const r = await fetch(base + path, {
    method: body === undefined ? "GET" : "POST",
    headers: {
      "content-type": "application/json",
      "x-lab-token": config.testToken,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(360000),
  });
  return {
    status: r.status,
    body: await r.json(),
    latency_ms: performance.now() - before,
  };
}
async function row(id: string) {
  return (
    await pool.query(
      "SELECT d.*,e.youtube_url,e.max_real_calls,e.created_at FROM demo_sessions d JOIN lab_executions e ON e.id=d.id WHERE d.id=$1",
      [id],
    )
  ).rows[0];
}
async function state(id: string) {
  const jobs = (
    await pool.query(
      "SELECT id,message_id,status,published_at,execution_mode,created_at,updated_at,last_error->>'code' AS error_code FROM jobs WHERE test_run_id=$1 ORDER BY created_at",
      [id],
    )
  ).rows;
  const ids = jobs.map((j) => j.id);
  const [a, s, c, e] = await Promise.all([
    pool.query(
      "SELECT id,job_id,attempt_no,result,redelivered,worker_id,started_at,finished_at FROM processing_attempts WHERE job_id=ANY($1::text[]) ORDER BY id",
      [ids],
    ),
    pool.query(
      "SELECT id,job_id,version,created_at FROM summaries WHERE job_id=ANY($1::text[])",
      [ids],
    ),
    pool.query(
      "SELECT id,job_id,outcome,http_status,request_started_at,request_finished_at FROM llm_invocations WHERE job_id=ANY($1::text[]) ORDER BY id",
      [ids],
    ),
    pool.query(
      "SELECT id,job_id,event,worker_id,detail,created_at FROM process_events WHERE job_id=ANY($1::text[]) ORDER BY id",
      [ids],
    ),
  ]);
  return {
    jobs,
    attempts: a.rows,
    summaries: s.rows,
    calls: c.rows,
    events: e.rows,
  };
}
async function persist(d: Row) {
  await pool.query("UPDATE demo_sessions SET data=$2 WHERE id=$1", [
    d.id,
    d.data,
  ]);
}
async function action(d: Row, service: string, op: "start" | "stop" | "kill") {
  const started_at = new Date().toISOString();
  const result = await control(service, op);
  d.data.operations ||= [];
  d.data.operations.push({
    operation: [op, service],
    started_at,
    finished_at: new Date().toISOString(),
    exit_code: 0,
    container: result,
  });
  await persist(d);
  return result;
}
async function ready() {
  await until(
    () => api("/health").catch(() => ({ status: 0, body: {}, latency_ms: 0 })),
    (r) => r.status === 200 && r.body.rabbitmq === "ok",
    60000,
  );
}
async function restore(d: Row) {
  if (d.data.marker_pending) {
    const target = d.data.marker_target || "worker-1";
    if ((await inspect(target)).running) await action(d, target, "kill");
    d.data.marker_pending = false;
    await persist(d);
  }
  for (const service of ["rabbitmq", "api", "worker-1", "worker-2"])
    await action(d, service, "start");
  await ready();
  await until(
    () => api("/health"),
    (r) => r.body.workers?.filter((w: Row) => w.healthy).length === 2,
    45000,
  );
}
async function submit(d: Row, marker?: string, direct = false) {
  const r = await api(direct ? "/baseline/summaries" : "/summaries", {
    video_id: `demo:${d.run_id}`,
    test_run_id: d.run_id,
    execution_mode: "V3",
    options: { language: "vi", length: "short" },
    ...(marker ? { test_config: { crash_marker: marker } } : {}),
  });
  d.data.http ||= [];
  d.data.http.push({
    status: r.status,
    latency_ms: r.latency_ms,
    job_id: r.body.job_id || r.body.id || null,
  });
  await persist(d);
  return r;
}
async function pending() {
  const b = await openBroker();
  try {
    const size = (await b.channel.checkQueue("summaries")).messageCount;
    const messages = [];
    for (let i = 0; i < size; i++) {
      const m = await b.channel.get("summaries", { noAck: false });
      if (!m) break;
      messages.push({
        id: m.properties.messageId,
        persistent: m.properties.deliveryMode === 2,
      });
    }
    return messages;
  } finally {
    await b.connection.close();
  }
}
async function marker(d: Row, name: string) {
  return until(
    async () => {
      const s = await state(d.run_id);
      const failed = s.jobs.find((j) => j.status === "DEAD_LETTERED");
      if (failed)
        throw new LabError(
          "DEMO_JOB_FAILED",
          humanError(failed.error_code),
          false,
          409,
        );
      return s;
    },
    (s) =>
      s.events.some(
        (e) => e.event === "CRASH_MARKER" && e.detail.marker === name,
      ),
    360000,
  );
}
async function finished(d: Row, ids: string[]) {
  return until(
    async () => {
      const s = await state(d.run_id);
      const failed = s.jobs.find(
        (j) => ids.includes(j.id) && j.status === "DEAD_LETTERED",
      );
      if (failed)
        throw new LabError(
          "DEMO_JOB_FAILED",
          humanError(failed.error_code),
          false,
          409,
        );
      return s;
    },
    (s) =>
      ids.every(
        (id) =>
          s.jobs.find((j) => j.id === id)?.status === "DONE" &&
          s.events.some((e) => e.job_id === id && e.event === "ACK_SENT"),
      ),
    600000,
  );
}
function check(name: string, passed: boolean, actual: unknown) {
  return { name, passed, actual };
}
async function saveReport(d: Row) {
  const s = await state(d.run_id);
  let assertions: Row[] = [];
  if (d.case_id !== "B0") {
    if (d.case_id === "F6")
      assertions = [
        check(
          "broker unavailable preserves orphan",
          d.data.down_status === 503 &&
            s.jobs.some((j) => j.id === d.data.down_job && !j.published_at),
          d.data.down_status,
        ),
        check(
          "same five persistent messages survive restart",
          d.data.persisted === true,
          d.data.after_messages,
        ),
        check(
          "five accepted jobs completed",
          d.data.accepted.every(
            (id: string) => s.jobs.find((j) => j.id === id)?.status === "DONE",
          ) && s.summaries.length === 5,
          s.summaries.length,
        ),
        check(
          "API actually killed at publish boundary",
          d.data.api_killed === true,
          d.data.api_killed,
        ),
        check(
          "two unpublished jobs remain with no attempts",
          [d.data.down_job, d.data.gap_job].every(
            (id) =>
              s.jobs.some(
                (j) => j.id === id && j.status === "QUEUED" && !j.published_at,
              ) && !s.attempts.some((a) => a.job_id === id),
          ),
          s.jobs,
        ),
      ];
    else {
      const committed = d.case_id === "F5",
        calls = d.case_id === "F8" ? 2 : 1;
      assertions = [
        check(
          "unacked delivery observed at boundary",
          d.data.unacked === true,
          d.data.marker_queues,
        ),
        check("process really killed", d.data.killed === true, d.data.killed),
        check(
          "actual boundary observed",
          d.data.boundary === true,
          d.data.boundary_state,
        ),
        check(
          "redelivery keeps one summary",
          s.jobs[0]?.status === "DONE" &&
            s.summaries.length === 1 &&
            s.attempts.some((a) => a.redelivered),
          s.summaries.length,
        ),
        check(
          "actual provider call count",
          s.calls.length === calls,
          s.calls.length,
        ),
        check(
          "recovery history recorded",
          s.attempts.some(
            (a) => a.result === (committed ? "DUPLICATE" : "CRASHED"),
          ),
          s.attempts.map((a) => a.result),
        ),
      ];
    }
  }
  const samples = (d.data.http || []).map((r: Row) => ({
    http_status: r.status,
    latency_ms: r.latency_ms,
    job: {
      status: s.jobs.find((j) => j.id === r.job_id)?.status,
      message_id: s.jobs.find((j) => j.id === r.job_id)?.message_id,
    },
  }));
  const passed =
    d.case_id === "B0"
      ? samples.length === 5 &&
        samples.every(
          (r: Row) =>
            r.http_status === 200 &&
            r.job.status === "DONE" &&
            r.job.message_id === null,
        )
      : assertions.every((a) => a.passed);
  const report = {
    run_id: d.run_id,
    execution_id: d.id,
    case_id: d.case_id,
    application_version: d.case_id === "B0" ? "V0" : "V3",
    provider_mode: "real",
    source: "interactive_demo",
    status: passed ? "PASS" : "FAIL",
    created_at: d.created_at,
    finished_at: new Date().toISOString(),
    assertions,
    ...(d.case_id === "B0" ? { samples } : {}),
    evidence: {
      job_ids: s.jobs.map((j) => j.id),
      process_events: d.data.operations || [],
    },
    operator_observations: d.observations,
  };
  const dir = resolve(
    process.env.TEST_RUNS_DIR || "test-results",
    "runs",
    d.run_id,
  );
  await mkdir(dir, { recursive: true });
  for (const [file, value] of [
    ["snapshots.json", { ...s, steps: d.data.snapshots || [] }],
    ["result.json", report],
  ] as const) {
    await writeFile(
      resolve(dir, file + ".tmp"),
      JSON.stringify(value, null, 2),
    );
    await rename(resolve(dir, file + ".tmp"), resolve(dir, file));
  }
  await pool.query(
    "UPDATE demo_sessions SET status=$2,message=$3,updated_at=now() WHERE id=$1",
    [
      d.id,
      passed ? "PASS" : "FAIL",
      passed
        ? "Demo hoàn tất; những điều cần chứng minh đã được ghi nhận."
        : "Có điều chưa khớp mong đợi. Kết quả thực tế và lịch sử được giữ lại.",
    ],
  );
  await pool.query(
    "UPDATE lab_executions SET status=$2,results=$3,finished_at=now() WHERE id=$1",
    [d.id, passed ? "PASS" : "FAIL", JSON.stringify([report])],
  );
}
async function perform(d: Row): Promise<string> {
  if (d.case_id === "B0") {
    const r = await submit(d, undefined, true);
    ensure(r.status === 200, humanError(r.body?.code));
    return `Yêu cầu ${d.step + 1} hoàn tất sau ${(r.latency_ms / 1000).toFixed(1)} giây, không đi qua hàng đợi.`;
  }
  if (d.case_id !== "F6") {
    const mark = {
      F1: "before_llm_call",
      F5: "after_commit_before_ack",
      F8: "after_llm_before_commit",
    }[d.case_id as "F1" | "F5" | "F8"];
    if (d.step === 0) {
      await action(d, "worker-2", "stop");
      await action(d, "worker-1", "start");
      await ready();
      const r = await submit(d, mark);
      ensure(r.status === 202, "Chưa gửi được yêu cầu demo.");
      const s = await marker(d, mark);
      d.data.marker_pending = true;
      d.data.marker_target = "worker-1";
      await persist(d);
      const q = await until(
        () => liveQueues(),
        (q) => q.some((x: Row) => x.name === "summaries" && x.unacked >= 1),
        20000,
      );
      d.data.marker_queues = q;
      d.data.unacked = true;
      d.data.boundary =
        s.jobs[0].status === (d.case_id === "F5" ? "DONE" : "QUEUED") &&
        s.summaries.length === (d.case_id === "F5" ? 1 : 0) &&
        s.calls.length === (d.case_id === "F1" ? 0 : 1) &&
        s.calls.every((c) => c.outcome === "SUCCEEDED");
      d.data.boundary_state = s;
      ensure(
        d.data.boundary,
        "Trạng thái tại điểm dừng chưa đúng mong đợi; xem lời gọi AI và kết quả đã lưu.",
      );
      await persist(d);
      return `${s.calls.length} lời gọi AI thật; ${s.summaries.length} bản tóm tắt đã lưu. Message đang được bộ xử lý giữ và chưa xác nhận.`;
    }
    if (d.step === 1) {
      const killed = await action(d, "worker-1", "kill");
      d.data.killed = !killed.running && killed.exit_code === 137;
      d.data.marker_pending = false;
      await persist(d);
      ensure(
        d.data.killed,
        "Chưa xác nhận được tiến trình đã bị dừng đột ngột.",
      );
      await until(
        async () => {
          const b = await openBroker();
          try {
            return (await b.channel.checkQueue("summaries")).messageCount;
          } finally {
            await b.connection.close();
          }
        },
        (n) => n >= 1,
        15000,
      );
      return "Bộ xử lý 1 đã dừng thật. Message đã quay về hàng đợi; bộ xử lý 2 vẫn đang dừng.";
    }
    if (d.step === 2) {
      await action(d, "worker-2", "start");
      const s = await finished(
        d,
        (await state(d.run_id)).jobs.map((j) => j.id),
      );
      ensure(
        s.attempts.some((a) => a.redelivered),
        "Chưa ghi nhận message được giao lại.",
      );
      return `Công việc đã hoàn tất sau khi giao lại: ${s.calls.length} lời gọi AI thật, ${s.summaries.length} bản tóm tắt. ${d.case_id === "F5" ? "Bộ xử lý nhận ra kết quả đã có và không gọi AI thêm." : "Lịch sử trước khi dừng vẫn được giữ."}`;
    }
    await restore(d);
    return "Cả hai bộ xử lý đã hoạt động trở lại. Đã lưu diễn biến và kết quả demo.";
  }
  switch (d.step) {
    case 0: {
      await action(d, "worker-1", "stop");
      await action(d, "worker-2", "stop");
      d.data.accepted = [];
      for (let i = 0; i < 5; i++) {
        const r = await submit(d);
        ensure(r.status === 202, "Có yêu cầu chưa được bộ phân phối xác nhận.");
        d.data.accepted.push(r.body.job_id);
        await persist(d);
      }
      const messages = await pending();
      ensure(
        messages.length === 5 && messages.every((m) => m.persistent),
        "Cần đúng 5 message bền vững để trình diễn ca này. Hãy dọn hoạt động cũ trước.",
      );
      d.data.before_messages = messages;
      await persist(d);
      return "Đã gửi đủ 5 message. Cả hai bộ xử lý đang dừng; chưa gọi AI.";
    }
    case 1:
      await action(d, "rabbitmq", "stop");
      return "Bộ phân phối đã dừng thật. Bạn có thể thử gửi một yêu cầu ở bước tiếp theo.";
    case 2: {
      const r = await submit(d);
      const s = await state(d.run_id);
      const orphan = s.jobs.find((j) => !d.data.accepted.includes(j.id));
      d.data.down_status = r.status;
      d.data.down_job = orphan?.id;
      await persist(d);
      ensure(
        r.status === 503 && orphan && !orphan.published_at,
        "Cần quan sát lỗi 503 cùng công việc đã lưu nhưng chưa gửi được.",
      );
      return "Nhận lỗi 503. Công việc đã lưu nhưng chưa gửi được, vẫn giữ để đối chiếu; không tự gửi lại.";
    }
    case 3: {
      await action(d, "rabbitmq", "start");
      await ready();
      const messages = await pending();
      d.data.after_messages = messages;
      d.data.persisted = d.data.before_messages.every((m: Row) =>
        messages.some((x) => x.id === m.id && x.persistent),
      );
      await persist(d);
      ensure(
        d.data.persisted && messages.length === 5,
        "Các message sau khởi động lại chưa khớp trước khi dừng.",
      );
      return "Vẫn đủ 5 message với cùng mã, đều được lưu bền vững. Hai bộ xử lý vẫn đang dừng.";
    }
    case 4: {
      await action(d, "worker-1", "start");
      await action(d, "worker-2", "start");
      const s = await finished(d, d.data.accepted);
      ensure(s.summaries.length === 5, "Chưa có đủ 5 bản tóm tắt.");
      return `5 yêu cầu đã hoàn tất; ${s.calls.length} lời gọi AI thật và 5 bản tóm tắt đã lưu.`;
    }
    case 5: {
      void submit(d, "after_job_commit_before_publish").catch(() => {});
      const s = await marker(d, "after_job_commit_before_publish");
      d.data.gap_job = s.events.find((e) => e.event === "CRASH_MARKER").job_id;
      d.data.marker_pending = true;
      d.data.marker_target = "api";
      await persist(d);
      return "API đã lưu yêu cầu mới nhưng đang giữ trước lúc gửi message. Chưa có lượt xử lý cho yêu cầu này.";
    }
    case 6: {
      try {
        const killed = await action(d, "api", "kill");
        d.data.api_killed = !killed.running && killed.exit_code === 137;
        d.data.marker_pending = false;
        await persist(d);
        ensure(d.data.api_killed, "Chưa xác nhận được API đã dừng đột ngột.");
      } finally {
        await action(d, "api", "start");
      }
      await ready();
      return "API đã dừng thật rồi được khởi động lại. Yêu cầu ở điểm dừng không được tự gửi vào hàng đợi.";
    }
    default: {
      await restore(d);
      return "Hạ tầng đã phục hồi. Hai yêu cầu chưa gửi được vẫn còn để đối chiếu; 5 yêu cầu ban đầu đã hoàn tất.";
    }
  }
}
async function execute(id: string, recover = false) {
  const d = await row(id);
  try {
    if (recover) {
      await restore(d);
      await pool.query(
        "UPDATE demo_sessions SET status='STOPPED',message=$2,updated_at=now() WHERE id=$1",
        [
          id,
          "Hạ tầng đã phục hồi. Demo đã dừng; công việc đã gửi có thể tiếp tục xử lý. Lịch sử được giữ nguyên.",
        ],
      );
      await pool.query(
        "UPDATE lab_executions SET status='INTERRUPTED',finished_at=now() WHERE id=$1",
        [id],
      );
      return;
    }
    const text = await perform(d);
    d.observations.push({ step: d.step, at: new Date().toISOString(), text });
    d.data.snapshots ||= [];
    d.data.snapshots.push({
      step: d.step,
      at: new Date().toISOString(),
      state: await state(d.run_id),
    });
    await persist(d);
    const next = d.step + 1;
    await pool.query(
      "UPDATE demo_sessions SET step=$2,observations=$3,status='WAITING_OPERATOR',message=$4,updated_at=now() WHERE id=$1",
      [id, next, JSON.stringify(d.observations), text],
    );
    if (next === demoSteps[d.case_id].length)
      await saveReport({ ...d, step: next });
  } catch (e) {
    await pool.query(
      "UPDATE demo_sessions SET status='FAIL',message=$2,updated_at=now() WHERE id=$1",
      [
        id,
        e instanceof LabError
          ? e.message
          : "Bước demo bị gián đoạn. Hãy khôi phục hạ tầng; không tự chạy lại thao tác.",
      ],
    );
  }
}
await migrate();
await pool.query(
  "UPDATE demo_sessions SET status='INTERRUPTED',message='Bộ điều khiển vừa khởi động lại. Không chạy lại thao tác; hãy khôi phục hạ tầng.',updated_at=now() WHERE status='RUNNING'",
);
const app = Fastify({ logger: false, bodyLimit: 8192 });
app.setErrorHandler((e, _req, reply) =>
  reply.code(e instanceof LabError ? e.status : 500).send({
    code: e instanceof LabError ? e.code : "DEMO_INTERNAL",
    message:
      e instanceof LabError ? e.message : "Chưa thực hiện được thao tác demo.",
  }),
);
app.addHook("preHandler", async (req) => {
  if (req.url === "/health") return;
  const got = Buffer.from(String(req.headers["x-operator-token"] || "")),
    expected = Buffer.from(config.testToken);
  if (
    !config.testEnabled ||
    !expected.length ||
    got.length !== expected.length ||
    !timingSafeEqual(got, expected)
  )
    throw new LabError(
      "DEMO_INTERNAL_ONLY",
      "Chỉ nhận thao tác demo từ API cục bộ.",
      false,
      403,
    );
});
app.get("/health", async () => {
  await pool.query("SELECT 1");
  await engine("GET", "/version");
  return { status: "ok" };
});
app.post("/sessions", async (req, reply) => {
  const b = req.body as Row;
  ensure(b && Object.hasOwn(demoSteps, b.case_id), "Chọn ca demo hợp lệ.");
  const video = youtubeUrl(b.youtube_url || config.labVideoUrl);
  const cap = Number(b.max_real_calls);
  if (!Number.isInteger(cap) || cap < minimumRealCalls[b.case_id] || cap > 100)
    throw new LabError(
      "INVALID_CALL_BUDGET",
      "Giới hạn gọi AI chưa đủ cho ca demo hoặc vượt 100.",
      false,
      400,
    );
  await engine("GET", "/version");
  await ready();
  const broker = await openBroker();
  try {
    ensure(
      (await broker.channel.checkQueue("summaries")).messageCount === 0,
      "Hãy đợi hoặc lưu các message cũ trước khi bắt đầu demo.",
    );
  } finally {
    await broker.connection.close();
  }
  const run_id = `${b.case_id}-${randomUUID()}`;
  const exec = await start(
    "DEMO",
    [b.case_id],
    {
      youtube_url: video.canonical,
      max_real_calls: cap,
    },
    async (c, execution) => {
      await c.query(
        "INSERT INTO lab_runs(run_id,execution_id,policy,max_real_calls) VALUES($1,$2,$3,$4)",
        [run_id, execution.id, { statuses: [200] }, cap],
      );
      await c.query(
        "INSERT INTO videos(id,source,external_video_id,title,has_audio,duration_sec,canonical_url) VALUES($1,'fixture',$1,'Video demo YouTube',true,60,$2)",
        [`demo:${run_id}`, video.canonical],
      );
      await c.query(
        "INSERT INTO demo_sessions(id,run_id,case_id,status) VALUES($1,$2,$3,'WAITING_OPERATOR')",
        [execution.id, run_id, b.case_id],
      );
    },
  );
  return reply.code(201).send(demoView(await row(exec.id)));
});
app.post<{
  Params: { id: string };
  Body: { step?: number; recover?: boolean };
}>("/sessions/:id/action", async (req, reply) => {
  const id = req.params.id;
  await transaction(async (c) => {
    await c.query("SELECT pg_advisory_xact_lock(80003)");
    const d = (
      await c.query("SELECT * FROM demo_sessions WHERE id=$1 FOR UPDATE", [id])
    ).rows[0];
    if (!d)
      throw new LabError("DEMO_NOT_FOUND", "Không tìm thấy demo.", false, 404);
    const other = (
      await c.query(
        "SELECT 1 FROM lab_executions WHERE status='RUNNING' AND id<>$1",
        [id],
      )
    ).rowCount;
    ensure(!other, "Một lượt khác đang dùng hạ tầng. Hãy chờ hoàn tất.");
    if (d.status === "RUNNING")
      throw new LabError(
        "DEMO_ACTION_BUSY",
        "Bước hiện tại đang thực hiện; không gửi lại thao tác.",
        false,
        409,
      );
    if (
      !req.body?.recover &&
      (d.status !== "WAITING_OPERATOR" || req.body?.step !== d.step)
    )
      throw new LabError(
        "DEMO_STEP_CONFLICT",
        "Bước này đã thực hiện hoặc chưa đến lượt. Hãy cập nhật dữ liệu.",
        false,
        409,
      );
    if (req.body?.recover && ["PASS", "STOPPED"].includes(d.status))
      throw new LabError(
        "DEMO_ALREADY_RESTORED",
        "Demo đã được khôi phục.",
        false,
        409,
      );
    await c.query(
      "UPDATE lab_executions SET status='RUNNING',finished_at=NULL WHERE id=$1",
      [id],
    );
    await c.query(
      "UPDATE demo_sessions SET status='RUNNING',message=$2,updated_at=now() WHERE id=$1",
      [
        id,
        req.body?.recover
          ? "Đang khôi phục hạ tầng…"
          : "Đang thực hiện thao tác; bạn có thể quan sát message ở giữa trang.",
      ],
    );
  });
  void execute(id, req.body?.recover === true);
  return reply.code(202).send(demoView(await row(id)));
});
await app.listen({ port: 3001, host: "0.0.0.0" });
