import amqp, { type ConfirmChannel } from "amqplib";
import { config } from "../../shared/src/config.js";
import type { Job } from "../../shared/src/types.js";
import { LabError } from "../../shared/src/errors.js";
export const exchange = "summaries.exchange";
export const queues = [
  "summaries",
  "summaries.dlq",
  "summaries.retry",
  "summaries.retry.3s",
  "summaries.retry.9s",
  "summaries.retry.youtube",
];
export async function openBroker() {
  const connection = await amqp.connect(config.rabbitUrl, {
    timeout: 5000,
    heartbeat: 5,
  });
  connection.on("error", () =>
    console.error(JSON.stringify({ event: "BROKER_CONNECTION_ERROR" })),
  );
  const channel = await connection.createConfirmChannel();
  channel.on("error", () =>
    console.error(JSON.stringify({ event: "BROKER_CHANNEL_ERROR" })),
  );
  await channel.assertExchange(exchange, "direct", { durable: true });
  for (const q of queues) {
    const ttl = (
      {
        "summaries.retry": 1000,
        "summaries.retry.3s": 3000,
        "summaries.retry.9s": 9000,
      } as Record<string, number>
    )[q];
    await channel.assertQueue(q, {
      durable: true,
      ...(ttl || q === "summaries.retry.youtube"
        ? {
            arguments: {
              ...(ttl ? { "x-message-ttl": ttl } : {}),
              "x-dead-letter-exchange": exchange,
              "x-dead-letter-routing-key": "summaries",
            },
          }
        : {}),
    });
    await channel.bindQueue(q, exchange, q);
  }
  return { connection, channel };
}
export function messageFor(job: Job) {
  return {
    message_id: job.message_id,
    job_id: job.id,
    video_id: job.video_id,
    version: job.version,
    execution_mode: job.execution_mode,
    correlation_id: job.correlation_id,
    created_at: new Date().toISOString(),
    options: job.options,
  };
}
export async function publishOn(
  channel: ConfirmChannel,
  route: string,
  body: unknown,
  messageId: string,
  headers = {},
  delayMs?: number,
) {
  // Dedicated channel: mandatory returns cannot be attributed to a concurrent publish.
  await new Promise<void>((resolve, reject) => {
    let returned = false;
    const cleanup = () => {
      clearTimeout(timer);
      channel.off("return", onReturn);
      channel.off("close", onClose);
    };
    const finish = (error?: Error | null) => {
      cleanup();
      error ? reject(error) : resolve();
    };
    const onReturn = () => {
      returned = true;
    };
    const onClose = () => finish(new Error("Publisher channel closed"));
    const timer = setTimeout(
      () => finish(new Error("Publisher confirm timeout")),
      5000,
    );
    channel.on("return", onReturn);
    channel.once("close", onClose);
    try {
      channel.publish(
        exchange,
        route,
        Buffer.from(JSON.stringify(body)),
        {
          persistent: true,
          mandatory: true,
          contentType: "application/json",
          type: "SummarizeVideo",
          messageId,
          headers,
          ...(delayMs ? { expiration: String(Math.ceil(delayMs)) } : {}),
        },
        (err) =>
          finish(err || (returned ? new Error("Unroutable message") : null)),
      );
    } catch (e) {
      finish(e as Error);
    }
  });
}
export async function publish(
  job: Job,
  route = "summaries",
  headers = {},
  delayMs?: number,
) {
  let broker: Awaited<ReturnType<typeof openBroker>> | undefined;
  try {
    broker = await openBroker();
    await publishOn(
      broker.channel,
      route,
      messageFor(job),
      job.message_id!,
      headers,
      delayMs,
    );
  } catch {
    throw new LabError(
      "PUBLISH_UNCONFIRMED",
      "Broker chưa xác nhận nhận message. Job có thể đã được lưu; kiểm tra Job ID trước khi gửi yêu cầu mới.",
      true,
      503,
    );
  } finally {
    if (broker) await broker.connection.close().catch(() => {});
  }
}
export async function queueSnapshot() {
  const broker = await openBroker();
  try {
    return await Promise.all(
      queues.map(async (name) => ({
        name,
        ...(await broker.channel.checkQueue(name)),
      })),
    );
  } finally {
    await broker.connection.close();
  }
}
