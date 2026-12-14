import { randomUUID } from "node:crypto";
import { pool, transaction } from "./db.js";
import {
  sign,
  backoff,
  classify,
  retryAfter,
} from "../../events/src/contract.js";
import { marker, heartbeat, sleep } from "../../events/src/runtime.js";
import { LabError } from "../../shared/src/errors.js";
export async function replayEvent(id: string, reason: string) {
  return transaction(async (c) => {
    const e = (
      await c.query(
        "SELECT * FROM outbox_events WHERE event_id=$1 FOR UPDATE",
        [id],
      )
    ).rows[0];
    if (!e)
      throw new LabError(
        "EVENT_NOT_FOUND",
        "Không tìm thấy sự kiện.",
        false,
        404,
      );
    if (e.status !== "DEAD")
      throw new LabError(
        "REPLAY_NOT_ALLOWED",
        "Chỉ gửi lại sự kiện đã dừng (DEAD).",
        false,
        409,
      );
    await c.query(
      "UPDATE outbox_events SET status='PENDING',replay_round=replay_round+1,next_attempt_at=now(),delivered_at=NULL WHERE event_id=$1",
      [id],
    );
    await c.query(
      "INSERT INTO webhook_replays(event_id,round,reason) VALUES($1,$2,$3)",
      [id, e.replay_round + 1, reason.slice(0, 500)],
    );
    return { event_id: id, round: e.replay_round + 1 };
  });
}
async function finish(
  attempt: any,
  outcome: string,
  status: number | null,
  error: string | null,
  delay = 0,
) {
  await transaction(async (c) => {
    const e = (
      await c.query(
        "SELECT * FROM outbox_events WHERE event_id=$1 FOR UPDATE",
        [attempt.event_id],
      )
    ).rows[0];
    const current = (
      await c.query(
        "SELECT outcome FROM webhook_delivery_attempts WHERE attempt_id=$1 FOR UPDATE",
        [attempt.attempt_id],
      )
    ).rows[0];
    if (!e || current?.outcome !== "STARTED") return;
    const terminal = outcome === "REJECTED" || attempt.attempt_no >= 4;
    const state =
      outcome === "ACKNOWLEDGED" ? "DELIVERED" : terminal ? "DEAD" : "PENDING";
    const wait = Math.max(backoff[attempt.attempt_no - 1] || 0, delay);
    await c.query(
      "UPDATE webhook_delivery_attempts SET outcome=$2,http_status=$3,error_code=$4,finished_at=now() WHERE attempt_id=$1",
      [attempt.attempt_id, outcome, status, error],
    );
    await c.query(
      "UPDATE outbox_events SET status=$2,next_attempt_at=CASE WHEN $2='PENDING' THEN now()+$3*interval '1 millisecond' ELSE NULL END,delivered_at=CASE WHEN $2='DELIVERED' THEN now() ELSE NULL END WHERE event_id=$1",
      [e.event_id, state, wait],
    );
  });
}
export async function recoverAttempts() {
  const pending = (
    await pool.query(
      "SELECT * FROM webhook_delivery_attempts WHERE outcome='STARTED' ORDER BY started_at",
    )
  ).rows;
  for (const a of pending) await finish(a, "UNKNOWN", null, "PROCESS_RESTART");
}
export async function deliverOne() {
  if (
    (
      await pool.query(
        "SELECT 1 FROM runtime_controls WHERE name='relay_paused'",
      )
    ).rowCount
  )
    return false;
  const a = await transaction(async (c) => {
    const e = (
      await c.query(
        "SELECT * FROM outbox_events WHERE status='PENDING' AND next_attempt_at<=now() AND event_id<>coalesce((SELECT value->>'event_id' FROM runtime_controls WHERE name='skip_event'),'') AND NOT EXISTS(SELECT 1 FROM webhook_delivery_attempts a WHERE a.event_id=outbox_events.event_id AND a.outcome='STARTED') ORDER BY next_attempt_at,event_id LIMIT 1 FOR UPDATE SKIP LOCKED",
      )
    ).rows[0];
    if (!e) return null;
    const count = Number(
      (
        await c.query(
          "SELECT count(*) FROM webhook_delivery_attempts WHERE event_id=$1 AND round=$2",
          [e.event_id, e.replay_round],
        )
      ).rows[0].count,
    );
    if (count >= 4) {
      await c.query(
        "UPDATE outbox_events SET status='DEAD',next_attempt_at=NULL WHERE event_id=$1",
        [e.event_id],
      );
      return null;
    }
    const id = randomUUID(),
      timestamp = String(Math.floor(Date.now() / 1000));
    const row = (
      await c.query(
        "INSERT INTO webhook_delivery_attempts(attempt_id,event_id,round,attempt_no,request_timestamp) VALUES($1,$2,$3,$4,$5) RETURNING *",
        [id, e.event_id, e.replay_round, count + 1, timestamp],
      )
    ).rows[0];
    return { ...row, raw_body: e.raw_body };
  });
  if (!a) return false;
  const secret = process.env.WEBHOOK_SECRET;
  if (!secret) throw new Error("WEBHOOK_SECRET is required");
  let outcome: string = "RETRYABLE",
    status: number | null = null,
    error: string | null = null,
    delay = 0;
  try {
    const response = await fetch(
      process.env.WEBHOOK_ENDPOINT ||
        "http://127.0.0.1:3012/webhooks/summaries",
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-webhook-timestamp": a.request_timestamp,
          "x-webhook-signature": sign(a.raw_body, a.request_timestamp, secret),
          "x-delivery-attempt": a.attempt_id,
        },
        body: new Uint8Array(a.raw_body),
        redirect: "manual",
        signal: AbortSignal.timeout(2000),
      },
    );
    status = response.status;
    outcome = classify(status);
    if (status === 429) delay = retryAfter(response.headers.get("retry-after"));
    await response.body?.cancel();
  } catch (e) {
    error =
      (e as Error).name === "TimeoutError" ? "TIMEOUT" : "CONNECTION_ERROR";
  }
  if (outcome === "ACKNOWLEDGED")
    await marker(pool, "after_http_2xx_before_delivery_commit", {
      event_id: a.event_id,
      attempt_id: a.attempt_id,
      http_status: status,
      job_id: JSON.parse(a.raw_body.toString("utf8")).data.job_id,
    });
  await finish(a, outcome, status, error, delay);
  return true;
}
export async function runRelay() {
  if (!process.env.WEBHOOK_SECRET)
    throw new Error("WEBHOOK_SECRET is required");
  const lock = await pool.connect();
  if (
    !(await lock.query("SELECT pg_try_advisory_lock(90009) AS ok")).rows[0].ok
  ) {
    lock.release();
    throw new Error("Another webhook relay is already running");
  }
  // Fail closed if the lock session is lost: a second relay must never overlap this one.
  lock.on("error", () => process.exit(1));
  try {
    await recoverAttempts();
    for (;;) {
      await heartbeat(pool, "webhook-relay");
      await deliverOne();
      await sleep(200);
    }
  } finally {
    await lock.query("SELECT pg_advisory_unlock(90009)").catch(() => {});
    lock.release();
  }
}
