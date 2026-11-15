import { pool } from "./db.js";
import { LabError } from "../../shared/src/errors.js";
// Two isolated rows and two actual PostgreSQL transactions; no fabricated SQLSTATE.
export async function provokeDeadlock(jobId: string) {
  const ids = [`deadlock:${jobId}:a`, `deadlock:${jobId}:b`];
  await pool.query(
    "INSERT INTO lab_deadlock_rows(id) VALUES($1),($2) ON CONFLICT DO NOTHING",
    ids,
  );
  const a = await pool.connect(),
    b = await pool.connect();
  try {
    for (const c of [a, b]) {
      await c.query("BEGIN");
      await c.query("SET LOCAL statement_timeout='5s'");
    }
    await a.query("UPDATE lab_deadlock_rows SET value=value+1 WHERE id=$1", [
      ids[0],
    ]);
    await b.query("UPDATE lab_deadlock_rows SET value=value+1 WHERE id=$1", [
      ids[1],
    ]);
    const results = await Promise.allSettled([
      a.query("UPDATE lab_deadlock_rows SET value=value+1 WHERE id=$1", [
        ids[1],
      ]),
      b.query("UPDATE lab_deadlock_rows SET value=value+1 WHERE id=$1", [
        ids[0],
      ]),
    ]);
    const victim = results.find(
      (r) => r.status === "rejected" && r.reason.code === "40P01",
    );
    if (victim?.status === "rejected") throw victim.reason;
    throw new LabError(
      "DEADLOCK_NOT_OBSERVED",
      "Chưa tái hiện được deadlock; không ghi nhận kết quả giả.",
    );
  } finally {
    for (const c of [a, b]) {
      await c.query("ROLLBACK").catch(() => {});
      c.release();
    }
    await pool.query("DELETE FROM lab_deadlock_rows WHERE id=ANY($1::text[])", [
      ids,
    ]);
  }
}
