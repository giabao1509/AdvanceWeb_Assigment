import { pool } from "../packages/database/src/db.js";
try {
  const r = await pool.query(
    "SELECT 1 FROM worker_heartbeats WHERE worker_id=$1 AND broker_connected AND updated_at>now()-interval '4 seconds'",
    [process.env.WORKER_ID],
  );
  process.exitCode = r.rowCount ? 0 : 1;
} catch {
  process.exitCode = 1;
} finally {
  await pool.end();
}
