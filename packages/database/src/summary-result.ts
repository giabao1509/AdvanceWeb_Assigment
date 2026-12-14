import { randomUUID } from "node:crypto";
import { pool, transaction } from "./db.js";
import { hashBody, type SummaryEvent } from "../../events/src/contract.js";
import { marker } from "../../events/src/runtime.js";
import { LabError } from "../../shared/src/errors.js";
export async function commitSummaryResult(
  jobId: string,
  result: { content: string; provider: string; model: string; source: string },
  owner?: string,
  attemptId?: number,
) {
  const event = await transaction(async (c) => {
    const job = (
      await c.query("SELECT * FROM jobs WHERE id=$1 FOR UPDATE", [jobId])
    ).rows[0];
    if (!job)
      throw new LabError("JOB_NOT_FOUND", "Không tìm thấy job.", false, 404);
    const existing = (
      await c.query("SELECT event_id FROM outbox_events WHERE job_id=$1", [
        jobId,
      ])
    ).rows[0];
    if (existing) return existing.event_id as string;
    if (job.status !== "QUEUED" || (owner && job.lease_owner !== owner))
      throw new LabError("LEASE_LOST", "Job ownership changed.", true, 503);
    const video = (
      await c.query("SELECT * FROM videos WHERE id=$1", [job.video_id])
    ).rows[0];
    await c.query(
      "INSERT INTO summaries(id,job_id,video_id,version,content,language,provider,model,transcript_source) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT(job_id) DO NOTHING",
      [
        randomUUID(),
        job.id,
        job.video_id,
        job.version,
        result.content,
        job.options.language,
        result.provider,
        result.model,
        result.source,
      ],
    );
    const summary = (
      await c.query("SELECT * FROM summaries WHERE job_id=$1", [jobId])
    ).rows[0];
    await c.query(
      "UPDATE jobs SET status='DONE',stage='DONE',lease_owner=NULL,lease_until=NULL,last_error=NULL,terminal_reason=NULL,retry_at=NULL,retry_token=NULL,handoff=NULL,updated_at=now() WHERE id=$1",
      [jobId],
    );
    await marker(pool, "after_job_update_before_outbox", {
      job_id: jobId,
      worker_id: owner?.split(":")[0],
      transaction: {
        state: "uncommitted",
        writes: ["summary_inserted", "job_done"],
        summary_id: summary.id,
        outbox_written: false,
      },
    });
    const payload: SummaryEvent = {
      event_id: randomUUID(),
      type: "summary.completed",
      schema_version: 1,
      occurred_at: new Date().toISOString(),
      data: {
        job_id: jobId,
        video_id: job.video_id,
        version: job.version,
        summary: summary.content,
        language: summary.language,
        title: video.title || "",
        video_url: video.canonical_url,
        thumbnail_url: video.thumbnail_url,
      },
    };
    const raw = Buffer.from(JSON.stringify(payload));
    await c.query(
      "INSERT INTO outbox_events(event_id,job_id,raw_body,body_hash) VALUES($1,$2,$3,$4)",
      [payload.event_id, jobId, raw, hashBody(raw)],
    );
    if (attemptId)
      await c.query(
        "UPDATE processing_attempts SET result='SUCCEEDED',finished_at=now() WHERE id=$1",
        [attemptId],
      );
    await c.query("DELETE FROM job_credentials WHERE job_id=$1", [jobId]);
    return payload.event_id;
  });
  await marker(pool, "after_sender_commit_before_response", {
    job_id: jobId,
    event_id: event,
    worker_id: owner?.split(":")[0],
    transaction: {
      state: "committed",
      writes: ["summary_inserted", "job_done", "outbox_inserted"],
    },
  });
  return event;
}
