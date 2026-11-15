import "dotenv/config";
import { pool } from "../packages/database/src/db.js";
import { openBroker } from "../packages/messaging/src/broker.js";
import { config } from "../packages/shared/src/config.js";
if (!process.argv.includes("--confirm-reset"))
  throw new Error(
    "Explicit --confirm-reset required. Stop API, operator and workers first.",
  );
if (
  !["127.0.0.1", "localhost"].includes(new URL(config.databaseUrl).hostname) ||
  !["127.0.0.1", "localhost"].includes(new URL(config.rabbitUrl).hostname)
)
  throw new Error("Reset is restricted to the local lab ports.");
const broker = await openBroker();
try {
  for (const name of [
    "summaries",
    "summaries.retry",
    "summaries.retry.3s",
    "summaries.retry.9s",
    "summaries.dlq",
  ]) {
    const q = await broker.channel.checkQueue(name);
    if (q.consumerCount)
      throw new Error("Stop every consumer before resetting.");
  }
  for (const name of [
    "summaries",
    "summaries.retry",
    "summaries.retry.3s",
    "summaries.retry.9s",
    "summaries.dlq",
  ])
    await broker.channel.purgeQueue(name);
  const old = await broker.connection.createConfirmChannel();
  await old.deleteQueue("summaries.retry.youtube").catch(() => {});
  await old.close().catch(() => {});
  const tables = (
    await pool.query(
      "SELECT tablename FROM pg_tables WHERE schemaname='public' AND tablename<>'schema_migrations'",
    )
  ).rows.map((r) => r.tablename);
  const allowed = new Set([
    "videos",
    "jobs",
    "summaries",
    "processing_attempts",
    "transcripts",
    "llm_invocations",
    "replay_events",
    "process_events",
    "worker_heartbeats",
    "mock_calls",
    "mock_faults",
    "job_credentials",
    "lab_runs",
    "lab_executions",
    "lab_display_state",
    "demo_sessions",
    "workspace_runs",
    "workspace_lease",
    "service_actions",
    "youtube_access",
    "youtube_caption_cache",
    "broker_events",
    "lab_deadlock_rows",
  ]);
  if (tables.some((t) => !allowed.has(t)))
    throw new Error("Unexpected table: reset refused.");
  await pool.query(
    "TRUNCATE " +
      tables.map((t) => '"' + t + '"').join(",") +
      " RESTART IDENTITY CASCADE",
  );
  await pool.query("INSERT INTO youtube_access(id) VALUES(1)");
  console.log(
    JSON.stringify({
      status: "RESET",
      tables: tables.length,
      queues: 5,
      private_environment_preserved: true,
    }),
  );
} finally {
  await broker.connection.close();
  await pool.end();
}
