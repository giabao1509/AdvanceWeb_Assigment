import { randomUUID } from "node:crypto";
import { pool, transaction } from "../../../packages/database/src/db.js";
import { event } from "../../../packages/database/src/jobs.js";
import type { Job } from "../../../packages/shared/src/types.js";
import {
  typedError,
  errorRecord,
  LabError,
} from "../../../packages/shared/src/errors.js";
import { publish } from "../../../packages/messaging/src/broker.js";
import { labInputCheck, beforeRealProvider } from "./lab-controls.js";
import { getTranscript, stage } from "./transcripts/youtube.js";
import { realGenerate } from "./summarizers/openai.js";
import { crashMarker } from "./crash-markers.js";
import {
  retryPolicy,
  retryStep,
} from "../../../packages/shared/src/retry-policy.js";
import { commitSummaryResult } from "../../../packages/database/src/summary-result.js";
import { recordReplayAfter } from "../../../packages/database/src/job-snapshot.js";
export async function claim(
  jobId: string,
  worker: string,
  redelivered: boolean,
  retryToken?: string,
) {
  return transaction(async (c) => {
    const job = (
      await c.query<Job>("SELECT * FROM jobs WHERE id=$1 FOR UPDATE", [jobId])
    ).rows[0];
    if (!job) return { kind: "missing" as const };
    if (job.status === "DEAD_LETTERED" || job.status === "FAILED")
      return { kind: "closed" as const, job };
    if (
      job.status === "QUEUED" &&
      (job as any).retry_token &&
      (job as any).retry_token !== retryToken
    )
      return { kind: "obsolete" as const, job };
    if (
      job.lease_until &&
      new Date(job.lease_until).getTime() > Date.now() &&
      job.status === "QUEUED"
    )
      return { kind: "busy" as const };
    if ((job as any).handoff) return { kind: "handoff" as const, job };
    await c.query(
      "UPDATE processing_attempts SET result='CRASHED',finished_at=now(),error_type='ProcessCrash',error_code='LEASE_EXPIRED' WHERE job_id=$1 AND finished_at IS NULL",
      [jobId],
    );
    const n = Number(
      (
        await c.query(
          "SELECT coalesce(max(attempt_no),0)+1 AS n FROM processing_attempts WHERE job_id=$1",
          [jobId],
        )
      ).rows[0].n,
    );
    const terminal = job.status !== "QUEUED";
    const used = Number(
      (
        await c.query(
          "SELECT count(*) FROM processing_attempts WHERE job_id=$1 AND replay_generation=$2 AND result IS DISTINCT FROM 'DUPLICATE'",
          [job.id, job.replay_generation],
        )
      ).rows[0].count,
    );
    if (
      !terminal &&
      job.execution_mode === "QUEUE" &&
      used >= retryPolicy.maxAttempts
    )
      return { kind: "exhausted" as const, job };
    const attempt = (
      await c.query(
        `INSERT INTO processing_attempts(job_id,message_id,attempt_no,replay_generation,worker_id,redelivered,result,finished_at) VALUES($1,$2,$3,$4,$5,$6,$7,CASE WHEN $7::text IS NULL THEN NULL ELSE now() END) RETURNING *`,
        [
          jobId,
          job.message_id,
          n,
          job.replay_generation,
          worker,
          redelivered,
          terminal ? "DUPLICATE" : null,
        ],
      )
    ).rows[0];
    if (terminal) return { kind: "duplicate" as const, job, attempt };
    const owner = `${worker}:${randomUUID()}`;
    await c.query(
      "UPDATE jobs SET lease_owner=$2,lease_until=now()+interval '8 seconds',updated_at=now() WHERE id=$1",
      [jobId, owner],
    );
    return { kind: "claimed" as const, job, attempt, owner };
  });
}
export async function processJob(
  job: Job,
  attempt: { id: number },
  owner: string,
  worker: string,
) {
  const heartbeat = setInterval(() => {
    void pool
      .query(
        "UPDATE jobs SET lease_until=now()+interval '8 seconds' WHERE id=$1 AND lease_owner=$2",
        [job.id, owner],
      )
      .catch(() => {});
  }, 1000);
  try {
    let result: { content: string; provider: string; model: string };
    let source = "";
    try {
      if (job.provider_mode !== "real")
        throw new LabError(
          "LEGACY_MOCK_JOB",
          "Job mock cũ chỉ được giữ làm lịch sử; không tự chuyển sang API có phí.",
        );
      await labInputCheck(job);
      const prepared = (
        await pool.query("SELECT * FROM summary_preparations WHERE job_id=$1", [
          job.id,
        ])
      ).rows[0];
      if (prepared) {
        result = {
          content: prepared.content,
          provider: prepared.provider,
          model: prepared.model,
        };
        source = prepared.source;
        await event(job.id, worker, "LLM_RESULT_REUSED", {
          attempt_id: attempt.id,
        });
      } else {
        const transcript = await getTranscript(job);
        source = transcript.source;
        await stage(job, "SUMMARIZING");
        await beforeRealProvider(job);
        await crashMarker(job, "before_llm_call", worker);
        result = await realGenerate(job, transcript, attempt.id);
        await transaction(async (c) => {
          const current = (
            await c.query(
              "SELECT lease_owner FROM jobs WHERE id=$1 FOR UPDATE",
              [job.id],
            )
          ).rows[0];
          if (current?.lease_owner !== owner)
            throw new LabError(
              "LEASE_LOST",
              "Job ownership changed.",
              true,
              503,
            );
          await c.query(
            "INSERT INTO summary_preparations(job_id,content,provider,model,source) VALUES($1,$2,$3,$4,$5) ON CONFLICT(job_id) DO NOTHING",
            [job.id, result.content, result.provider, result.model, source],
          );
        });
      }
    } catch (e) {
      const err = e as {
        name?: string;
        code?: string;
        status?: number;
        cause?: { code?: string };
      };
      const safeCode = (v: unknown) =>
        typeof v === "string" && /^[A-Za-z0-9_]{1,80}$/.test(v) ? v : null;
      await event(job.id, worker, "PROCESSING_ERROR", {
        name: safeCode(err.name),
        code: safeCode(err.code),
        cause_code: safeCode(err.cause?.code),
        status: Number.isInteger(err.status) ? err.status : null,
      }).catch(() => {});
      return { ok: false as const, error: typedError(e) };
    }
    await crashMarker(job, "after_llm_before_commit", worker);
    clearInterval(heartbeat);
    await commitSummaryResult(job.id, { ...result, source }, owner, attempt.id);
    await event(job.id, worker, "SUMMARY_COMMITTED", {
      attempt_id: attempt.id,
    }).catch(() => {});
    await recordReplayAfter(job.id).catch(() => {});
    return { ok: true as const };
  } catch (error) {
    return { ok: false as const, error: typedError(error) };
  } finally {
    clearInterval(heartbeat);
  }
}
export async function terminalFailure(
  job: Job,
  attempt: { id: number },
  error: ReturnType<typeof typedError>,
) {
  await transaction(async (c) => {
    await c.query(
      "UPDATE processing_attempts SET result=$2,error_type=$3,error_code=$4,finished_at=now() WHERE id=$1",
      [
        attempt.id,
        error.transient ? "TRANSIENT_ERROR" : "PERMANENT_ERROR",
        error.name,
        error.code,
      ],
    );
    await c.query(
      "UPDATE jobs SET status='FAILED',stage='FAILED',last_error=$2,terminal_reason='SYNC_FAILURE',lease_owner=NULL,lease_until=NULL,updated_at=now() WHERE id=$1",
      [job.id, errorRecord(error)],
    );
  });
}
export async function handoffFailure(
  job: Job,
  attempt: { id: number },
  error: LabError,
  worker: string,
  owner?: string,
) {
  const handoff = await transaction(async (c) => {
    const current = (
      await c.query(
        "SELECT status,lease_owner FROM jobs WHERE id=$1 FOR UPDATE",
        [job.id],
      )
    ).rows[0];
    if (
      !current ||
      current.status !== "QUEUED" ||
      (owner && current.lease_owner !== owner)
    )
      return null;
    const count = Number(
      (
        await c.query(
          "SELECT count(*) FROM processing_attempts WHERE job_id=$1 AND replay_generation=$2 AND result IS DISTINCT FROM 'DUPLICATE'",
          [job.id, job.replay_generation],
        )
      ).rows[0].count,
    );
    const step =
      error.transient && job.execution_mode === "QUEUE"
        ? retryStep(count)
        : null;
    await c.query(
      "UPDATE processing_attempts SET result=$2,error_type=$3,error_code=$4,finished_at=now() WHERE id=$1",
      [
        attempt.id,
        error.transient ? "TRANSIENT_ERROR" : "PERMANENT_ERROR",
        error.name,
        error.code,
      ],
    );
    const h = {
      route: step?.route || "summaries.dlq",
      delay_ms: step?.delayMs || 0,
      attempt_count: count,
      attempt_id: attempt.id,
      error: errorRecord(error),
      token: randomUUID(),
      reason: step
        ? null
        : error.transient
          ? "RETRIES_EXHAUSTED"
          : "PERMANENT_ERROR",
    };
    await c.query(
      "UPDATE jobs SET stage=$2,last_error=$3,handoff=$4,terminal_reason=$5,updated_at=now() WHERE id=$1",
      [
        job.id,
        step ? "RETRY_PENDING" : "DLQ_PENDING",
        errorRecord(error),
        h,
        h.reason,
      ],
    );
    return h;
  });
  if (!handoff) {
    await event(job.id, worker, "LEASE_LOST_ACK", {
      message_id: job.message_id,
      decision: "ACK",
      attempt_id: attempt.id,
    });
    return;
  }
  await finishHandoff(job, handoff, worker);
}
export async function finishHandoff(job: Job, h: any, worker: string) {
  const retry = h.route !== "summaries.dlq";
  await publish(job, h.route, {
    ...h.error,
    error_type: h.error.type,
    error_code: h.error.code,
    attempt_count: h.attempt_count,
    replay_generation: job.replay_generation,
    correlation_id: job.correlation_id,
    retry_token: h.token,
    reason: h.reason,
  });
  await pool.query(
    "UPDATE jobs SET status=$2,stage=$3,handoff=NULL,retry_token=$4,retry_at=CASE WHEN $5>0 THEN now()+$5*interval '1 millisecond' ELSE NULL END,lease_owner=NULL,lease_until=NULL,updated_at=now() WHERE id=$1",
    [
      job.id,
      retry ? "QUEUED" : "DEAD_LETTERED",
      retry ? "RETRY_WAIT" : "DEAD_LETTERED",
      retry ? h.token : null,
      h.delay_ms,
    ],
  );
  await event(job.id, worker, retry ? "RETRY_CONFIRMED" : "DLQ_CONFIRMED", {
    message_id: job.message_id,
    error_code: h.error.code,
    error_type: h.error.type,
    attempt_count: h.attempt_count,
    retry_count: Math.max(0, h.attempt_count - 1),
    decision: retry ? "RETRY" : "DLQ",
    reason: h.reason,
    delay_ms: h.delay_ms,
    queue: h.route,
    attempt_id: h.attempt_id,
    retry_after_reported_ms: h.error.retry_after_ms,
  });
  if (!retry) await recordReplayAfter(job.id).catch(() => {});
}
export async function finishDlq(
  job: Job,
  error: LabError,
  count: number,
  worker: string,
) {
  const h = {
    route: "summaries.dlq",
    delay_ms: 0,
    attempt_count: count,
    error: errorRecord(error),
    token: randomUUID(),
    reason: error.transient ? "RETRIES_EXHAUSTED" : "PERMANENT_ERROR",
  };
  await pool.query(
    "UPDATE jobs SET stage='DLQ_PENDING',handoff=$2,last_error=$3,terminal_reason=$4 WHERE id=$1",
    [job.id, h, errorRecord(error), h.reason],
  );
  await finishHandoff(job, h, worker);
}
