import type { FastifyInstance } from "fastify";
import { randomUUID } from "node:crypto";
import { pool, transaction } from "../../../packages/database/src/db.js";
import { createJob } from "../../../packages/database/src/jobs.js";
import { hashBody } from "../../../packages/events/src/contract.js";
import { activeMarkerSql } from "../../../packages/events/src/runtime.js";
import { block09Cases } from "../../../packages/shared/src/block09.js";
import {
  options,
  youtubeUrl,
} from "../../../packages/shared/src/validation.js";
import { userLlm } from "../../../packages/shared/src/providers.js";
import { LabError } from "../../../packages/shared/src/errors.js";

export async function realDemoRoutes(
  app: FastifyInstance,
  lab: (req: any) => void,
) {
  app.post("/api/demo/runs", async (req, reply) => {
    lab(req);
    const b = req.body as any;
    const spec = block09Cases.find((c) => c.id === b?.case_id);
    if (!spec)
      throw new LabError("INVALID_CASE", "Chọn case Block-09.", false, 400);
    const url = youtubeUrl(b.youtube_url || spec.default_url),
      opts = options(b.options),
      credential = userLlm(b.llm);
    if (!credential && !process.env.OPENAI_API_KEY)
      throw new LabError(
        "AI_NOT_CONFIGURED",
        "Điền API key trong Cấu hình AI hoặc .env trước khi chạy.",
        false,
        400,
      );
    const cap = b.max_llm_calls ?? 2;
    if (
      !Number.isSafeInteger(cap) ||
      cap < 1 ||
      cap > Number(process.env.MAX_LLM_CALLS_PER_JOB || 12)
    )
      throw new LabError(
        "INVALID_CALL_LIMIT",
        "Giới hạn lời gọi AI/job không hợp lệ.",
        false,
        400,
      );
    const request = b.request_id || randomUUID();
    if (
      typeof request !== "string" ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
        request,
      )
    )
      throw new LabError(
        "INVALID_REQUEST_ID",
        "Request ID không hợp lệ.",
        false,
        400,
      );
    const id = "block09-" + request,
      videoId = "yt:" + url.id;
    const inputHash = hashBody(
      Buffer.from(
        JSON.stringify({
          case_id: spec.id,
          url: url.canonical,
          opts,
          cap,
          llm: credential?.config || null,
          key_hash: credential
            ? hashBody(Buffer.from(credential.apiKey))
            : null,
        }),
      ),
    );
    const run = await transaction(async (c) => {
      await c.query("SELECT pg_advisory_xact_lock(90011)");
      const prior = (
        await c.query("SELECT * FROM block09_runs WHERE id=$1 FOR UPDATE", [id])
      ).rows[0];
      if (prior) {
        if (prior.detail.input_hash !== inputHash)
          throw new LabError(
            "REQUEST_CONFLICT",
            "Lần chạy này đã được dùng cho dữ liệu khác.",
            false,
            409,
          );
        return prior;
      }
      if (
        (
          await c.query(
            "SELECT 1 FROM block09_runs WHERE source='youtube_llm' AND status IN ('PREPARING','RUNNING') AND finished_at IS NULL AND detail->>'guide_enabled'='true' LIMIT 1",
          )
        ).rowCount
      )
        throw new LabError(
          "DEMO_BUSY",
          "Lượt hướng dẫn trước chưa kết thúc. Hoàn tất các bước hoặc bấm Khôi phục dịch vụ & gỡ lỗi trước khi chạy case mới.",
          false,
          409,
        );
      if (
        (
          await c.query(
            `SELECT 1 FROM runtime_markers WHERE ${activeMarkerSql} LIMIT 1`,
          )
        ).rowCount
      )
        throw new LabError(
          "MARKER_ACTIVE",
          "Hoàn tất Kill → Bật lại tại marker hoặc khôi phục dịch vụ trước khi chạy case mới.",
          false,
          409,
        );
      if (
        (
          await c.query(
            "SELECT 1 FROM jobs WHERE status='QUEUED' AND test_config ? 'demo_run_id' LIMIT 1",
          )
        ).rowCount
      )
        throw new LabError(
          "DEMO_BUSY",
          "Lượt demo trước còn xử lý. Hãy hoàn tất hoặc khôi phục dịch vụ trước.",
          false,
          409,
        );
      const detail = {
        suite: "block09",
        input_hash: inputHash,
        request_ids: Array.from({ length: spec.id === "F9" ? 2 : 1 }, () =>
          randomUUID(),
        ),
        job_ids: [],
        video_id: videoId,
        youtube_url: url.canonical,
        max_llm_calls: cap,
        expected: spec.expected,
        guide_enabled: true,
      };
      return (
        await c.query(
          "INSERT INTO block09_runs(id,case_id,source,status,detail) VALUES($1,$2,'youtube_llm','PREPARING',$3) RETURNING *",
          [id, spec.id, detail],
        )
      ).rows[0];
    });
    if (run.status === "CANCELLED")
      throw new LabError(
        "DEMO_CANCELLED",
        "Lượt chuẩn bị đã được hủy; hãy tạo lần chạy mới.",
        false,
        409,
      );
    if (run.status !== "PREPARING")
      return reply.code(202).send({
        id,
        job_ids: run.detail.job_ids,
        source: run.source,
        case_id: spec.id,
        started: true,
      });
    await pool.query(
      "INSERT INTO videos(id,source,external_video_id,canonical_url) VALUES($1,'youtube',$2,$3) ON CONFLICT(source,external_video_id) DO NOTHING",
      [videoId, url.id, url.canonical],
    );
    let baseline = run.detail.receiver_baseline;
    if (!baseline) {
      const endpoint = new URL(
        process.env.WEBHOOK_ENDPOINT ||
          "http://127.0.0.1:3012/webhooks/summaries",
      );
      endpoint.pathname = "/videos/" + encodeURIComponent(videoId) + "/summary";
      try {
        const r = await fetch(endpoint, { signal: AbortSignal.timeout(3000) });
        const data = await r.json();
        if (![200, 404].includes(r.status)) throw 0;
        baseline = {
          http_status: r.status,
          version: data.version ?? null,
          applied_count: data.applied_count ?? 0,
        };
      } catch {
        throw new LabError(
          "LIBRARY_UNAVAILABLE",
          "Bật Library API để ghi nhận dữ liệu trước khi chạy case.",
          true,
          503,
        );
      }
    }
    const ids: string[] = [];
    for (const requestId of run.detail.request_ids) {
      const job = await createJob(
        videoId,
        "QUEUE",
        "real",
        opts,
        undefined,
        {
          demo_run_id: id,
          case_id: spec.id,
          demo_dispatch_ready: false,
          max_llm_calls: cap,
        },
        credential,
        { id: requestId, hash: inputHash },
      );
      ids.push(job.id);
    }
    await pool.query(
      "UPDATE block09_runs SET detail=detail||$2::jsonb WHERE id=$1",
      [id, JSON.stringify({ job_ids: ids, receiver_baseline: baseline })],
    );
    if (spec.marker && spec.side === "sender")
      await pool.query(
        "INSERT INTO runtime_controls(name,value) VALUES($1,$2) ON CONFLICT(name) DO UPDATE SET value=$2",
        ["marker:" + spec.marker, { job_ids: ids }],
      );
    return reply.code(202).send({
      id,
      job_ids: ids,
      source: "youtube_llm",
      case_id: spec.id,
      video_id: videoId,
      receiver_baseline: baseline,
      started: false,
    });
  });
  app.post<{ Params: { id: string } }>(
    "/api/demo/runs/:id/start",
    async (req) => {
      lab(req);
      return transaction(async (c) => {
        const run = (
          await c.query("SELECT * FROM block09_runs WHERE id=$1 FOR UPDATE", [
            req.params.id,
          ])
        ).rows[0];
        if (!run || run.source !== "youtube_llm")
          throw new LabError(
            "RUN_NOT_FOUND",
            "Không tìm thấy lượt demo thật.",
            false,
            404,
          );
        if (run.status === "PREPARING") {
          const ids = run.detail.job_ids;
          if (!ids?.length)
            throw new LabError(
              "NOT_PREPARED",
              "Lượt demo chưa chuẩn bị xong.",
              false,
              409,
            );
          await c.query(
            "UPDATE jobs SET test_config=jsonb_set(test_config,'{demo_dispatch_ready}','true') WHERE id=ANY($1::text[])",
            [ids],
          );
          await c.query(
            "UPDATE block09_runs SET status='RUNNING' WHERE id=$1",
            [run.id],
          );
        }
        return {
          id: run.id,
          job_ids: run.detail.job_ids,
          case_id: run.case_id,
          source: run.source,
          receiver_baseline: run.detail.receiver_baseline,
          started: true,
        };
      });
    },
  );
  app.get<{ Params: { id: string } }>(
    "/api/demo/runs/:id",
    async (req, reply) => {
      const run = (
        await pool.query("SELECT * FROM block09_runs WHERE id=$1", [
          req.params.id,
        ])
      ).rows[0];
      if (!run) return reply.code(404).send({ code: "RUN_NOT_FOUND" });
      const ids = run.detail.job_ids || [];
      const jobs = (
        await pool.query(
          "SELECT j.id,j.video_id,j.version,j.status,j.stage,j.last_error,o.event_id,o.status AS delivery_status,EXISTS(SELECT 1 FROM summary_preparations p WHERE p.job_id=j.id) AS result_prepared FROM jobs j LEFT JOIN outbox_events o ON o.job_id=j.id WHERE j.id=ANY($1::text[]) ORDER BY j.version",
          [ids],
        )
      ).rows;
      const calls = (
        await pool.query(
          "SELECT job_id,provider,model,http_status,outcome,input_tokens,output_tokens,request_started_at,request_finished_at FROM llm_invocations WHERE job_id=ANY($1::text[]) ORDER BY id",
          [ids],
        )
      ).rows;
      const { input_hash, request_ids, ...detail } = run.detail;
      return { ...run, detail, jobs, calls };
    },
  );
}
