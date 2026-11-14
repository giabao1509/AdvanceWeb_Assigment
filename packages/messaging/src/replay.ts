import { randomUUID } from "node:crypto";
import { openBroker, publishOn, messageFor } from "./broker.js";
import { pool, transaction } from "../../database/src/db.js";
import { LabError } from "../../shared/src/errors.js";
export async function replay(messageId: string, reason: string) {
  const lock = await pool.connect();
  let broker: Awaited<ReturnType<typeof openBroker>> | undefined;
  try {
    if (
      !(await lock.query("SELECT pg_try_advisory_lock(80002) AS locked"))
        .rows[0].locked
    )
      throw new LabError(
        "REPLAY_BUSY",
        "Một lượt replay khác đang chạy.",
        true,
        409,
      );
    broker = await openBroker();
    const size = (await broker.channel.checkQueue("summaries.dlq"))
      .messageCount;
    if (size > 1000)
      throw new LabError(
        "DLQ_SCAN_LIMIT",
        "DLQ quá lớn cho công cụ demo. Cần quản lý queue bằng công cụ vận hành.",
        false,
        409,
      );
    for (let n = 0; n < size; n++) {
      const delivery = await broker.channel.get("summaries.dlq", {
        noAck: false,
      });
      if (!delivery) break;
      if (delivery.properties.messageId !== messageId) continue;
      const payload = JSON.parse(delivery.content.toString()),
        owner = `replay:${randomUUID()}`;
      const job = await transaction(async (c) => {
        const current = (
          await c.query("SELECT * FROM jobs WHERE id=$1 FOR UPDATE", [
            payload.job_id,
          ])
        ).rows[0];
        if (
          !current ||
          current.message_id !== messageId ||
          current.status !== "DEAD_LETTERED" ||
          !["V2", "V3"].includes(current.execution_mode)
        )
          throw new LabError(
            "REPLAY_NOT_ALLOWED",
            "Job không phải DLQ thuộc V2/V3.",
            false,
            409,
          );
        const updated = (
          await c.query(
            "UPDATE jobs SET status='QUEUED',stage='QUEUED',replay_generation=replay_generation+1,lease_owner=$2,lease_until=now()+interval '15 seconds',last_error=NULL,updated_at=now() WHERE id=$1 RETURNING *",
            [current.id, owner],
          )
        ).rows[0];
        await c.query(
          "INSERT INTO replay_events(message_id,job_id,generation,reason,outcome) VALUES($1,$2,$3,$4,'STARTED')",
          [messageId, current.id, updated.replay_generation, reason],
        );
        return updated;
      });
      try {
        await publishOn(
          broker.channel,
          "summaries",
          messageFor(job),
          messageId,
          { replay_generation: job.replay_generation },
        );
        await transaction(async (c) => {
          await c.query(
            "UPDATE jobs SET lease_owner=NULL,lease_until=NULL,published_at=now() WHERE id=$1 AND lease_owner=$2",
            [job.id, owner],
          );
          await c.query(
            "UPDATE replay_events SET outcome='CONFIRMED' WHERE job_id=$1 AND generation=$2",
            [job.id, job.replay_generation],
          );
        });
        broker.channel.ack(delivery);
        // Wait for channel.close-ok to flush the ACK before closing the connection.
        await broker.channel.close();
        return {
          job_id: job.id,
          message_id: messageId,
          replay_generation: job.replay_generation,
        };
      } catch (e) {
        await pool.query(
          "UPDATE jobs SET status='DEAD_LETTERED',stage='DEAD_LETTERED',lease_owner=NULL,lease_until=NULL WHERE id=$1 AND lease_owner=$2",
          [job.id, owner],
        );
        await pool.query(
          "UPDATE replay_events SET outcome='UNCONFIRMED' WHERE job_id=$1 AND generation=$2",
          [job.id, job.replay_generation],
        );
        throw e;
      }
    }
    throw new LabError(
      "DLQ_MESSAGE_NOT_FOUND",
      "Không tìm thấy message trong DLQ.",
      false,
      404,
    );
  } finally {
    if (broker) await broker.connection.close().catch(() => {});
    await lock.query("SELECT pg_advisory_unlock(80002)").catch(() => {});
    lock.release();
  }
}
