import { pool } from "../../../packages/database/src/db.js";
import { event } from "../../../packages/database/src/jobs.js";
import { config } from "../../../packages/shared/src/config.js";
import { LabError } from "../../../packages/shared/src/errors.js";
import type { Job } from "../../../packages/shared/src/types.js";
import { provokeDeadlock } from "../../../packages/database/src/deadlock-demo.js";

export function isLabJob(job: Job) {
  return (
    config.testEnabled &&
    job.provider_mode === "real" &&
    !!job.test_run_id &&
    job.test_config.lab_run === true
  );
}
export async function labInputCheck(job: Job) {
  if (job.test_config.lab_run === true && !config.testEnabled)
    throw new LabError(
      "LAB_DISABLED",
      "Lab đã tắt. Job kiểm thử cũ không được tiếp tục thành lời gọi API có phí.",
    );
  if (!isLabJob(job)) return;
  const video = (
    await pool.query(
      "SELECT has_audio,has_transcript FROM videos WHERE id=$1",
      [job.video_id],
    )
  ).rows[0];
  const code =
    video?.has_audio === false
      ? "NO_AUDIO"
      : video?.has_transcript === false
        ? "NO_TRANSCRIPT"
        : null;
  if (!code) return;
  await event(job.id, "lab-controls", "LAB_FAULT_INJECTED", {
    source: "lab_injection",
    code,
    phase: "input_validation",
    provider_called: false,
  });
  throw new LabError(
    code,
    code === "NO_AUDIO"
      ? "Tình huống kiểm thử: video không có audio. Đây là lỗi vĩnh viễn, không thử lại."
      : "Video không có phụ đề/transcript khả dụng. Đây là lỗi vĩnh viễn, không thử lại. (Lỗi đầu vào được chèn cho case kiểm thử.)",
  );
}
export async function beforeRealProvider(job: Job) {
  if (!isLabJob(job)) return;
  const row = (
    await pool.query("SELECT policy FROM lab_runs WHERE run_id=$1", [
      job.test_run_id,
    ])
  ).rows[0];
  if (!row)
    throw new LabError(
      "LAB_RUN_NOT_REGISTERED",
      "Lượt kiểm thử chưa được đăng ký.",
    );
  const policy = row.policy;
  if (policy.wait_for_newer_version && job.version === 1) {
    await event(job.id, "lab-controls", "LAB_WAIT_FOR_NEWER_VERSION", {
      version: job.version,
    });
    const deadline = Date.now() + 600000;
    while (
      !(
        await pool.query(
          "SELECT 1 FROM summaries WHERE video_id=$1 AND version>$2",
          [job.video_id, job.version],
        )
      ).rowCount
    ) {
      if (Date.now() > deadline)
        throw new LabError(
          "LAB_ORDERING_TIMEOUT",
          "Bản mới chưa hoàn tất để tiếp tục case F7.",
        );
      await new Promise((r) => setTimeout(r, 500));
    }
  }
  const delay = Number(
    policy.version_delays?.[job.version] ?? policy.delay_ms ?? 0,
  );
  if (delay > 0)
    await new Promise((r) => setTimeout(r, Math.min(delay, 10000)));
  const attempts = Number(
    (
      await pool.query(
        "SELECT count(*) FROM processing_attempts WHERE job_id=$1 AND replay_generation=$2 AND result IS DISTINCT FROM $3",
        [job.id, job.replay_generation, "DUPLICATE"],
      )
    ).rows[0].count,
  );
  const statuses = policy.statuses || [200];
  if (policy.deadlock_once && attempts === 1) {
    await event(job.id, "lab-controls", "LAB_DEADLOCK_STARTED", {
      source: "postgresql",
      provider_called: false,
    });
    await provokeDeadlock(job.id);
  }
  const status =
    statuses[Math.min(Math.max(attempts - 1, 0), statuses.length - 1)];
  if (status === 200) return; // Success always proceeds to the real provider; no generated answer here.
  await event(job.id, "lab-controls", "LAB_FAULT_INJECTED", {
    source: "lab_injection",
    http_status: status,
    phase: "before_provider",
    provider_called: false,
  });
  throw new LabError(
    `LAB_INJECTED_${status}`,
    `Lỗi ${status} được chèn bởi bộ kiểm thử trước lời gọi provider; chưa gọi API thật ở lần này.`,
    status === 429 || status >= 500,
    503,
  );
}
