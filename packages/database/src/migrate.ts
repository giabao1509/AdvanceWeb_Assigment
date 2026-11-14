import { readFile, readdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";
import { pool, transaction } from "./db.js";
export async function migrate() {
  const dir = new URL("../migrations/", import.meta.url);
  await pool.query(
    "CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, applied_at timestamptz DEFAULT now())",
  );
  for (const name of (await readdir(dir))
    .filter((n) => n.endsWith(".sql"))
    .sort()) {
    await transaction(async (c) => {
      await c.query("SELECT pg_advisory_xact_lock(80001)");
      if (
        (
          await c.query("SELECT name FROM schema_migrations WHERE name=$1", [
            name,
          ])
        ).rowCount
      )
        return;
      await c.query(await readFile(new URL(name, dir), "utf8"));
      await c.query("INSERT INTO schema_migrations(name) VALUES($1)", [name]);
    });
  }
}
if (
  process.argv[1] &&
  fileURLToPath(import.meta.url) === resolve(process.argv[1])
) {
  migrate()
    .then(() => pool.end())
    .catch(() => {
      console.error("Migration failed");
      process.exitCode = 1;
      void pool.end();
    });
}
