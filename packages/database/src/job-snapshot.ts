import type { PoolClient } from "pg";
import { pool } from "./db.js";
export async function jobSnapshot(
  id: string,
  db: Pick<PoolClient, "query"> = pool,
) {
  const job = (
    await db.query(
      "SELECT id,message_id,status,stage,version,execution_mode,last_error,terminal_reason,replay_generation,updated_at FROM jobs WHERE id=$1",
      [id],
    )
  ).rows[0];
  const summary =
    (
      await db.query(
        "SELECT version,created_at FROM summaries WHERE job_id=$1",
        [id],
      )
    ).rows[0] || null;
  const attempts = Number(
    (
      await db.query(
        "SELECT count(*) FROM processing_attempts WHERE job_id=$1 AND result IS DISTINCT FROM 'DUPLICATE'",
        [id],
      )
    ).rows[0].count,
  );
  const calls = Number(
    (
      await db.query("SELECT count(*) FROM llm_invocations WHERE job_id=$1", [
        id,
      ])
    ).rows[0].count,
  );
  return {
    captured_at: new Date().toISOString(),
    job,
    summary,
    attempts,
    calls,
  };
}
export async function recordReplayAfter(id: string) {
  const snapshot = await jobSnapshot(id);
  await pool.query(
    "UPDATE replay_events SET after_state=$2 WHERE job_id=$1 AND generation=(SELECT replay_generation FROM jobs WHERE id=$1)",
    [id, snapshot],
  );
}
