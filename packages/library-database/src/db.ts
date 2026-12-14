import pg from "pg";
import { readFile, readdir } from "node:fs/promises";
export const libraryPool = new pg.Pool({
  connectionString:
    process.env.LIBRARY_DATABASE_URL ||
    `postgres://library:${process.env.LIBRARY_DATABASE_PASSWORD || "local-library"}@127.0.0.1:54328/summary_library`,
  max: 8,
  connectionTimeoutMillis: 3000,
});
libraryPool.on("error", () =>
  console.error(JSON.stringify({ event: "LIBRARY_DB_ERROR" })),
);
export async function libraryTransaction<T>(
  fn: (c: pg.PoolClient) => Promise<T>,
) {
  const c = await libraryPool.connect();
  try {
    await c.query("BEGIN");
    const r = await fn(c);
    await c.query("COMMIT");
    return r;
  } catch (e) {
    await c.query("ROLLBACK");
    throw e;
  } finally {
    c.release();
  }
}
export async function migrateLibrary() {
  await libraryPool.query(
    "CREATE TABLE IF NOT EXISTS schema_migrations(name text PRIMARY KEY)",
  );
  const dir = new URL("../migrations/", import.meta.url);
  for (const file of (await readdir(dir))
    .filter((n) => n.endsWith(".sql"))
    .sort())
    await libraryTransaction(async (c) => {
      await c.query("SELECT pg_advisory_xact_lock(90001)");
      if (
        (await c.query("SELECT 1 FROM schema_migrations WHERE name=$1", [file]))
          .rowCount
      )
        return;
      await c.query(await readFile(new URL(file, dir), "utf8"));
      await c.query("INSERT INTO schema_migrations VALUES($1)", [file]);
    });
}
