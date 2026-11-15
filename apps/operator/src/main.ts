import Fastify from "fastify";
import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { pool, transaction } from "../../../packages/database/src/db.js";
import { migrate } from "../../../packages/database/src/migrate.js";
import { event } from "../../../packages/database/src/jobs.js";
import { config } from "../../../packages/shared/src/config.js";
import { LabError } from "../../../packages/shared/src/errors.js";
import { youtubeUrl, mode } from "../../../packages/shared/src/validation.js";
import { workspaceCases } from "../../../packages/shared/src/workspace.js";
import {
  workspaceHistory,
  workspaceDetail,
  workspaceMessages,
} from "../../api/src/workspace.js";
import { actionAccess, start } from "../../api/src/lab.js";
import { liveQueues } from "../../api/src/evidence.js";
import { control, inspect, engine } from "./docker.js";
type Row = Record<string, any>;
await migrate();
await pool.query(
  "UPDATE service_actions SET status='INTERRUPTED',error='Bộ điều khiển vừa khởi động lại. Thao tác không được tự lặp.',finished_at=now() WHERE status='RUNNING'",
);
const app = Fastify({
  logger: false,
  bodyLimit: 16384,
  requestTimeout: 360000,
});
app.setErrorHandler((e, _req, reply) =>
  reply.code(e instanceof LabError ? e.status : 500).send({
    code: e instanceof LabError ? e.code : "CONTROL_ERROR",
    message:
      e instanceof LabError
        ? e.message
        : "Chưa thực hiện được thao tác. Hãy cập nhật trạng thái để kiểm tra.",
  }),
);
app.addHook("onSend", async (_req, reply, payload) => {
  reply.header("Cache-Control", "no-store");
  reply.header("X-Content-Type-Options", "nosniff");
  reply.header(
    "Content-Security-Policy",
    "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' https://i.ytimg.com; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'",
  );
  return payload;
});
app.addHook("preValidation", async (req) => {
  if (
    req.method === "POST" &&
    (!req.body || typeof req.body !== "object" || Array.isArray(req.body))
  )
    throw new LabError(
      "INVALID_BODY",
      "Dữ liệu gửi phải là JSON object.",
      false,
      400,
    );
});
const publicRoot = new URL("../../api/public/", import.meta.url);
for (const [path, file, type] of [
  ["/", "index.html", "text/html"],
  ["/index.html", "index.html", "text/html"],
  ["/css/app.css", "css/app.css", "text/css"],
  ["/js/app.js", "js/app.js", "text/javascript"],
] as const) {
  const bytes = await readFile(new URL(file, publicRoot));
  app.get(path, async (_req, reply) =>
    reply.type(type + "; charset=utf-8").send(bytes),
  );
}
app.get("/dashboard", async (_req, reply) => reply.redirect("/?tab=demo"));
app.get("/dashboard.html", async (_req, reply) => reply.redirect("/?tab=demo"));
app.get("/operator-health", async () => {
  await pool.query("SELECT 1");
  await engine("GET", "/version");
  return { status: "ok" };
});
async function lease() {
  const existing = (
    await pool.query(
      "SELECT l.execution_id FROM workspace_lease l JOIN lab_executions e ON e.id=l.execution_id WHERE e.status='RUNNING'",
    )
  ).rows[0];
  if (existing) return existing.execution_id;
  return (
    await start(
      "DEMO",
      [],
      undefined,
      async (c, e) => {
        await c.query(
          "INSERT INTO workspace_lease(id,execution_id) VALUES(1,$1) ON CONFLICT(id) DO UPDATE SET execution_id=excluded.execution_id",
          [e.id],
        );
      },
      true,
    )
  ).id;
}
app.get("/api/workspace/catalog", async () => workspaceCases);
app.get<{ Querystring: { filter?: string } }>(
  "/api/workspace/messages",
  async (req) => workspaceMessages(req.query.filter),
);
app.get<{ Querystring: { tab?: string } }>(
  "/api/workspace/history",
  async (req) =>
    workspaceHistory(
      ["normal", "demo"].includes(req.query.tab || "")
        ? req.query.tab
        : undefined,
    ),
);
app.get<{ Params: { id: string } }>("/api/workspace/runs/:id", async (req) =>
  workspaceDetail(req.params.id),
);
app.get<{ Params: { id: string } }>(
  "/api/workspace/requests/:id",
  async (req, reply) => {
    const row = (
      await pool.query(
        "SELECT id AS run_id FROM workspace_runs WHERE request_id=$1",
        [req.params.id],
      )
    ).rows[0];
    return row || reply.code(404).send({ code: "REQUEST_NOT_FOUND" });
  },
);
app.get("/api/workspace/state", async () => {
  const services = await Promise.all(
    ["api", "rabbitmq", "worker-1", "worker-2"].map(async (name) => {
      try {
        return await inspect(name);
      } catch {
        return { service: name, running: null };
      }
    }),
  );
  const queues = await liveQueues().catch(() => null);
  const active =
    (
      await pool.query(
        "SELECT l.execution_id FROM workspace_lease l JOIN lab_executions e ON e.id=l.execution_id WHERE e.status='RUNNING'",
      )
    ).rows[0] || null;
  const actions = (
    await pool.query(
      "SELECT id,service,operation,status,error,result,created_at,finished_at,run_id FROM service_actions ORDER BY created_at DESC LIMIT 12",
    )
  ).rows;
  return {
    services,
    queues,
    active,
    actions,
    captured_at: new Date().toISOString(),
    lab_enabled: config.testEnabled && !!config.testToken,
  };
});
app.post("/api/services/claim", async (req) => {
  actionAccess(req);
  return { execution_id: await lease() };
});
async function releaseJob(id: string) {
  const j = (
    await pool.query(
      "SELECT j.* FROM jobs j JOIN workspace_runs w ON w.id=j.test_run_id WHERE j.id=$1 AND w.tab='demo'",
      [id],
    )
  ).rows[0];
  if (!j?.test_config.crash_marker)
    throw new LabError("NOT_HELD", "Yêu cầu không có điểm giữ.", false, 409);
  await pool.query(
    "UPDATE jobs SET test_config=jsonb_set(test_config,'{pause_release}','true') WHERE id=$1",
    [id],
  );
  await event(id, "operator", "DEMO_RELEASED");
}
app.post<{ Params: { id: string } }>(
  "/api/services/jobs/:id/release",
  async (req) => {
    actionAccess(req);
    await releaseJob(req.params.id);
    return {
      message: "Đã bỏ điểm giữ. Công việc tiếp tục nếu dịch vụ đang hoạt động.",
    };
  },
);
async function operate(id: string, service: string, operation: string) {
  try {
    let result: unknown;
    if (service === "all") {
      const held = (
        await pool.query(
          "SELECT j.id FROM jobs j JOIN workspace_runs w ON w.id=j.test_run_id WHERE w.tab='demo' AND j.test_config ? 'crash_marker' AND NOT coalesce((j.test_config->>'pause_release')::boolean,false)",
        )
      ).rows;
      for (const j of held) await releaseJob(j.id);
      const states = [];
      for (const name of ["rabbitmq", "api", "worker-1", "worker-2"])
        states.push(await control(name, "start"));
      result = states;
      await transaction(async (c) => {
        await c.query(
          "UPDATE lab_executions SET status='PASS',finished_at=now() WHERE id IN (SELECT execution_id FROM workspace_lease) AND status='RUNNING'",
        );
        await c.query("DELETE FROM workspace_lease");
      });
    } else
      result = await control(service, operation as "start" | "stop" | "kill");
    await pool.query(
      "UPDATE service_actions SET status='SUCCEEDED',result=$2,finished_at=now() WHERE id=$1",
      [id, JSON.stringify(result)],
    );
  } catch (e) {
    await pool.query(
      "UPDATE service_actions SET status='FAILED',error=$2,finished_at=now() WHERE id=$1",
      [
        id,
        e instanceof LabError
          ? e.message
          : "Thao tác chưa hoàn tất; cập nhật trạng thái trước khi thử lại.",
      ],
    );
  }
}
app.post<{
  Params: { service: string; operation: string };
  Body: { request_id: string; run_id?: string };
}>("/api/services/:service/:operation", async (req, reply) => {
  actionAccess(req);
  const { service, operation } = req.params;
  if (
    !(service === "all" && operation === "restore") &&
    (!["api", "rabbitmq", "worker-1", "worker-2"].includes(service) ||
      !["start", "stop", "kill"].includes(operation))
  )
    throw new LabError(
      "INVALID_CONTROL",
      "Chỉ điều khiển API, RabbitMQ và hai worker của ứng dụng.",
      false,
      400,
    );
  const id = req.body.request_id;
  if (!/^[a-f0-9-]{36}$/.test(id || ""))
    throw new LabError(
      "INVALID_REQUEST_ID",
      "Mã thao tác không hợp lệ.",
      false,
      400,
    );
  const prior = (
    await pool.query("SELECT id,status FROM service_actions WHERE id=$1", [id])
  ).rows[0];
  if (prior) return reply.code(200).send(prior);
  await lease();
  await transaction(async (c) => {
    await c.query("SELECT pg_advisory_xact_lock(80003)");
    if (
      (await c.query("SELECT 1 FROM service_actions WHERE status='RUNNING'"))
        .rowCount
    )
      throw new LabError(
        "CONTROL_BUSY",
        "Đang thực hiện một thao tác dịch vụ. Hãy chờ cập nhật.",
        false,
        409,
      );
    await c.query(
      "INSERT INTO service_actions(id,service,operation,run_id) VALUES($1,$2,$3,$4)",
      [id, service, operation, req.body.run_id || null],
    );
  });
  void operate(id, service, operation).catch(() => {});
  return reply.code(202).send({ id, status: "RUNNING" });
});
app.all("/*", async (req, reply) => {
  if (req.method === "POST" && req.headers["x-lab-action"] === "1")
    actionAccess(req);
  try {
    const headers: Record<string, string> = { host: String(req.headers.host) };
    for (const key of [
      "content-type",
      "origin",
      "sec-fetch-site",
      "x-lab-action",
      "x-lab-token",
    ])
      if (req.headers[key]) headers[key] = String(req.headers[key]);
    if (req.method === "POST" && req.headers["x-lab-action"] === "1")
      headers["x-lab-gateway"] = config.testToken;
    const response = await fetch("http://api:3000" + req.url, {
      method: req.method,
      headers,
      body: ["GET", "HEAD"].includes(req.method)
        ? undefined
        : JSON.stringify(req.body),
      signal: AbortSignal.timeout(350000),
    });
    return reply
      .code(response.status)
      .type(response.headers.get("content-type") || "application/json")
      .send(await response.text());
  } catch {
    if (req.method === "POST" && req.url === "/api/workspace/runs") {
      const b = req.body as Row;
      const existing = (
        await pool.query("SELECT id FROM workspace_runs WHERE request_id=$1", [
          b.request_id,
        ])
      ).rows[0];
      if (existing) {
        await pool.query(
          "UPDATE workspace_runs SET submission_state='INTERRUPTED',error=$2 WHERE id=$1",
          [
            existing.id,
            {
              code: "API_CONNECTION_LOST",
              message:
                "Mất kết nối API sau khi yêu cầu được lưu. Xem message để biết yêu cầu đã gửi được hay chưa; không tự gửi lại.",
            },
          ],
        );
        return reply.code(503).send({
          code: "API_CONNECTION_LOST",
          run_id: existing.id,
          message: "API bị dừng trong khi xử lý. Lần chạy đã có trong lịch sử.",
        });
      }
      const spec = workspaceCases.find((c) => c.id === (b.case_id || "CUSTOM"));
      if (spec && /^[a-f0-9-]{36}$/.test(b.request_id || "")) {
        const url = youtubeUrl(b.youtube_url);
        const id = `${spec.id}-${randomUUID()}`;
        await transaction(async (c) => {
          await c.query(
            "INSERT INTO lab_runs(run_id,policy,max_real_calls) VALUES($1,$2,$3)",
            [id, { statuses: [200] }, 1],
          );
          await c.query(
            "INSERT INTO workspace_runs(id,request_id,tab,case_id,youtube_url,execution_mode,submission_state,error) VALUES($1,$2,$3,$4,$5,$6,'FAILED',$7)",
            [
              id,
              b.request_id,
              spec.id === "CUSTOM"
                ? b.tab === "demo"
                  ? "demo"
                  : "normal"
                : "demo",
              spec.id,
              url.canonical,
              spec.id === "CUSTOM" ? mode(b.execution_mode) : spec.mode,
              {
                code: "API_UNAVAILABLE",
                message:
                  "API đang dừng nên chưa thể tiếp nhận yêu cầu. Hãy khởi động API.",
              },
            ],
          );
        });
        return reply.code(503).send({
          run_id: id,
          code: "API_UNAVAILABLE",
          message: "API đang dừng. Yêu cầu lỗi đã được ghi vào lịch sử.",
        });
      }
    }
    return reply.code(503).send({
      code: "API_UNAVAILABLE",
      message:
        "API đang dừng hoặc chưa kết nối được. Bạn vẫn có thể xem lịch sử và tự khởi động API trong tab Demo.",
    });
  }
});
await app.listen({ port: 3001, host: "0.0.0.0" });
