import { createHash } from "node:crypto";
import type { ConfirmChannel, ConsumeMessage, GetMessage } from "amqplib";
type Delivery = ConsumeMessage | GetMessage;
import { pool } from "../../../packages/database/src/db.js";
import { event } from "../../../packages/database/src/jobs.js";
import {
  publishOn,
  openBroker,
} from "../../../packages/messaging/src/broker.js";
import { LabError, typedError } from "../../../packages/shared/src/errors.js";
import {
  claim,
  processJob,
  handoffFailure,
  finishDlq,
  finishHandoff,
} from "./processor.js";
import { crashMarker } from "./crash-markers.js";
import { retryPolicy } from "../../../packages/shared/src/retry-policy.js";

async function invalid(
  channel: ConfirmChannel,
  delivery: Delivery,
  worker: string,
  body: any,
  code: string,
) {
  const messageId =
    delivery.properties.messageId ||
    (typeof body?.message_id === "string"
      ? body.message_id
      : createHash("sha256").update(delivery.content).digest("hex"));
  const jobId =
    typeof body?.job_id === "string" ? body.job_id.slice(0, 200) : null;
  // Unknown payloads can contain secrets. Quarantine only bounded identifiers and a digest.
  const envelope = {
    message_id: messageId,
    job_id: jobId,
    invalid_message: true,
    error_code: code,
    run_id: typeof body?.run_id === "string" ? body.run_id.slice(0, 200) : null,
    body_sha256: createHash("sha256").update(delivery.content).digest("hex"),
  };
  const broker = await openBroker(),
    publisher = broker.channel;
  try {
    await publishOn(publisher, "summaries.dlq", envelope, messageId, {
      error_type: "PermanentError",
      error_code: code,
      reason: "INVALID_MESSAGE",
      attempt_count: 0,
    });
  } finally {
    await broker.connection.close().catch(() => {});
  }
  await pool.query(
    "INSERT INTO broker_events(message_id,job_id,worker_id,decision,error_code,error_type,detail) VALUES($1,$2,$3,'DLQ',$4,'PermanentError',$5)",
    [
      messageId,
      jobId,
      worker,
      code,
      { reason: "INVALID_MESSAGE", ...envelope },
    ],
  );
  if (envelope.run_id)
    await pool.query(
      "UPDATE workspace_runs SET error=$2 WHERE id=$1 AND case_id='INVALID_MESSAGE'",
      [
        envelope.run_id,
        {
          code,
          message:
            "Message thiếu job_id hoặc không đúng cấu trúc. Đã chuyển vào hàng đợi lỗi; không thử lại.",
          type: "PermanentError",
        },
      ],
    );
  console.log(
    JSON.stringify({
      processed_at: new Date().toISOString(),
      job_id: jobId,
      message_id: messageId,
      worker_id: worker,
      error_type: "PermanentError",
      error_code: code,
      decision: "DLQ",
      retry_count: 0,
    }),
  );
  channel.ack(delivery);
}
export async function handleDelivery(
  channel: ConfirmChannel,
  delivery: Delivery,
  worker: string,
) {
  let body: any;
  try {
    body = JSON.parse(delivery.content.toString());
  } catch {
    await invalid(channel, delivery, worker, null, "INVALID_JSON");
    return;
  }
  if (
    !body ||
    typeof body !== "object" ||
    Array.isArray(body) ||
    typeof body.job_id !== "string" ||
    !body.job_id.trim()
  ) {
    await invalid(channel, delivery, worker, body, "MISSING_JOB_ID");
    return;
  }
  if (
    body.execution_mode !== "QUEUE" ||
    typeof body.message_id !== "string" ||
    !body.message_id.trim() ||
    (delivery.properties.messageId &&
      delivery.properties.messageId !== body.message_id)
  ) {
    await invalid(channel, delivery, worker, body, "INVALID_MESSAGE");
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
    await invalid(
      channel,
      delivery,
      worker,
      body,
      stored ? "INVALID_MESSAGE" : "JOB_NOT_FOUND",
    );
    return;
  }
  const token = delivery.properties.headers?.retry_token;
  let state;
  try {
    state = await claim(
      body.job_id,
      worker,
      delivery.fields.redelivered,
      token,
    );
  } catch (error) {
    if (typedError(error).code !== "DB_DEADLOCK") throw error;
    // The failed claim transaction was rolled back. A new claim records the failed turn.
    state = await claim(
      body.job_id,
      worker,
      delivery.fields.redelivered,
      token,
    );
    if (state.kind === "claimed") {
      await handoffFailure(
        state.job,
        state.attempt,
        typedError(error),
        worker,
        state.owner,
      );
      channel.ack(delivery);
      return;
    }
  }
  while (state.kind === "busy") {
    await new Promise((resolve) => setTimeout(resolve, 250));
    state = await claim(
      body.job_id,
      worker,
      delivery.fields.redelivered,
      token,
    );
  }
  if (state.kind === "missing") {
    await invalid(channel, delivery, worker, body, "JOB_NOT_FOUND");
    return;
  }
  if (state.kind === "obsolete") {
    await event(body.job_id, worker, "STALE_DELIVERY_ACK", {
      message_id: body.message_id,
      decision: "ACK",
    });
    channel.ack(delivery);
    return;
  }
  if (state.kind === "closed") {
    await event(body.job_id, worker, "TERMINAL_DELIVERY_ACK", {
      message_id: body.message_id,
      decision: "ACK",
    });
    channel.ack(delivery);
    return;
  }
  if (state.kind === "handoff") {
    await finishHandoff(state.job, (state.job as any).handoff, worker);
    channel.ack(delivery);
    return;
  }
  if (state.kind === "exhausted") {
    const last = state.job.last_error as any;
    await finishDlq(
      state.job,
      new LabError(
        last?.code || "RETRY_EXHAUSTED",
        last?.message || "Đã hết lượt xử lý.",
        true,
      ),
      retryPolicy.maxAttempts,
      worker,
    );
    channel.ack(delivery);
    return;
  }
  if (state.kind === "duplicate") {
    await event(body.job_id, worker, "DUPLICATE_COMMITTED", {
      message_id: body.message_id,
      decision: "DUPLICATE",
      attempt_id: state.attempt.id,
    });
    channel.ack(delivery);
    await event(body.job_id, worker, "ACK_SENT", {
      message_id: body.message_id,
      decision: "ACK",
    });
    return;
  }
  const result = await processJob(
    state.job,
    state.attempt,
    state.owner,
    worker,
  );
  if (!result.ok && result.error.code === "LEASE_LOST") {
    await event(body.job_id, worker, "LEASE_LOST_ACK", {
      message_id: body.message_id,
      decision: "ACK",
      attempt_id: state.attempt.id,
    });
  } else if (!result.ok)
    await handoffFailure(
      state.job,
      state.attempt,
      result.error,
      worker,
      state.owner,
    );
  else await crashMarker(state.job, "after_commit_before_ack", worker);
  channel.ack(delivery);
  await event(body.job_id, worker, "ACK_SENT", {
    message_id: body.message_id,
    decision: "ACK",
    attempt_id: state.attempt.id,
  });
}
