import { randomUUID } from "node:crypto";
import type pg from "pg";
// A killed process cannot release its marker. Only a fresh heartbeat proves
// that a process is still waiting; unreleased historical rows are not locks.
export const activeMarkerSql =
  "released=false AND (detail->>'heartbeat_at')::timestamptz > clock_timestamp()-interval '5 seconds'";
export const sleep = (ms: number) =>
  new Promise<void>((r) => setTimeout(r, ms));
export async function heartbeat(pool: pg.Pool, service: string) {
  await pool.query(
    "INSERT INTO runtime_health(service,pid) VALUES($1,$2) ON CONFLICT(service) DO UPDATE SET pid=$2,updated_at=now()",
    [service, process.pid],
  );
}
export async function marker(
  pool: pg.Pool,
  name: string,
  detail: Record<string, unknown> = {},
) {
  let enabled = process.env.EVENT_MARKER === name;
  const row = (
    await pool.query(
      "DELETE FROM runtime_controls WHERE name=$1 AND (value->>'event_id' IS NULL OR value->>'event_id'=$2 OR value->>'event_id'=$3) AND (value->'job_ids' IS NULL OR value->'job_ids' ? $3) RETURNING value",
      [
        "marker:" + name,
        String(detail.event_id || ""),
        String(detail.job_id || ""),
      ],
    )
  ).rows[0];
  enabled ||= !!row;
  if (!enabled) return;
  const id = randomUUID();
  await pool.query(
    "INSERT INTO runtime_markers(id,name,detail) VALUES($1,$2,$3::jsonb || jsonb_build_object('heartbeat_at',clock_timestamp()))",
    [id, name, { ...detail, pid: process.pid }],
  );
  console.log(
    JSON.stringify({ event: "MARKER", id, name, ...detail, pid: process.pid }),
  );
  for (;;) {
    if (
      (
        await pool.query(
          "UPDATE runtime_markers SET detail=detail || jsonb_build_object('heartbeat_at',clock_timestamp()) WHERE id=$1 RETURNING released",
          [id],
        )
      ).rows[0]?.released
    )
      return;
    await sleep(500);
  }
}
