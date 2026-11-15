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
export async function claim(
  jobId: string,
  worker: string,
  redelivered: boolean,
) {
  return transaction(async (c) => {
    const job = (
      await c.query<Job>("SELECT * FROM jobs WHERE id=$1 FOR UPDATE", [jobId])
    ).rows[0];
    if (!job) return { kind: "missing" as const };
    if (
      job.lease_until &&
      new Date(job.lease_until).getTime() > Date.now() &&
      job.status === "QUEUED"
    )
      return { kind: "busy" as const };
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
    if (!terminal && ["V2", "V3"].includes(job.execution_mode) && used >= 4)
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
      const transcript = await getTranscript(job);
      source = transcript.source;
      await stage(job, "SUMMARIZING");
      await beforeRealProvider(job);
      await crashMarker(job, "before_llm_call", worker);
      result = await realGenerate(job, transcript, attempt.id);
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
    await transaction(async (c) => {
      const lock = (
        await c.query("SELECT lease_owner FROM jobs WHERE id=$1 FOR UPDATE", [
          job.id,
        ])
      ).rows[0];
      if (lock.lease_owner !== owner) throw new Error("Lease lost");
      await c.query(
        `INSERT INTO summaries(id,job_id,video_id,version,content,language,provider,model,transcript_source) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT(job_id) DO NOTHING`,
        [
          randomUUID(),
          job.id,
          job.video_id,
          job.version,
          result.content,
          job.options.language,
          result.provider,
          result.model,
          source,
        ],
      );
      await c.query(
        "UPDATE jobs SET status='DONE',stage='DONE',lease_owner=NULL,lease_until=NULL,last_error=NULL,updated_at=now() WHERE id=$1",
        [job.id],
      );
      await c.query(
        "UPDATE processing_attempts SET result='SUCCEEDED',finished_at=now() WHERE id=$1",
        [attempt.id],
      );
      await c.query("DELETE FROM job_credentials WHERE job_id=$1", [job.id]);
    });
    await event(job.id, worker, "SUMMARY_COMMITTED", {
      attempt_id: attempt.id,
    });
    return { ok: true as const };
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
      "UPDATE jobs SET status='DEAD_LETTERED',stage='DEAD_LETTERED',last_error=$2,lease_owner=NULL,lease_until=NULL,updated_at=now() WHERE id=$1",
      [job.id, errorRecord(error)],
    );
  });
}
export async function handoffFailure(
  job: Job,
  attempt: { id: number },
  error: LabError,
  worker: string,
) {
  const count = Number(
    (
      await pool.query(
        "SELECT count(*) FROM processing_attempts WHERE job_id=$1 AND replay_generation=$2 AND result IS DISTINCT FROM 'DUPLICATE'",
        [job.id, job.replay_generation],
      )
    ).rows[0].count,
  );
  const retry =
    error.transient && ["V2", "V3"].includes(job.execution_mode) && count < 4;
  await pool.query(
    "UPDATE processing_attempts SET result=$2,error_type=$3,error_code=$4,finished_at=now() WHERE id=$1",
    [
      attempt.id,
      error.transient ? "TRANSIENT_ERROR" : "PERMANENT_ERROR",
      error.name,
      error.code,
    ],
  );
  if (retry) {
    await pool.query(
      "UPDATE jobs SET stage='RETRY_WAIT',last_error=$2 WHERE id=$1",
      [job.id, errorRecord(error)],
    );
    const delayMs = error.retryAfterMs || [1000, 3000, 9000][count - 1];
    const route = error.retryAfterMs
      ? "summaries.retry.youtube"
      : ["summaries.retry", "summaries.retry.3s", "summaries.retry.9s"][
          count - 1
        ];
    await publish(
      job,
      route,
      {
        ...errorRecord(error),
        attempt_count: count,
        correlation_id: job.correlation_id,
        replay_generation: job.replay_generation,
      },
      error.retryAfterMs,
    );
    await event(job.id, worker, "RETRY_CONFIRMED", {
      delay_ms: delayMs,
      queue: route,
      attempt_id: attempt.id,
    });
    await pool.query(
      "UPDATE jobs SET lease_owner=NULL,lease_until=NULL WHERE id=$1",
      [job.id],
    );
  } else {
    // Pending stage permits redelivery to finish a failed DB/broker handoff. It is not an outbox.
    await pool.query(
      "UPDATE jobs SET status='DEAD_LETTERED',stage='DLQ_PENDING',last_error=$2,lease_owner=NULL,lease_until=NULL,updated_at=now() WHERE id=$1",
      [job.id, errorRecord(error)],
    );
    await finishDlq(job, error, count, worker);
  }
}
export async function finishDlq(
  job: Job,
  error: LabError,
  count: number,
  worker: string,
) {
  await publish(job, "summaries.dlq", {
    error_type: error.name,
    error_code: error.code,
    attempt_count: count,
    correlation_id: job.correlation_id,
    replay_generation: job.replay_generation,
  });
  await pool.query(
    "UPDATE jobs SET stage='DEAD_LETTERED',updated_at=now() WHERE id=$1",
    [job.id],
  );
  await event(job.id, worker, "DLQ_CONFIRMED", {
    error_code: error.code,
    attempt_count: count,
  });
}
