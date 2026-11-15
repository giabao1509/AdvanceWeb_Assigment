import { spawn } from "node:child_process";
import type { PoolClient } from "pg";
import { randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { pool, transaction } from "../../../packages/database/src/db.js";
import { config } from "../../../packages/shared/src/config.js";
import { LabError } from "../../../packages/shared/src/errors.js";
import {
  labCases,
  defaultCases,
  minimumRealCalls,
} from "../../../packages/shared/src/cases.js";
import { openBroker } from "../../../packages/messaging/src/broker.js";
import { readResult, liveQueues } from "./evidence.js";
import { youtubeUrl } from "../../../packages/shared/src/validation.js";
import { serverLlm } from "../../../packages/shared/src/providers.js";
import { demoView } from "../../../packages/shared/src/demos.js";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const output = resolve(process.env.TEST_RUNS_DIR || "test-results");
export function actionAccess(req: FastifyRequest) {
  // Fixed local lab actions, never arbitrary commands. The internal test token stays on the server.
  const host = String(req.headers.host || "");
  const origin = req.headers.origin;
  if (
    config.testEnabled &&
    config.testToken &&
    host === "api:3000" &&
    req.headers["x-lab-action"] === "1" &&
    req.headers["x-lab-gateway"] === config.testToken
  )
    return;
  if (
    !config.testEnabled ||
    !config.testToken ||
    !/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host) ||
    req.headers["x-lab-action"] !== "1" ||
    (origin && origin !== `http://${host}`) ||
    req.headers["sec-fetch-site"] === "cross-site"
  )
    throw new LabError(
      "LAB_LOCAL_ONLY",
      "Thao tác kiểm thử chỉ mở trong môi trường lab cục bộ.",
      false,
      403,
    );
}
export async function start(
  kind: "TEST" | "CLEANUP" | "DEMO",
  ids: string[],
  settings?: { youtube_url: string; max_real_calls: number },
  setup?: (client: PoolClient, row: any) => Promise<void>,
  allowLiveJobs = false,
) {
  return transaction(async (c) => {
    await c.query("SELECT pg_advisory_xact_lock(80003)");
    if (
      (await c.query("SELECT 1 FROM lab_executions WHERE status='RUNNING'"))
        .rowCount
    )
      throw new LabError(
        "LAB_BUSY",
        "Một lượt kiểm thử hoặc dọn dữ liệu đang chạy. Hãy chờ hoàn tất.",
        false,
        409,
      );
    const busy = await c.query(
      "SELECT 1 FROM jobs WHERE archived_at IS NULL AND ((lease_until>now()) OR (status='QUEUED' AND (published_at IS NOT NULL OR (provider_mode='real' AND NOT (test_run_id IS NOT NULL AND coalesce(test_config->>'lab_run','false')='true'))))) LIMIT 1",
    );
    if (busy.rowCount && !allowLiveJobs)
      throw new LabError(
        "JOBS_BUSY",
        "Vẫn có công việc đang xử lý. Hãy chờ xong trước khi kiểm thử hoặc dọn dữ liệu.",
        false,
        409,
      );
    const id = randomUUID();
    const row = (
      await c.query(
        "INSERT INTO lab_executions(id,kind,status,case_ids,youtube_url,max_real_calls) VALUES($1,$2,'RUNNING',$3,$4,$5) RETURNING *",
        [
          id,
          kind,
          JSON.stringify(ids),
          settings?.youtube_url || null,
          settings?.max_real_calls || 40,
        ],
      )
    ).rows[0];
    if (setup) await setup(c, row);
    return row;
  });
}
async function finish(id: string, status: string, message: string) {
  await pool.query(
    "UPDATE lab_executions SET status=$2,message=$3,current_case=NULL,finished_at=now() WHERE id=$1",
    [id, status, message],
  );
}
async function execute(id: string, ids: string[], videoUrl: string) {
  const results: any[] = [];
  try {
    for (const caseId of ids) {
      await pool.query(
        "UPDATE lab_executions SET current_case=$2 WHERE id=$1",
        [id, caseId],
      );
      const runId = await new Promise<string>((resolveRun, reject) => {
        const child = spawn(
          process.execPath,
          [
            resolve(root, "node_modules/tsx/dist/cli.mjs"),
            resolve(root, "tests/runner.ts"),
            caseId,
          ],
          {
            cwd: root,
            env: {
              ...process.env,
              API_URL: `http://127.0.0.1:${config.port}`,
              TEST_EXECUTION_ID: id,
              LAB_ALLOW_PAID: "true",
              LAB_VIDEO_URL: videoUrl,
              OPENAI_API_KEY: "",
              CREDENTIAL_ENCRYPTION_KEY: "",
            },
            stdio: ["ignore", "pipe", "ignore"],
            windowsHide: true,
          },
        );
        let text = "",
          expired = false;
        const timer = setTimeout(() => {
          expired = true;
          child.kill("SIGKILL");
        }, 1800000);
        child.stdout.on("data", (chunk) => {
          text = (text + chunk.toString()).slice(-65536);
        });
        child.on("error", () => {
          clearTimeout(timer);
          reject(new Error("Không khởi động được bộ kiểm thử."));
        });
        child.on("exit", (code) => {
          clearTimeout(timer);
          if (expired)
            return reject(
              new Error(
                "Kiểm thử vượt quá 30 phút. Job đã gửi có thể còn xử lý; kiểm tra trước khi chạy lại.",
              ),
            );
          const lines = text.split("\n").flatMap((line) => {
            try {
              return [JSON.parse(line)];
            } catch {
              return [];
            }
          });
          const row = lines.find((x) => x.case_id === caseId && x.run_id);
          if (!row || (code !== 0 && row.status !== "FAIL"))
            return reject(
              new Error("Bộ kiểm thử dừng trước khi ghi đủ bằng chứng."),
            );
          resolveRun(row.run_id);
        });
      });
      const result = await readResult(runId);
      if (result.case_id !== caseId || result.execution_id !== id)
        throw new Error("Bằng chứng không thuộc lượt đang chạy.");
      // PASS requires real assertions, not a job status or a successful HTTP request.
      if (
        result.status === "PASS" &&
        (!result.assertions?.length ||
          !result.assertions.every((a: any) => a.passed === true))
      )
        throw new Error("Bằng chứng chưa đủ để kết luận đạt.");
      results.push(result);
      await pool.query("UPDATE lab_executions SET results=$2 WHERE id=$1", [
        id,
        JSON.stringify(results),
      ]);
      if (result.status !== "PASS")
        throw new Error(
          `Case ${caseId} chưa đạt. Đã dừng lượt để tránh gọi API thật thêm; xem bằng chứng và job đã gửi.`,
        );
    }
    const passed = results.every((r) => r.status === "PASS");
    await finish(
      id,
      passed ? "PASS" : "FAIL",
      passed
        ? `Đã đạt ${results.length}/${ids.length} bài kiểm thử.`
        : "Có bài kiểm thử chưa đạt. Mở chi tiết để xem điều kiện bị lỗi.",
    );
  } catch (e) {
    await finish(
      id,
      "FAIL",
      e instanceof Error ? e.message : "Bộ kiểm thử không thể hoàn tất.",
    );
  }
}

