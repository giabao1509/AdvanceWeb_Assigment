import { pool } from "../../../packages/database/src/db.js";
import { event } from "../../../packages/database/src/jobs.js";
import { config } from "../../../packages/shared/src/config.js";
import type { Job } from "../../../packages/shared/src/types.js";
export async function crashMarker(job: Job, marker: string, worker: string) {
  if (
    !config.testEnabled ||
    job.execution_mode !== "QUEUE" ||
    job.provider_mode !== "real" ||
    job.test_config.lab_run !== true ||
    !job.test_run_id ||
    job.test_config.crash_marker !== marker
  )
    return;
  if (
    (
      await pool.query(
        "SELECT id FROM process_events WHERE job_id=$1 AND event='CRASH_MARKER' AND detail->>'marker'=$2",
        [job.id, marker],
      )
    ).rowCount
  )
    return;
  await event(job.id, worker, "CRASH_MARKER", { marker, pid: process.pid });
  // The driver kills the actual container. No exception simulates a crash.
  for (;;) {
    const row = (
      await pool.query(
        "SELECT test_config->>'pause_release' AS released FROM jobs WHERE id=$1",
        [job.id],
      )
    ).rows[0];
    if (row?.released === "true") return;
    await new Promise<void>((resolve) => setTimeout(resolve, 500));
  }
}
