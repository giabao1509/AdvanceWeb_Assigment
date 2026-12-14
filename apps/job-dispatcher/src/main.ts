import { pool, transaction } from "../../../packages/database/src/db.js";
import {
  openBroker,
  publishOn,
  messageFor,
} from "../../../packages/messaging/src/broker.js";
import { event } from "../../../packages/database/src/jobs.js";
import {
  heartbeat,
  marker,
  sleep,
} from "../../../packages/events/src/runtime.js";
const lock = await pool.connect();
if (!(await lock.query("SELECT pg_try_advisory_lock(90010) AS ok")).rows[0].ok)
  throw new Error("Another dispatcher is running");
lock.on("error", () => process.exit(1));
for (;;) {
  let dispatchJobId: string | null = null;
  try {
    await heartbeat(pool, "job-dispatcher");
    const row = (
      await pool.query(
        "SELECT j.*,o.payload AS dispatch_payload FROM job_dispatch_outbox o JOIN jobs j ON j.id=o.job_id WHERE o.status='PENDING' AND j.test_config->>'demo_dispatch_ready' IS DISTINCT FROM 'false' ORDER BY o.created_at LIMIT 1",
      )
    ).rows[0];
    if (row) {
      dispatchJobId = row.id;
      await marker(pool, "before_job_publish", { job_id: row.id });
      const payload = (
        await pool.query(
          "UPDATE job_dispatch_outbox SET attempts=attempts+1,last_attempt_at=now(),payload=coalesce(payload,$2::jsonb) WHERE job_id=$1 RETURNING payload",
          [row.id, row.dispatch_payload || messageFor(row)],
        )
      ).rows[0].payload;
      await event(row.id, "job-dispatcher", "DISPATCH_PUBLISH_STARTED", {
        message_id: row.message_id,
      });
      const broker = await openBroker();
      try {
        await publishOn(broker.channel, "summaries", payload, row.message_id);
      } finally {
        await broker.connection.close().catch(() => {});
      }
      await marker(pool, "after_publish_before_dispatch_commit", {
        job_id: row.id,
      });
      await transaction(async (c) => {
        await c.query(
          "UPDATE job_dispatch_outbox SET status='SENT',sent_at=now(),last_error=NULL WHERE job_id=$1",
          [row.id],
        );
        await c.query("UPDATE jobs SET published_at=now() WHERE id=$1", [
          row.id,
        ]);
        await c.query(
          "INSERT INTO process_events(job_id,worker_id,event,detail) VALUES($1,'job-dispatcher','DISPATCH_PUBLISH_CONFIRMED',$2)",
          [row.id, { message_id: row.message_id }],
        );
      });
    }
  } catch (error) {
    if (dispatchJobId) {
      const input = error as { code?: unknown };
      const code =
        typeof input.code === "string" && /^[A-Z0-9_]{1,80}$/.test(input.code)
          ? input.code
          : "BROKER_UNAVAILABLE_OR_UNCONFIRMED";
      await pool
        .query(
          "UPDATE job_dispatch_outbox SET last_error=$2,last_error_at=now() WHERE job_id=$1",
          [dispatchJobId, code],
        )
        .catch(() => {});
      await event(dispatchJobId, "job-dispatcher", "DISPATCH_PUBLISH_FAILED", {
        error_code: code,
      }).catch(() => {});
    }
    console.error(JSON.stringify({ event: "DISPATCH_RETRY" }));
    await sleep(1000);
  }
  await sleep(250);
}
