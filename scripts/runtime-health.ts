import "dotenv/config";
import pg from "pg";
const service = process.argv[2];
const pool = new pg.Pool({
  connectionString:
    service === "library-worker"
      ? process.env.LIBRARY_DATABASE_URL
      : process.env.DATABASE_URL,
  connectionTimeoutMillis: 2000,
});
try {
  const ok = (
    await pool.query(
      "SELECT 1 FROM runtime_health WHERE service=$1 AND updated_at>now()-interval '30 seconds'",
      [service],
    )
  ).rowCount;
  process.exitCode = ok ? 0 : 1;
} catch {
  process.exitCode = 1;
} finally {
  await pool.end();
}
