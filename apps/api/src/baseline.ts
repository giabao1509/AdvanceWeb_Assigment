import { randomUUID } from "node:crypto";
import { pool, transaction } from "../../../packages/database/src/db.js";
import type { Job } from "../../../packages/shared/src/types.js";
import { config } from "../../../packages/shared/src/config.js";
import {
  LabError,
  typedError,
  errorRecord,
} from "../../../packages/shared/src/errors.js";
export async function mockGenerate(job: Job) {
  const video = (
    await pool.query(
      "SELECT has_audio,has_transcript FROM videos WHERE id=$1",
      [job.video_id],
    )
  ).rows[0];
  if (video?.has_audio === false)
    throw new LabError("NO_AUDIO", "Video fixture không có audio.");
  if (video?.has_transcript === false)
    throw new LabError(
      "NO_TRANSCRIPT",
      "Video không có phụ đề/transcript khả dụng. Hãy chọn video có phụ đề; hệ thống không tự thử lại.",
    );
  const response = await fetch(`${config.mockUrl}/generate`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-lab-token": config.testToken,
    },
    body: JSON.stringify({
      job_id: job.id,
      test_run_id: job.test_run_id,
      version: job.version,
      language: job.options.language,
    }),
    signal: AbortSignal.timeout(20000),
  });
  if (!response.ok)
    throw new LabError(
      `MOCK_${response.status}`,
      "Mock-LLM tạm lỗi.",
      response.status === 429 || response.status >= 500,
      503,
    );
  return (await response.json()) as {
    content: string;
    provider: string;
    model: string;
  };
}
export async function baseline(job: Job) {
  const attempt = (
    await pool.query(
      `INSERT INTO processing_attempts(job_id,attempt_no,replay_generation,worker_id) VALUES($1,1,0,'api-v0') RETURNING id`,
      [job.id],
    )
  ).rows[0];
  try {
    const result = await mockGenerate(job);
    await transaction(async (c) => {
      await c.query(
        `INSERT INTO summaries(id,job_id,video_id,version,content,language,provider,model,transcript_source) VALUES($1,$2,$3,$4,$5,$6,$7,$8,'fixture')`,
        [
          randomUUID(),
          job.id,
          job.video_id,
          job.version,
          result.content,
          job.options.language,
          result.provider,
          result.model,
        ],
      );
      await c.query(
        `UPDATE jobs SET status='DONE',stage='DONE',updated_at=now() WHERE id=$1`,
        [job.id],
      );
      await c.query(
        `UPDATE processing_attempts SET result='SUCCEEDED',finished_at=now() WHERE id=$1`,
        [attempt.id],
      );
    });
  } catch (e) {
    const err = typedError(e);
    await transaction(async (c) => {
      await c.query(
        `UPDATE jobs SET status='DEAD_LETTERED',stage='FAILED',last_error=$2,updated_at=now() WHERE id=$1`,
        [job.id, errorRecord(err)],
      );
      await c.query(
        `UPDATE processing_attempts SET result=$2,error_type=$3,error_code=$4,finished_at=now() WHERE id=$1`,
        [
          attempt.id,
          err.transient ? "TRANSIENT_ERROR" : "PERMANENT_ERROR",
          err.name,
          err.code,
        ],
      );
    });
    throw err;
  }
}