async function cleanup(id: string, cutoff: Date, runId?: string) {
  const lock = await pool.connect();
  let broker: Awaited<ReturnType<typeof openBroker>> | undefined;
  let locked = false;
  try {
    locked = (await lock.query("SELECT pg_try_advisory_lock(80002) AS locked"))
      .rows[0].locked;
    if (!locked)
      throw new LabError(
        "QUEUE_BUSY",
        "Queue đang được replay hoặc chụp snapshot. Thử lại sau.",
        false,
        409,
      );
    const before = await liveQueues();
    if (
      before.some(
        (q: any) =>
          q.unacked === null ||
          q.unacked > 0 ||
          (q.name !== "summaries.dlq" && q.ready > 0),
      )
    )
      throw new LabError(
        "QUEUE_BUSY",
        "Broker còn message đang xử lý hoặc chờ retry. Chưa thể dọn dữ liệu.",
        false,
        409,
      );
    broker = await openBroker();
    const size = (await broker.channel.checkQueue("summaries.dlq"))
      .messageCount;
    if (size > 1000)
      throw new LabError(
        "CLEANUP_LIMIT",
        "Có hơn 1000 message; cần dọn bằng công cụ vận hành.",
        false,
        409,
      );
    const deliveries = [];
    for (let i = 0; i < size; i++) {
      const m = await broker.channel.get("summaries.dlq", { noAck: false });
      if (!m) break;
      const job = (
        await pool.query(
          "SELECT id,message_id,status,provider_mode,created_at,test_run_id FROM jobs WHERE message_id=$1 AND created_at<=$2 AND status IN ('DONE','DEAD_LETTERED')",
          [m.properties.messageId || "", cutoff],
        )
      ).rows[0];
      if (!job && runId) continue; // Scoped cleanup preserves unrelated malformed deliveries.
      if (!job) {
        const audit = (
          await pool.query(
            "SELECT id,message_id,job_id,created_at FROM broker_events WHERE message_id=$1 AND decision='DLQ' ORDER BY id DESC LIMIT 1",
            [m.properties.messageId || ""],
          )
        ).rows[0];
        if (audit) {
          deliveries.push({
            delivery: m,
            job: {
              id: null,
              message_id: audit.message_id,
              status: "INVALID_MESSAGE",
              created_at: audit.created_at,
            },
            audit_id: audit.id,
          });
          continue;
        }
      }
      if (!job)
        throw new LabError(
          "UNTRACKED_MESSAGE",
          "DLQ có message chưa xác định hoặc còn xử lý; giữ nguyên để kiểm tra.",
          false,
          409,
        );
      if (runId && job.test_run_id !== runId) continue;
      deliveries.push({ delivery: m, job });
    }
    const report = {
      id,
      captured_at: new Date().toISOString(),
      run_id: runId || null,
      queues_before: before,
      messages: deliveries.map((x) => ({
        message_id: x.job.message_id,
        job_id: x.job.id,
        status: x.job.status,
        created_at: x.job.created_at,
      })),
    };
    await mkdir(resolve(output, "archives"), { recursive: true });
    // Save evidence before acknowledging; any failure above closes the channel and requeues all deliveries.
    await writeFile(
      resolve(output, "archives", `${id}.json`),
      JSON.stringify(report, null, 2),
      { flag: "wx" },
    );
    for (const item of deliveries) broker.channel.ack(item.delivery);
    await broker.channel.close();
    await pool.query(
      "UPDATE broker_events SET archived_at=now() WHERE id=ANY($1::bigint[])",
      [deliveries.map((x) => x.audit_id).filter(Boolean)],
    );
    const archived = await transaction(async (c) => {
      const rows = await c.query(
        "UPDATE jobs SET archived_at=now() WHERE archived_at IS NULL AND created_at<=$1 AND ($2::text IS NULL OR test_run_id=$2) AND (status IN ('DONE','DEAD_LETTERED') OR ((provider_mode='mock' OR (test_run_id IS NOT NULL AND test_config->>'lab_run'='true')) AND status='QUEUED' AND published_at IS NULL AND (lease_until IS NULL OR lease_until<now()))) RETURNING id",
        [cutoff, runId || null],
      );
      if (!runId)
        await c.query(
          "INSERT INTO lab_display_state(id,cleared_at) VALUES(1,now()) ON CONFLICT(id) DO UPDATE SET cleared_at=excluded.cleared_at",
        );
      return rows.rowCount;
    });
    await finish(
      id,
      "PASS",
      `Đã dọn ${deliveries.length} message khỏi DLQ và chuyển ${archived} công việc cũ vào lịch sử. Bản tóm tắt và bằng chứng vẫn được giữ.`,
    );
    return {
      removed_messages: deliveries.length,
      archived_jobs: archived,
      archive_id: id,
    };
  } finally {
    if (broker) await broker.connection.close().catch(() => {});
    if (locked) await lock.query("SELECT pg_advisory_unlock(80002)");
    lock.release();
  }
}

