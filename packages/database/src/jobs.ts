import { randomUUID } from "node:crypto";
import { pool, transaction } from "./db.js";
import type { Job, Mode, Options } from "../../shared/src/types.js";
import { LabError } from "../../shared/src/errors.js";
import { serverLlm, type LlmConfig } from "../../shared/src/providers.js";
import { sealCredential } from "../../shared/src/crypto.js";
export async function createJob(
  videoId: string,
  executionMode: Mode,
  provider: "mock" | "real",
  options: Options,
  runId?: string,
  testConfig = {},
  credential?: { config: LlmConfig; apiKey: string } | null,
) {
  if (provider !== "real")
    throw new LabError(
      "REAL_PROVIDER_REQUIRED",
      "Job mới phải dùng provider thật.",
      false,
      400,
    );
  return transaction(async (c) => {
    const video = (
      await c.query(
        "UPDATE videos SET latest_version=latest_version+1 WHERE id=$1 RETURNING latest_version",
        [videoId],
      )
    ).rows[0];
    if (!video)
      throw new LabError(
        "VIDEO_NOT_FOUND",
        "Không tìm thấy video.",
        false,
        404,
      );
    const job = (
      await c.query<Job>(
        `INSERT INTO jobs(id,message_id,video_id,version,execution_mode,provider_mode,options,correlation_id,test_run_id,test_config,llm_config)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING *`,
        [
          randomUUID(),
          executionMode === "SYNC" ? null : randomUUID(),
          videoId,
          video.latest_version,
          executionMode,
          provider,
          options,
          randomUUID(),
          runId || null,
          testConfig,
          provider === "real" ? credential?.config || serverLlm() : {},
        ],
      )
    ).rows[0];
    if (credential) {
      const encrypted = sealCredential(credential.apiKey, job.id);
      await c.query(
        "INSERT INTO job_credentials(job_id,ciphertext,iv,tag) VALUES($1,$2,$3,$4)",
        [job.id, encrypted.ciphertext, encrypted.iv, encrypted.tag],
      );
    }
    return job;
  });
}
export async function getJob(id: string) {
  const row = (
    await pool.query(
      `SELECT j.*, j.id AS job_id, j.version AS summary_version, row_to_json(s) AS summary
    FROM jobs j LEFT JOIN summaries s ON s.job_id=j.id WHERE j.id=$1`,
      [id],
    )
  ).rows[0];
  if (!row)
    throw new LabError("JOB_NOT_FOUND", "Không tìm thấy Job ID.", false, 404);
  const { test_config, lease_owner, lease_until, ...publicRow } = row;
  return publicRow;
}
export async function event(
  jobId: string | null,
  worker: string,
  name: string,
  detail = {},
) {
  await pool.query(
    "INSERT INTO process_events(job_id,worker_id,event,detail) VALUES($1,$2,$3,$4)",
    [jobId, worker, name, detail],
  );
  console.log(
    JSON.stringify({
      event: name,
      job_id: jobId,
      worker_id: worker,
      processed_at: new Date().toISOString(),
      pid: process.pid,
      ...detail,
    }),
  );
}
