import { pool } from "../../../packages/database/src/db.js";
import { event } from "../../../packages/database/src/jobs.js";
import { openBroker } from "../../../packages/messaging/src/broker.js";
import { handleDelivery } from "./consumer.js";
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
          await handleDelivery(channel, delivery, worker);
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
