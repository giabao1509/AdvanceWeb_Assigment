import { pool } from "../../../packages/database/src/db.js";
import { event } from "../../../packages/database/src/jobs.js";
import { openBroker } from "../../../packages/messaging/src/broker.js";
import { claim, processJob, handoffFailure, finishDlq } from "./processor.js";
import { LabError } from "../../../packages/shared/src/errors.js";
import { crashMarker } from "./crash-markers.js";
const worker = process.env.WORKER_ID || "worker-local";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
let connected = false;
setInterval(() => {
  void pool
    .query(
      "INSERT INTO worker_heartbeats(worker_id,pid,broker_connected) VALUES($1,$2,$3) ON CONFLICT(worker_id) DO UPDATE SET updated_at=now(),pid=$2,broker_connected=$3",
      [worker, process.pid, connected],
    )
    .catch(() => {});
}, 1000);
for (;;) {
  try {
    const { connection, channel } = await openBroker();
    await channel.prefetch(1);
    await event(null, worker, "WORKER_CONNECTED", { pid: process.pid });
    connected = true;
    const closed = new Promise<void>((resolve) =>
      connection.once("close", () => {
        connected = false;
        resolve();
      }),
    );
    await channel.consume(
      "summaries",
      (delivery) => {
        if (!delivery) return;
        void (async () => {
          let body: any;
          try {
            body = JSON.parse(delivery.content.toString());
          } catch {
            await event(null, worker, "INVALID_MESSAGE");
            channel.nack(delivery, false, false);
            return;
          }
          if (
            !body ||
            typeof body.job_id !== "string" ||
            typeof body.message_id !== "string"
          ) {
            await event(null, worker, "INVALID_MESSAGE");
            channel.nack(delivery, false, false);
            return;
          }
          const stored = (
            await pool.query("SELECT * FROM jobs WHERE id=$1", [body.job_id])
          ).rows[0];
          if (
            !stored ||
            stored.message_id !== body.message_id ||
            stored.execution_mode !== body.execution_mode ||
            stored.video_id !== body.video_id ||
            stored.version !== body.version
          ) {
            await event(null, worker, "INVALID_MESSAGE");
            channel.nack(delivery, false, false);
            return;
          }
          let state = await claim(
            body.job_id,
            worker,
            delivery.fields.redelivered,
          );
          while (state.kind === "busy") {
            await sleep(250);
            state = await claim(
              body.job_id,
              worker,
              delivery.fields.redelivered,
            );
          }
          if (state.kind === "missing") {
            channel.nack(delivery, false, false);
            return;
          }
          if (state.kind === "exhausted") {
            await finishDlq(
              state.job,
              new LabError(
                "RETRY_EXHAUSTED",
                "Đã đạt giới hạn 4 lần xử lý.",
                true,
              ),
              4,
              worker,
            );
            await pool.query(
              "UPDATE jobs SET status='DEAD_LETTERED',stage='DEAD_LETTERED',lease_owner=NULL,lease_until=NULL WHERE id=$1",
              [state.job.id],
            );
            channel.ack(delivery);
            await event(body.job_id, worker, "ACK_SENT");
            return;
          }
          if (state.kind === "duplicate") {
            if (state.job.stage === "DLQ_PENDING") {
              const err = state.job.last_error as any;
              await finishDlq(
                state.job,
                new LabError(
                  err.code,
                  err.message,
                  err.type === "TransientError",
                ),
                state.attempt.attempt_no - 1,
                worker,
              );
            }
            await event(body.job_id, worker, "DUPLICATE_COMMITTED");
            channel.ack(delivery);
            await event(body.job_id, worker, "ACK_SENT");
            return;
          }
          const result = await processJob(
            state.job,
            state.attempt,
            state.owner,
            worker,
          );
          if (!result.ok)
            await handoffFailure(
              state.job,
              state.attempt,
              result.error,
              worker,
            );
          if (result.ok)
            await crashMarker(state.job, "after_commit_before_ack", worker);
          channel.ack(delivery);
          await event(body.job_id, worker, "ACK_SENT");
        })().catch(async () => {
          console.error(
            JSON.stringify({
              event: "DELIVERY_INFRA_ERROR",
              worker_id: worker,
            }),
          );
          await connection.close().catch(() => {});
        });
      },
      { noAck: false },
    );
    await closed;
  } catch {
    connected = false;
    console.error(
      JSON.stringify({ event: "WORKER_RECONNECTING", worker_id: worker }),
    );
  }
  await sleep(1000);
}
