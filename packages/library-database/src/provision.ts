import { pool } from "../../database/src/db.js";
import { libraryPool, migrateLibrary } from "./db.js";
export async function provisionLibrary() {
  const url = new URL(
    process.env.LIBRARY_DATABASE_URL ||
      `postgres://library:${process.env.LIBRARY_DATABASE_PASSWORD || "local-library"}@127.0.0.1:54328/summary_library`,
  );
  const role = decodeURIComponent(url.username),
    db = url.pathname.slice(1),
    password = decodeURIComponent(url.password);
  const ident = (v: string) => '"' + v.replaceAll('"', '""') + '"';
  if (
    !(await pool.query("SELECT 1 FROM pg_roles WHERE rolname=$1", [role]))
      .rowCount
  )
    await pool.query(
      `CREATE ROLE ${ident(role)} LOGIN PASSWORD '${password.replaceAll("'", "''")}'`,
    );
  if (
    !(await pool.query("SELECT 1 FROM pg_database WHERE datname=$1", [db]))
      .rowCount
  )
    await pool.query(`CREATE DATABASE ${ident(db)} OWNER ${ident(role)}`);
  await migrateLibrary();
}
