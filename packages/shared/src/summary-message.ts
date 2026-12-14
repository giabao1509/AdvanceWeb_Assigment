import type { Job } from "./types.js";
export function summaryMessage(job: Job) {
  return {
    message_id: job.message_id,
    job_id: job.id,
    video_id: job.video_id,
    version: job.version,
    execution_mode: job.execution_mode,
    correlation_id: job.correlation_id,
    created_at: job.created_at
      ? new Date(job.created_at).toISOString()
      : new Date().toISOString(),
    options: job.options,
  };
}