export async function labRoutes(app: FastifyInstance) {
  // A process restart cannot resume a child test safely. Refresh never triggers mutations.
  await pool.query(
    "UPDATE lab_executions SET status='INTERRUPTED',finished_at=now(),message='API đã khởi động lại. Lượt kiểm thử bị gián đoạn; không tự chạy lại.' WHERE status='RUNNING' AND kind<>'DEMO'",
  );
  app.addHook("preValidation", async (req) => {
    if (
      req.method === "POST" &&
      (req.url.includes("youtube/summaries") ||
        (req.url === "/summaries" &&
          req.headers["x-lab-token"] !== config.testToken)) &&
      (await pool.query("SELECT 1 FROM lab_executions WHERE status='RUNNING'"))
        .rowCount
    )
      throw new LabError(
        "LAB_BUSY",
        "Đang kiểm thử hoặc dọn dữ liệu. Hãy chờ hoàn tất rồi gửi video.",
        false,
        409,
      );
  });
  app.get("/api/lab/state", async (_req, reply) => {
    reply.header("Cache-Control", "no-store");
    const execution =
      (
        await pool.query(
          "SELECT * FROM lab_executions WHERE kind='TEST' AND created_at>coalesce((SELECT cleared_at FROM lab_display_state WHERE id=1),'-infinity'::timestamptz) ORDER BY created_at DESC LIMIT 1",
        )
      ).rows[0] || null;
    const active =
      (
        await pool.query(
          "SELECT id,kind FROM lab_executions WHERE status='RUNNING'",
        )
      ).rows[0] || null;
    return {
      enabled:
        config.testEnabled &&
        !!config.testToken &&
        !!process.env.OPENAI_API_KEY,
      provider: { ...serverLlm(), configured: !!process.env.OPENAI_API_KEY },
      default_video_url: config.labVideoUrl,
      default_call_budget: 40,
      catalog: labCases.map((c) => ({
        ...c,
        minimum_real_calls: minimumRealCalls[c.id],
      })),
      default_minimum_calls: defaultCases.reduce(
        (n, id) => n + minimumRealCalls[id],
        0,
      ),
      controls_enabled: config.testEnabled && !!config.testToken,
      default_cases: defaultCases,
      demo: demoView(
        (
          await pool.query(
            "SELECT d.*,e.youtube_url,e.max_real_calls,e.created_at FROM demo_sessions d JOIN lab_executions e ON e.id=d.id WHERE e.status='RUNNING' OR e.created_at>coalesce((SELECT cleared_at FROM lab_display_state WHERE id=1),'-infinity'::timestamptz) ORDER BY (e.status='RUNNING') DESC,e.created_at DESC LIMIT 1",
          )
        ).rows[0] || null,
      ),
      execution,
      active,
    };
  });
  app.get("/api/lab/executions/:id", async (req, reply) => {
    reply.header("Cache-Control", "no-store");
    const row = (
      await pool.query("SELECT * FROM lab_executions WHERE id=$1", [
        (req.params as any).id,
      ])
    ).rows[0];
    if (!row)
      throw new LabError(
        "EXECUTION_NOT_FOUND",
        "Không tìm thấy lượt kiểm thử.",
        false,
        404,
      );
    return row;
  });
  app.post("/api/lab/executions", async (req, reply) => {
    actionAccess(req);
    const chosen = (req.body as any).case_id;
    const ids =
      chosen === "ALL"
        ? [...defaultCases]
        : labCases
            .filter((c) => c.kind === "auto" && c.id === chosen)
            .map((c) => c.id);
    if (!ids.length)
      throw new LabError(
        "INVALID_CASE",
        "Chọn bài kiểm thử tự động trong danh sách.",
        false,
        400,
      );
    if (!process.env.OPENAI_API_KEY)
      throw new LabError(
        "OPENAI_KEY_MISSING",
        "Cấu hình API key thật trong .env trước khi chạy kiểm thử.",
        false,
        503,
      );
    const body = req.body as any;
    const video = youtubeUrl(body.youtube_url || config.labVideoUrl);
    const maxCalls = Number(body.max_real_calls ?? 40);
    if (!Number.isInteger(maxCalls) || maxCalls < 1 || maxCalls > 100)
      throw new LabError(
        "INVALID_CALL_BUDGET",
        "Giới hạn từ 1 đến 100 lời gọi API thật.",
        false,
        400,
      );
    const minimum = ids.reduce((n, id) => n + minimumRealCalls[id], 0);
    if (maxCalls < minimum)
      throw new LabError(
        "INSUFFICIENT_CALL_BUDGET",
        `Danh sách này cần tối thiểu ${minimum} lời gọi thành công. Tăng giới hạn hoặc chạy riêng từng bài.`,
        false,
        400,
      );
    const row = await start("TEST", ids, {
      youtube_url: video.canonical,
      max_real_calls: maxCalls,
    });
    void execute(row.id, ids, video.canonical).catch(() => {});
    return reply.code(202).send(row);
  });
  app.post("/api/lab/cleanup", async (req) => {
    actionAccess(req);
    const runId = (req.body as { run_id?: string } | undefined)?.run_id;
    if (
      runId !== undefined &&
      (typeof runId !== "string" || !/^[A-Za-z0-9_-]{1,100}$/.test(runId))
    )
      throw new LabError(
        "INVALID_RUN_ID",
        "Lần chạy không hợp lệ.",
        false,
        400,
      );
    const row = await start("CLEANUP", []);
    try {
      return await cleanup(row.id, row.created_at, runId);
    } catch (e) {
      await finish(
        row.id,
        "FAIL",
        e instanceof LabError
          ? e.message
          : "Chưa dọn xong; bằng chứng và message chưa xác nhận được giữ lại.",
      );
      throw e;
    }
  });
}
