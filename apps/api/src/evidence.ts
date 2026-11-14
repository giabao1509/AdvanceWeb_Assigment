import { readdir, readFile, stat, realpath } from "node:fs/promises";
import { resolve, join, sep } from "node:path";
import type { FastifyInstance } from "fastify";
import { pool } from "../../../packages/database/src/db.js";
import { LabError } from "../../../packages/shared/src/errors.js";
import { config } from "../../../packages/shared/src/config.js";
export const caseSpecs = [
  ["MODE_POLICY", "V1", "V1 không retry/replay; V3 bình thường không crash"],
  ["H0", "V1", "202 → DONE; 1 summary, 1 call; ACK sau commit"],
  ["H1", "V1", "20 jobs, 2 workers; duplicate không gọi LLM thêm"],
  ["F1", "V3", "Kill trước LLM → redelivery, 1 call"],
  ["F2", "V2", "429 → 503 → 200; retry 1/3 giây"],
  ["F3", "V2", "NO_AUDIO permanent; 0 LLM calls; DLQ"],
  ["F4", "V2", "4 attempts; 1/3/9 giây; replay giữ ID"],
  ["F5", "V3", "Kill sau commit → DUPLICATE, 1 call"],
  ["F6", "V3", "5 messages bền qua restart; 503 và dual-write gap"],
  ["F7", "V1", "Version 2 xong trước; current vẫn version 2"],
  ["F8", "V3", "Kill sau LLM → 2 calls, 1 summary"],
  [
    "NO_TRANSCRIPT",
    "V2",
    "Thiếu transcript là permanent; không retry trên V0–V3",
  ],
];
const root = resolve(process.env.TEST_RUNS_DIR || "test-results", "runs");
const artifacts = ["result.json", "snapshots.json"];
async function safeRun(id: string) {
  if (!/^[A-Za-z0-9_-]{1,100}$/.test(id))
    throw new LabError("INVALID_RUN_ID", "Run ID không hợp lệ.", false, 400);
  try {
    const [base, path] = await Promise.all([
      realpath(root),
      realpath(join(root, id)),
    ]);
    if (!path.startsWith(base + sep)) throw new Error();
    return path;
  } catch {
    throw new LabError(
      "RUN_NOT_FOUND",
      "Chưa có evidence cho run này.",
      false,
      404,
    );
  }
}
async function readResult(id: string) {
  const dir = await safeRun(id);
  const file = await realpath(join(dir, "result.json"));
  if (!file.startsWith(dir + sep))
    throw new LabError(
      "ARTIFACT_NOT_FOUND",
      "Artifact không hợp lệ.",
      false,
      404,
    );
  if ((await stat(file)).size > 2_000_000)
    throw new Error("Evidence result too large");
  const result = JSON.parse(await readFile(file, "utf8"));
  if (result.run_id !== id) throw new Error("Mismatched run ID");
  return result;
}
async function runs() {
  let names: string[] = [];
  try {
    names = (await readdir(root, { withFileTypes: true }))
      .filter((x) => x.isDirectory() && /^[A-Za-z0-9_-]{1,100}$/.test(x.name))
      .map((x) => x.name)
      .slice(-2000);
  } catch {
    return [];
  }
  const results = await Promise.all(
    names.map(async (n) => {
      try {
        return await readResult(n);
      } catch {
        return null;
      }
    }),
  );
  return results
    .filter(Boolean)
    .sort(
      (a, b) =>
        Date.parse(b.created_at || b.finished_at) -
        Date.parse(a.created_at || a.finished_at),
    );
}
async function liveQueues() {
  const url = new URL(config.rabbitUrl);
  const response = await fetch(
    `${process.env.RABBITMQ_MANAGEMENT_URL || "http://127.0.0.1:15678"}/api/queues/%2F`,
    {
      headers: {
        authorization: `Basic ${Buffer.from(`${decodeURIComponent(url.username)}:${decodeURIComponent(url.password)}`).toString("base64")}`,
      },
      signal: AbortSignal.timeout(3000),
    },
  );
  if (!response.ok) throw new Error("Management unavailable");
  return (await response.json()).map((q: any) => ({
    name: q.name,
    ready: q.messages_ready ?? null,
    unacked: q.messages_unacknowledged ?? null,
    consumers: q.consumers ?? null,
    durable: q.durable,
  }));
}
export async function evidenceRoutes(
  app: FastifyInstance,
  health: () => Promise<unknown>,
) {
  app.get("/api/evidence/overview", async () => {
    const [dependencies, statuses, recent, queueMetrics] =
      await Promise.allSettled([
        health(),
        pool.query(
          "SELECT status,count(*)::int AS count FROM jobs GROUP BY status",
        ),
        pool.query(
          "SELECT id,video_id,version,execution_mode,provider_mode,status,stage,created_at FROM jobs ORDER BY created_at DESC LIMIT 20",
        ),
        liveQueues(),
      ]);
    return {
      captured_at: new Date().toISOString(),
      application_version: "V3",
      health: dependencies.status === "fulfilled" ? dependencies.value : null,
      jobs: statuses.status === "fulfilled" ? statuses.value.rows : null,
      recent_jobs: recent.status === "fulfilled" ? recent.value.rows : [],
      queues: queueMetrics.status === "fulfilled" ? queueMetrics.value : null,
    };
  });
  app.get("/api/evidence/runs", async (req) => {
    const q = req.query as any;
    return (await runs()).filter(
      (r) =>
        (!q.case_id || r.case_id === q.case_id) &&
        (!q.version || r.application_version === q.version) &&
        (!q.run_id || r.run_id === q.run_id),
    );
  });
  app.get("/api/evidence/cases", async (req) => {
    const q = req.query as any,
      all = await runs();
    return caseSpecs
      .filter((s) => !q.version || s[1] === q.version)
      .map(([case_id, application_version, expected]) => {
        const run = all.find(
          (r) =>
            r.case_id === case_id &&
            (!q.version || r.application_version === q.version),
        );
        return {
          case_id,
          application_version,
          expected,
          status: run?.status || "NOT RUN",
          latest_run: run || null,
        };
      });
  });
  app.get("/api/evidence/runs/:run_id", async (req) =>
    readResult((req.params as any).run_id),
  );
  app.get("/api/evidence/runs/:run_id/artifacts", async (req) => {
    const id = (req.params as any).run_id,
      dir = await safeRun(id);
    const files = [];
    for (const name of artifacts) {
      try {
        const info = await stat(join(dir, name));
        files.push({
          name,
          size: info.size,
          url: `/api/evidence/runs/${id}/artifacts/${name}`,
        });
      } catch {}
    }
    return files;
  });
  app.get("/api/evidence/runs/:run_id/artifacts/:name", async (req, reply) => {
    const { run_id, name } = req.params as any;
    if (!artifacts.includes(name))
      throw new LabError(
        "ARTIFACT_NOT_FOUND",
        "Artifact không hợp lệ.",
        false,
        404,
      );
    const dir = await safeRun(run_id);
    const path = await realpath(join(dir, name));
    if (!path.startsWith(dir + sep))
      throw new LabError(
        "ARTIFACT_NOT_FOUND",
        "Artifact không hợp lệ.",
        false,
        404,
      );
    if ((await stat(path)).size > 10_000_000)
      throw new LabError(
        "ARTIFACT_TOO_LARGE",
        "Artifact vượt giới hạn xem trực tiếp.",
        false,
        413,
      );
    return reply
      .type("application/json; charset=utf-8")
      .send(await readFile(path, "utf8"));
  });
}
