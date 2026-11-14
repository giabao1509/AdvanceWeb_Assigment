import { openBroker } from "./broker.js";
import { pool } from "../../database/src/db.js";
import { LabError } from "../../shared/src/errors.js";

export async function inspectMessages(queue: string, limit: number) {
  if (!["summaries", "summaries.dlq"].includes(queue))
    throw new LabError(
      "INVALID_QUEUE",
      "Chỉ hỗ trợ snapshot queue summaries và summaries.dlq.",
      false,
      400,
    );
  if (!Number.isInteger(limit) || limit < 1 || limit > 100)
    throw new LabError(
      "INVALID_SNAPSHOT_LIMIT",
      "Snapshot giới hạn 1–100 message.",
      false,
      400,
    );
  const lock = await pool.connect();
  let broker: Awaited<ReturnType<typeof openBroker>> | undefined;
  try {
    // Same lock as replay: inspection cannot steal the delivery being replayed.
    if (
      !(await lock.query("SELECT pg_try_advisory_lock(80002) AS locked"))
        .rows[0].locked
    )
      throw new LabError(
        "INSPECTION_BUSY",
        "DLQ đang có thao tác khác. Thử lại sau.",
        true,
        409,
      );
    broker = await openBroker();
    const before = await broker.channel.checkQueue(queue);
    if (before.consumerCount > 0)
      throw new LabError(
        "QUEUE_HAS_CONSUMERS",
        "Queue đang có worker nhận message. Dừng worker trước khi chụp snapshot ready; bảng hoạt động bên trên vẫn xem được khi worker đang chạy.",
        false,
        409,
      );
    const messages = [];
    const captured_at = new Date().toISOString();
    for (let n = 0; n < Math.min(limit, before.messageCount); n++) {
      const delivery = await broker.channel.get(queue, { noAck: false });
      if (!delivery) break;
      let body: Record<string, unknown> = {};
      try {
        const parsed =
          delivery.content.length <= 16384
            ? JSON.parse(delivery.content.toString())
            : null;
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed))
          body = parsed;
      } catch {}
      const headers = delivery.properties.headers || {};
      const safe = (value: unknown) =>
        typeof value === "string" ? value.slice(0, 200) : null;
      const timestamp =
        typeof body.created_at === "string" ? Date.parse(body.created_at) : NaN;
      messages.push({
        message_id:
          safe(delivery.properties.messageId) || safe(body.message_id),
        job_id: safe(body.job_id),
        video_id: safe(body.video_id),
        execution_mode: safe(body.execution_mode),
        summary_version: typeof body.version === "number" ? body.version : null,
        correlation_id: safe(body.correlation_id),
        message_timestamp: Number.isFinite(timestamp)
          ? new Date(timestamp).toISOString()
          : null,
        timestamp_source: Number.isFinite(timestamp)
          ? "payload.created_at"
          : null,
        redelivered_before_inspection: delivery.fields.redelivered,
        persistent: delivery.properties.deliveryMode === 2,
        error_type: safe(headers.error_type),
        error_code: safe(headers.error_code),
        attempt_count:
          typeof headers.attempt_count === "number"
            ? headers.attempt_count
            : null,
      });
    }
    // Closing the channel returns every unacked delivery; never ACK/delete a message here.
    await broker.channel.close();
    await broker.connection.close();
    broker = undefined;
    return {
      source: "rabbitmq_snapshot",
      scope: "ready_only",
      queue,
      captured_at,
      ready_before: before.messageCount,
      limit,
      truncated: before.messageCount > messages.length,
      messages,
      requeued: true,
      inspection_effect:
        "Messages được trả lại queue; cờ redelivery hoặc thứ tự có thể thay đổi. Snapshot không bao gồm delivery đang unacked ở worker.",
    };
  } catch (error) {
    if (error instanceof LabError) throw error;
    throw new LabError(
      "BROKER_INSPECTION_UNAVAILABLE",
      "Không thể đọc snapshot từ RabbitMQ. Kiểm tra trạng thái broker và thử lại.",
      true,
      503,
    );
  } finally {
    if (broker) {
      await broker.channel.close().catch(() => {});
      await broker.connection.close().catch(() => {});
    }
    await lock.query("SELECT pg_advisory_unlock(80002)").catch(() => {});
    lock.release();
  }
}
