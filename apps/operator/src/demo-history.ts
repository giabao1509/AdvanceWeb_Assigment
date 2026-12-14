import type { FastifyInstance } from "fastify";
import { pool } from "../../../packages/database/src/db.js";
import { block09Cases } from "../../../packages/shared/src/block09.js";
import { LabError } from "../../../packages/shared/src/errors.js";
import { readGuide } from "./demo-guide.js";
export function historyRoutes(app: FastifyInstance) {
  app.get("/api/demo/history", async (req) => {
    const q = req.query as Record<string, string>;
    if (
      (q.case && !block09Cases.some((c) => c.id === q.case)) ||
      (q.status &&
        !["active", "complete", "problem", "cancelled", "unknown"].includes(
          q.status,
        ))
    )
      throw new LabError("INVALID_FILTER", "Bộ lọc không hợp lệ.", false, 400);
    let cursor: string[] | null = null;
    if (q.cursor) {
      try {
        cursor = JSON.parse(Buffer.from(q.cursor, "base64url").toString());
      } catch {
        throw new LabError(
          "INVALID_CURSOR",
          "Trang lịch sử không hợp lệ.",
          false,
          400,
        );
      }
      if (
        !Array.isArray(cursor) ||
        cursor.length !== 2 ||
        cursor.some((x) => typeof x !== "string") ||
        !Number.isFinite(Date.parse(cursor[0]))
      )
        throw new LabError(
          "INVALID_CURSOR",
          "Trang lịch sử không hợp lệ.",
          false,
          400,
        );
    }
    const rows = (
      await pool.query(
        `WITH runs AS (
      SELECT r.id,r.case_id,r.source,r.status,r.created_at,r.created_at::text AS cursor_time,r.finished_at,
        r.detail->'job_ids' AS job_ids,r.detail->>'youtube_url' AS youtube_url,
        (SELECT v.title FROM jobs j JOIN videos v ON v.id=j.video_id WHERE j.id IN (SELECT jsonb_array_elements_text(COALESCE(r.detail->'job_ids','[]'))) LIMIT 1) AS title,
        (SELECT jsonb_agg(j.version ORDER BY j.version) FROM jobs j WHERE j.id IN (SELECT jsonb_array_elements_text(COALESCE(r.detail->'job_ids','[]')))) AS versions,
        CASE WHEN r.status='CANCELLED' THEN 'cancelled'
          WHEN r.detail->'guide_result'->>'status'='complete' THEN 'complete'
          WHEN r.detail->>'history_state' IN ('blocked','incomplete') OR EXISTS(SELECT 1 FROM jsonb_each(COALESCE(r.detail->'guide_observations','{}')) e WHERE e.value->>'ok'='false')
            OR EXISTS(SELECT 1 FROM jobs j WHERE j.id IN (SELECT jsonb_array_elements_text(COALESCE(r.detail->'job_ids','[]'))) AND j.status IN ('FAILED','DEAD_LETTERED')) THEN 'problem'
          WHEN r.detail->>'guide_enabled'='true' AND r.status IN ('PREPARING','RUNNING') AND r.finished_at IS NULL THEN 'active'
          ELSE 'unknown' END AS category
      FROM block09_runs r WHERE r.source='youtube_llm'
    ) SELECT * FROM runs WHERE ($1::text IS NULL OR case_id=$1) AND ($2::text IS NULL OR category=$2)
      AND ($3::timestamptz IS NULL OR (created_at,id)<($3::timestamptz,$4::text))
      ORDER BY created_at DESC,id DESC LIMIT 21`,
        [
          q.case || null,
          q.status || null,
          cursor?.[0] || null,
          cursor?.[1] || null,
        ],
      )
    ).rows;
    const items = rows.slice(0, 20);
    for (const row of items) {
      row.case_title =
        block09Cases.find((c) => c.id === row.case_id)?.title || row.case_id;
      row.hint = (
        {
          complete: "Đã kiểm tra xong",
          cancelled: "Đã kết thúc sớm",
          problem: "Có lỗi cần xem lại",
          unknown: "Lượt cũ chưa đủ thông tin",
          active:
            row.status === "PREPARING" ? "Đang chuẩn bị" : "Chưa kết thúc",
        } as Record<string, string>
      )[row.category];
      if (row.category === "active")
        try {
          const guide = await readGuide(row.id);
          row.hint = ["blocked", "incomplete"].includes(guide.status)
            ? guide.message
            : guide.observation?.headline || guide.message;
          if (["blocked", "incomplete"].includes(guide.status))
            row.category = "problem";
          if (guide.status === "complete") row.category = "complete";
          if (guide.status === "cancelled") row.category = "cancelled";
        } catch {
          row.hint = "Chưa kết nối được để kiểm tra";
        }
    }
    const last = items.at(-1);
    return {
      items,
      next_cursor:
        rows.length > 20 && last
          ? Buffer.from(JSON.stringify([last.cursor_time, last.id])).toString(
              "base64url",
            )
          : null,
    };
  });
}
