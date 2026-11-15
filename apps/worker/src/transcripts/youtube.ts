import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import { pool } from "../../../../packages/database/src/db.js";
import type { Job, Transcript } from "../../../../packages/shared/src/types.js";
import {
  LabError,
  typedError,
} from "../../../../packages/shared/src/errors.js";
import { youtubeUrl } from "../../../../packages/shared/src/validation.js";
import { run } from "./process.js";
import { parseSubtitles } from "./subtitle-parser.js";
import {
  checkYoutubeAccess,
  recordYoutubeFailure,
  youtubeAccessLock,
} from "./access.js";

type Metadata = {
  title: string;
  channel: string;
  duration: number;
  is_live?: boolean;
  language?: string;
  source?: string;
};
function validateMetadata(meta: Metadata) {
  if (
    !Number.isFinite(meta.duration) ||
    meta.duration <= 0 ||
    meta.is_live ||
    meta.duration > Number(process.env.MAX_YOUTUBE_DURATION_SEC || 7200)
  )
    throw new LabError(
      "VIDEO_DURATION_LIMIT",
      "Video live, không rõ thời lượng hoặc vượt giới hạn thời lượng.",
    );
}
export async function stage(job: Job, name: string) {
  await pool.query(
    "UPDATE jobs SET stage=$2,updated_at=now() WHERE id=$1 AND status='QUEUED'",
    [job.id, name],
  );
}
async function loadTranscript(job: Job): Promise<Transcript> {
  const video = (
    await pool.query("SELECT * FROM videos WHERE id=$1", [job.video_id])
  ).rows[0];
  const { canonical, id: youtubeId } = youtubeUrl(video.canonical_url);
  await stage(job, "FETCHING_TRANSCRIPT");
  const client = await pool.connect();
  const note = (name: string) =>
    client.query(
      "INSERT INTO process_events(job_id,worker_id,event) VALUES($1,$2,$3)",
      [job.id, process.env.WORKER_ID || "api-v0", name],
    );
  let locked = false;
  try {
    // Cache recheck and extraction share a session lock across all workers and synchronous requests.
    const deadline = Date.now() + 130_000;
    while (
      !(
        await client.query("SELECT pg_try_advisory_lock($1) AS locked", [
          youtubeAccessLock,
        ])
      ).rows[0].locked
    ) {
      if (Date.now() > deadline)
        throw new LabError(
          "YOUTUBE_BUSY",
          "Đang có yêu cầu khác lấy phụ đề. Công việc sẽ chờ để tránh gửi trùng tới YouTube.",
          true,
          503,
          5000,
        );
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    locked = true;
    const cached = (
      await client.query(
        "SELECT metadata,transcript FROM youtube_caption_cache WHERE youtube_id=$1 AND requested_language=$2 AND created_at>now()-interval '24 hours'",
        [youtubeId, job.options.language],
      )
    ).rows[0];
    let meta: Metadata, transcript: Transcript;
    if (cached) {
      meta = cached.metadata;
      transcript = cached.transcript;
      await note("TRANSCRIPT_CACHE_HIT");
    } else {
      // Reuse genuine captions captured before this migration, including lab aliases.
      const old = (
        await client.query(
          `SELECT t.*,v.title,v.channel,v.duration_sec FROM transcripts t JOIN videos v ON v.id=t.video_id JOIN jobs j ON j.id=t.job_id
         WHERE v.canonical_url=$1 AND t.language=$2 AND j.provider_mode='real' AND t.source_type IN ('youtube_manual','youtube_auto')
         AND t.created_at>now()-interval '24 hours'
         AND NOT EXISTS(SELECT 1 FROM transcripts older WHERE older.content_hash=t.content_hash AND older.created_at<t.created_at)
         ORDER BY t.created_at DESC LIMIT 1`,
          [canonical, job.options.language],
        )
      ).rows[0];
      if (old) {
        meta = {
          title: old.title,
          channel: old.channel,
          duration: old.duration_sec,
        };
        transcript = {
          text: old.text,
          segments: old.segments,
          source: old.source_type,
          language: old.language,
        };
        // Preserve original age; hits must not extend cache freshness forever.
        await client.query(
          "INSERT INTO youtube_caption_cache(youtube_id,requested_language,metadata,transcript,created_at) VALUES($1,$2,$3,$4,$5) ON CONFLICT(youtube_id,requested_language) DO UPDATE SET metadata=$3,transcript=$4,created_at=$5",
          [youtubeId, job.options.language, meta, transcript, old.created_at],
        );
        await note("TRANSCRIPT_CACHE_HIT");
      } else {
        await checkYoutubeAccess(client);
        const dir = await mkdtemp(join(tmpdir(), "broker-job-"));
        try {
          await note("YOUTUBE_FETCH_STARTED");
          meta = JSON.parse(
            await run(
              "python3",
              [
                fileURLToPath(new URL("./youtube_fetch.py", import.meta.url)),
                canonical,
                job.options.language,
                String(Number(process.env.MAX_YOUTUBE_DURATION_SEC || 7200)),
              ],
              dir,
              Number(process.env.YTDLP_TIMEOUT_SEC || 120) * 1000,
              65_536,
            ),
          );
          validateMetadata(meta);
          await client.query(
            "UPDATE videos SET title=$2,channel=$3,duration_sec=$4,thumbnail_url=$5 WHERE id=$1",
            [
              job.video_id,
              meta.title,
              meta.channel,
              meta.duration,
              `https://i.ytimg.com/vi/${youtubeId}/hqdefault.jpg`,
            ],
          );
          if (!meta.source)
            throw new LabError(
              "NO_TRANSCRIPT",
              "Video không có phụ đề/transcript khả dụng. Không thể tóm tắt và không tự thử lại. Hãy chọn video có phụ đề.",
            );
          transcript = parseSubtitles(
            await readFile(join(dir, "caption.vtt"), "utf8"),
            meta.source,
            meta.language,
          );
          if (
            transcript.text.length >
            Number(process.env.MAX_TRANSCRIPT_CHARS || 300000)
          )
            throw new LabError(
              "TRANSCRIPT_LIMIT",
              "Transcript vượt giới hạn ký tự.",
            );
          await client.query(
            "INSERT INTO youtube_caption_cache(youtube_id,requested_language,metadata,transcript) VALUES($1,$2,$3,$4) ON CONFLICT(youtube_id,requested_language) DO UPDATE SET metadata=$3,transcript=$4,created_at=now()",
            [youtubeId, job.options.language, meta, transcript],
          );
          await client.query(
            "UPDATE youtube_access SET cooldown_until=NULL,rate_limit_count=0 WHERE id=1",
          );
        } catch (error) {
          const typed = typedError(error);
          await recordYoutubeFailure(client, typed);
          throw typed;
        } finally {
          await client.query(
            "UPDATE youtube_access SET next_allowed_at=now()+interval '3 seconds' WHERE id=1",
          );
          await rm(dir, { recursive: true, force: true });
        }
      }
    }
    validateMetadata(meta);
    await client.query(
      "UPDATE videos SET title=$2,channel=$3,duration_sec=$4,thumbnail_url=$5 WHERE id=$1",
      [
        job.video_id,
        meta.title,
        meta.channel,
        meta.duration,
        `https://i.ytimg.com/vi/${youtubeId}/hqdefault.jpg`,
      ],
    );
    return transcript;
  } finally {
    if (locked)
      await client
        .query("SELECT pg_advisory_unlock($1)", [youtubeAccessLock])
        .catch(() => {});
    client.release();
  }
}
export async function getTranscript(job: Job): Promise<Transcript> {
  const transcript = await loadTranscript(job);
  if (
    transcript.text.length > Number(process.env.MAX_TRANSCRIPT_CHARS || 300000)
  )
    throw new LabError("TRANSCRIPT_LIMIT", "Transcript vượt giới hạn ký tự.");
  await pool.query(
    "INSERT INTO transcripts(video_id,job_id,language,source_type,text,segments,content_hash) VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT(job_id) DO NOTHING",
    [
      job.video_id,
      job.id,
      job.options.language,
      transcript.source,
      transcript.text,
      JSON.stringify(transcript.segments),
      createHash("sha256").update(transcript.text).digest("hex"),
    ],
  );
  return transcript;
}
