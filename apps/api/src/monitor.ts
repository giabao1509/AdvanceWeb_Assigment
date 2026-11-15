import type { FastifyInstance } from "fastify";
import { pool } from "../../../packages/database/src/db.js";
import {
  labCases,
  minimumRealCalls,
} from "../../../packages/shared/src/cases.js";
import { scenarios } from "../../../packages/shared/src/scenarios.js";
import { LabError } from "../../../packages/shared/src/errors.js";
import { config } from "../../../packages/shared/src/config.js";
import { replay } from "../../../packages/messaging/src/replay.js";
import { runs as readRuns, readResult } from "./evidence.js";
import { messageActivity } from "./messages.js";
import { actionAccess } from "./lab.js";
import {
  activityStatus,
  caseIdFor,
  comparison,
  humanError,
  statusLabels,
  timeline,
  verdict,
  workerLabel,
} from "./presentation.js";
type Row = Record<string, any>;
let cached: Promise<Row[]> | undefined,
  expires = 0;
async function reports() {
  if (!cached || Date.now() > expires) {
    expires = Date.now() + 3000;
    cached = readRuns();
  }
  return cached;
}
const catalog = labCases.map((c) => ({
  ...c,
  title: c.title
    .replaceAll("Worker", "Bộ xử lý")
    .replaceAll("Broker", "Bộ phân phối"),
  goal: scenarios[c.id].goal,
  expected: scenarios[c.id].steps.map((s) => s.text),
  minimum_real_calls: minimumRealCalls[c.id],
}));
function summary(row: Row) {
  const status = activityStatus(row);
  return {
    id: row.job_id || row.id,
    message_id: row.message_id,
    video_title:
      row.video_title && row.video_title !== row.video_id
        ? row.video_title
        : "Tóm tắt video YouTube",
    video_url: row.video_url,
    case_id: caseIdFor(row.test_run_id),
    run_id: row.test_run_id,
    mode: row.execution_mode,
    status,
    status_label: statusLabels[status],
    attempts: Number(row.attempt_count || 0),
    updated_at: row.activity_at || row.updated_at,
    created_at: row.created_at,
    archived: !!row.archived_at,
    legacy: row.provider_mode !== "real",
    error: row.error_code ? humanError(row.error_code) : null,
  };
}
async function dataFor(where: string, value: string) {
  const jobs = (
    await pool.query(
      `SELECT j.*,v.title AS video_title,v.canonical_url AS video_url,s.id AS summary_id,s.content AS summary_content,s.created_at AS summary_at FROM jobs j JOIN videos v ON v.id=j.video_id LEFT JOIN summaries s ON s.job_id=j.id WHERE ${where}=$1 ORDER BY j.created_at`,
      [value],
    )
  ).rows;
  const ids = jobs.map((j) => j.id);
  const [attempts, events, calls, replays] = await Promise.all([
    pool.query(
      "SELECT * FROM processing_attempts WHERE job_id=ANY($1::text[]) ORDER BY id",
      [ids],
    ),
    pool.query(
      "SELECT id,job_id,worker_id,event,detail,created_at FROM process_events WHERE job_id=ANY($1::text[]) ORDER BY id",
      [ids],
    ),
    pool.query(
      "SELECT id,job_id,attempt_id,provider,model,outcome,http_status,input_tokens,output_tokens,request_started_at,request_finished_at FROM llm_invocations WHERE job_id=ANY($1::text[]) ORDER BY id",
      [ids],
    ),
    pool.query(
      "SELECT * FROM replay_events WHERE job_id=ANY($1::text[]) ORDER BY id",
      [ids],
    ),
  ]);
  return {
    jobs,
    attempts: attempts.rows,
    events: events.rows,
    calls: calls.rows,
    replays: replays.rows,
  };
}
type Data = Awaited<ReturnType<typeof dataFor>>;
function observed(data: Data, result: Row | null) {
  const { jobs, attempts, events, calls } = data;
  const done = jobs.filter((j) => j.status === "DONE").length;
  const delays = attempts.flatMap((a, i) => {
    const prev = attempts
      .slice(0, i)
      .filter((p) => p.job_id === a.job_id)
      .at(-1);
    return prev?.result === "TRANSIENT_ERROR" &&
      prev.replay_generation === a.replay_generation &&
      prev.finished_at
      ? [Date.parse(a.started_at) - Date.parse(prev.finished_at)]
      : [];
  });
  const facts = [
    `${jobs.length} yêu cầu đã ghi nhận; ${done} yêu cầu hoàn thành.`,
    `${attempts.length} lượt xử lý; ${jobs.filter((j) => j.summary_id).length} bản tóm tắt đã lưu.`,
  ];
  if (result?.provider_mode === "mock")
    facts.push("Báo cáo cũ chưa sử dụng API thật.");
  else
    facts.push(
      `${calls.length} lời gọi AI thật; ${calls.filter((c) => c.outcome === "SUCCEEDED").length} lần trả về nội dung thành công.`,
    );
  const processors = [
    ...new Set(attempts.map((a) => workerLabel(a.worker_id))),
  ];
  if (processors.length) facts.push(`Đã tham gia: ${processors.join(", ")}.`);
  if (delays.length)
    facts.push(
      `Thời gian chờ giữa các lượt thử: ${delays.map((d) => `${(d / 1000).toLocaleString("vi-VN", { maximumFractionDigits: 1 })} giây`).join(" → ")}.`,
    );
  const faults = events.filter((e) => e.event === "LAB_FAULT_INJECTED");
  if (faults.length)
    facts.push(
      `${faults.length} lỗi được chèn để kiểm thử, ghi riêng với lời gọi AI thật.`,
    );
  if (!jobs.length)
    facts.splice(
      0,
      facts.length,
      "Chưa có dữ liệu công việc trong database hiện tại cho lần chạy này.",
    );
  return facts;
}
function story(data: Data, result: Row | null) {
  const items: Row[] = data.jobs.flatMap((j) =>
    timeline(
      [j],
      data.attempts.filter((a) => a.job_id === j.id),
      data.events.filter((e) => e.job_id === j.id),
      data.calls.filter((c) => c.job_id === j.id),
      data.replays.filter((r) => r.job_id === j.id),
    ).map((e) => ({ ...e, job_id: j.id })),
  );
  for (const [i, e] of (result?.evidence?.process_events || []).entries()) {
    const op = e.operation?.[0];
    if (!["kill", "stop", "start", "restart"].includes(op) || e.exit_code !== 0)
      continue;
    const target = e.operation.at(-1);
    const name =
      target === "rabbitmq"
        ? "Bộ phân phối"
        : target === "api"
          ? "Cổng tiếp nhận yêu cầu"
          : workerLabel(target);
    items.push({
      id: `operator-${i}`,
      at: e.finished_at,
      text: `${name} ${["kill", "stop"].includes(op) ? "đã được dừng thật" : "đã được khởi động"}`,
      description: "Thao tác của bài demo đã hoàn tất.",
      tone: "attention",
      job_id: null,
    });
  }
  items.sort((a, b) => new Date(a.at).getTime() - new Date(b.at).getTime());
  return { items: items.slice(-200), truncated: items.length > 200 };
}
async function runList(caseId?: string) {
  const [all, groups, live] = await Promise.all([
    reports(),
    pool.query(
      "SELECT test_run_id,min(created_at) AS created_at,max(updated_at) AS updated_at,count(*)::int AS jobs,count(*) FILTER(WHERE archived_at IS NOT NULL)::int AS archived_count FROM jobs WHERE test_run_id IS NOT NULL GROUP BY test_run_id",
    ),
    pool.query(
      "SELECT r.run_id,r.execution_id,r.created_at,e.status AS execution_status FROM lab_runs r LEFT JOIN lab_executions e ON e.id=r.execution_id",
    ),
  ]);
  const map = new Map<string, Row>();
  for (const r of live.rows)
    if (caseIdFor(r.run_id))
      map.set(r.run_id, {
        ...r,
        case_id: caseIdFor(r.run_id),
        provider_mode: "real",
      });
  for (const g of groups.rows)
    if (caseIdFor(g.test_run_id))
      map.set(g.test_run_id, {
        ...map.get(g.test_run_id),
        ...g,
        run_id: g.test_run_id,
        case_id: caseIdFor(g.test_run_id),
      });
  for (const r of all)
    if (scenarios[r.case_id])
      map.set(r.run_id, {
        ...map.get(r.run_id),
        result: r,
        run_id: r.run_id,
        case_id: r.case_id,
        created_at: r.created_at,
        finished_at: r.finished_at,
        provider_mode: r.provider_mode,
      });
  return [...map.values()]
    .filter((r) => !caseId || r.case_id === caseId)
    .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))
    .slice(0, 300)
    .map((r) => ({
      id: r.run_id,
      case_id: r.case_id,
      execution_id: r.execution_id || r.result?.execution_id || null,
      created_at: r.created_at,
      finished_at: r.finished_at,
      archived: !!r.jobs && r.jobs === r.archived_count,
      jobs: r.jobs || 0,
      legacy: r.provider_mode === "mock",
      conclusion: verdict(r.result || null, r.execution_status),
    }));
}
async function retryRule(job: Row, calls: Row[]) {
  const deny = (reason: string) => ({ allowed: false, reason });
  if (!config.testEnabled || !config.testToken)
    return deny("Chức năng xử lý lại đang tắt.");
  if (job.archived_at) return deny("Công việc đã lưu vào lịch sử.");
  if (job.provider_mode !== "real")
    return deny("Công việc cũ chỉ được giữ để tra cứu.");
  if (job.status !== "DEAD_LETTERED")
    return deny("Chỉ xử lý lại công việc đã dừng với lỗi.");
  if (!["V2", "V3"].includes(job.execution_mode))
    return deny("Phiên bản này không hỗ trợ xử lý lại.");
  if (job.last_error?.type !== "TransientError")
    return deny(
      "Lỗi này cần được khắc phục hoặc gửi yêu cầu mới; không thử lại tự động.",
    );
  if (job.last_error?.code?.startsWith("LAB_INJECTED_"))
    return deny(
      "Đây là lỗi được chèn của case; hãy chạy lại case để kiểm tra từ đầu.",
    );
  if (calls.length >= Number(process.env.MAX_LLM_CALLS_PER_JOB || 12))
    return deny("Yêu cầu đã hết giới hạn gọi AI.");
  if (job.test_config?.lab_run === true) {
    const lab = (
      await pool.query(
        "SELECT r.*,e.max_real_calls AS execution_budget FROM lab_runs r LEFT JOIN lab_executions e ON e.id=r.execution_id WHERE r.run_id=$1",
        [job.test_run_id],
      )
    ).rows[0];
    if (!lab) return deny("Lượt kiểm thử chưa được đăng ký.");
    const used = Number(
      (
        await pool.query(
          lab.execution_id
            ? "SELECT count(*) FROM llm_invocations i JOIN jobs j ON j.id=i.job_id JOIN lab_runs r ON r.run_id=j.test_run_id WHERE r.execution_id=$1"
            : "SELECT count(*) FROM llm_invocations i JOIN jobs j ON j.id=i.job_id WHERE j.test_run_id=$1",
          [lab.execution_id || lab.run_id],
        )
      ).rows[0].count,
    );
    if (used >= (lab.execution_budget ?? lab.max_real_calls))
      return deny(
        "Lượt kiểm thử đã hết giới hạn gọi AI. Hãy tạo lượt mới với giới hạn phù hợp.",
      );
  }
  if (job.llm_config?.credential_source === "user") {
    if (
      !(
        await pool.query(
          "SELECT 1 FROM job_credentials WHERE job_id=$1 AND expires_at>now()",
          [job.id],
        )
      ).rowCount
    )
      return deny("Key riêng đã hết hạn; cần gửi yêu cầu mới.");
  } else if (!process.env.OPENAI_API_KEY)
    return deny("Chưa cấu hình key AI cho server.");
  return {
    allowed: true,
    reason:
      "Gửi lại cùng message, giữ lịch sử. Lời gọi AI thật tiếp tục chịu giới hạn hiện có và có thể phát sinh phí.",
  };
}
export async function monitorRoutes(app: FastifyInstance) {
  app.addHook("onSend", async (req, reply, payload) => {
    if (req.url.startsWith("/api/monitor/"))
      reply.header("Cache-Control", "no-store");
    return payload;
  });
  app.get("/api/monitor/catalog", async () => catalog);
  app.get("/api/monitor/runs", async (req) => {
    const caseId = (req.query as Row).case_id;
    if (caseId && !scenarios[caseId])
      throw new LabError(
        "INVALID_CASE",
        "Ca kiểm thử không hợp lệ.",
        false,
        400,
      );
    return runList(caseId);
  });
  app.get("/api/monitor/messages", async (req) => {
    const q = req.query as Row;
    const [page, counts] = await Promise.all([
      messageActivity({ ...q, state: "all", include_sync: "1" }),
      messageActivity({
        ...q,
        state: "all",
        view: undefined,
        limit: 1,
        offset: 0,
        include_sync: "1",
      }),
    ]);
    return {
      items: page.messages.map(summary),
      total: page.total,
      offset: page.offset,
      limit: page.limit,
      counts: { all: counts.total, ...counts.status_counts },
      captured_at: page.captured_at,
    };
  });
  app.get("/api/monitor/runs/:id", async (req) => {
    const id = (req.params as Row).id;
    if (!/^[A-Za-z0-9_-]{1,100}$/.test(id) || !caseIdFor(id))
      throw new LabError(
        "INVALID_RUN_ID",
        "Lần chạy không hợp lệ.",
        false,
        400,
      );
    let result: Row | null = null;
    try {
      result = await readResult(id);
    } catch (e) {
      if (
        !(e instanceof SyntaxError) &&
        (e as { code?: string }).code !== "ENOENT" &&
        (!(e instanceof LabError) || e.code !== "RUN_NOT_FOUND")
      )
        throw e;
    }
    const data = await dataFor("j.test_run_id", id);
    if (
      !result &&
      !data.jobs.length &&
      !(await pool.query("SELECT 1 FROM demo_sessions WHERE run_id=$1", [id]))
        .rowCount
    )
      throw new LabError(
        "RUN_NOT_FOUND",
        "Chưa có dữ liệu của lần chạy này.",
        false,
        404,
      );
    const caseId = result?.case_id || caseIdFor(id)!;
    return {
      id,
      case_id: caseId,
      conclusion: verdict(result),
      comparison: comparison(caseId, result),
      observed: observed(data, result),
      story: story(data, result),
      archived: !!data.jobs.length && data.jobs.every((j) => j.archived_at),
      started_at: result?.created_at || data.jobs[0]?.created_at,
      finished_at: result?.finished_at || null,
      reports: result
        ? [
            {
              label: "Báo cáo kiểm tra",
              url: `/api/evidence/runs/${id}/artifacts/result.json`,
            },
            ...(caseId === "B0"
              ? []
              : [
                  {
                    label: "Dữ liệu đối chiếu",
                    url: `/api/evidence/runs/${id}/artifacts/snapshots.json`,
                  },
                ]),
          ]
        : [],
    };
  });
  app.get("/api/monitor/messages/:id", async (req) => {
    const data = await dataFor("j.id", (req.params as Row).id);
    const job = data.jobs[0];
    if (!job)
      throw new LabError(
        "JOB_NOT_FOUND",
        "Không tìm thấy công việc.",
        false,
        404,
      );
    const a = data.attempts;
    const row = {
      ...job,
      job_id: job.id,
      error_code: job.last_error?.code,
      attempt_count: a.length,
      is_processing:
        a.some((x) => !x.finished_at) &&
        Date.parse(job.lease_until) > Date.now(),
      activity_at: job.updated_at,
    };
    return {
      ...summary(row),
      story: story(data, null),
      facts: observed(data, null),
      calls: data.calls.length,
      summary: job.summary_content || null,
      retry: await retryRule(job, data.calls),
    };
  });
  app.post("/api/monitor/messages/:id/retry", async (req) => {
    actionAccess(req);
    if (
      (await pool.query("SELECT 1 FROM lab_executions WHERE status='RUNNING'"))
        .rowCount
    )
      throw new LabError(
        "LAB_BUSY",
        "Hãy đợi lượt kiểm thử hoặc thao tác lưu lịch sử hoàn tất.",
        false,
        409,
      );
    const data = await dataFor("j.id", (req.params as Row).id),
      job = data.jobs[0];
    if (!job)
      throw new LabError(
        "JOB_NOT_FOUND",
        "Không tìm thấy công việc.",
        false,
        404,
      );
    const rule = await retryRule(job, data.calls);
    if (!rule.allowed)
      throw new LabError("RETRY_NOT_ALLOWED", rule.reason, false, 409);
    const result = await replay(
      job.message_id,
      "Người dùng yêu cầu xử lý lại từ màn hình quản lý message",
    );
    return {
      id: result.job_id,
      message:
        "Đã gửi lại cùng message để xử lý. Lịch sử trước đó vẫn được giữ.",
    };
  });
}
