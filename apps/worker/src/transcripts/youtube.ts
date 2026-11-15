import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { pool } from "../../../../packages/database/src/db.js";
import type { Job, Transcript } from "../../../../packages/shared/src/types.js";
import { LabError } from "../../../../packages/shared/src/errors.js";
import { youtubeUrl } from "../../../../packages/shared/src/validation.js";
import { run } from "./process.js";
import { parseSubtitles } from "./subtitle-parser.js";
export async function stage(job: Job, name: string) {
  await pool.query(
    "UPDATE jobs SET stage=$2,updated_at=now() WHERE id=$1 AND status='QUEUED'",
    [job.id, name],
  );
}
export async function getTranscript(job: Job): Promise<Transcript> {
  const existing = (
    await pool.query(
      "SELECT * FROM transcripts WHERE video_id=$1 AND language=$2 AND created_at>now()-interval '24 hours' ORDER BY created_at DESC LIMIT 1",
      [job.video_id, job.options.language],
    )
  ).rows[0];
  let transcript: Transcript;
  if (existing)
    transcript = {
      text: existing.text,
      segments: existing.segments,
      source: existing.source_type,
      language: existing.language,
    };
  else {
    const video = (
      await pool.query("SELECT * FROM videos WHERE id=$1", [job.video_id])
    ).rows[0];
    const { canonical, id: youtubeId } = youtubeUrl(video.canonical_url);
    const dir = await mkdtemp(join(tmpdir(), "broker-job-"));
    const common = [
      "--ignore-config",
      "--no-playlist",
      "--no-warnings",
      "--socket-timeout",
      "20",
      "--retries",
      "0",
      "--extractor-retries",
      "0",
    ];
    const timeout = Number(process.env.YTDLP_TIMEOUT_SEC || 120) * 1000;
    try {
      await stage(job, "FETCHING_TRANSCRIPT");
      const meta = JSON.parse(
        await run(
          "yt-dlp",
          [...common, "--skip-download", "--dump-single-json", "--", canonical],
          dir,
          timeout,
        ),
      );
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
      await pool.query(
        "UPDATE videos SET title=$2,channel=$3,duration_sec=$4,thumbnail_url=$5 WHERE id=$1",
        [
          job.video_id,
          meta.title,
          meta.channel,
          meta.duration,
          `https://i.ytimg.com/vi/${youtubeId}/hqdefault.jpg`,
        ],
      );
      let selected: { language: string; auto: boolean } | undefined;
      for (const [auto, collection] of [
        [false, meta.subtitles],
        [true, meta.automatic_captions],
      ] as const) {
        const keys = Object.keys(collection || {}).filter(
          (k) => k !== "live_chat" && /^[\w.-]{1,32}$/.test(k),
        );
        const language = [job.options.language, "vi", "en", ...keys].find((k) =>
          keys.includes(k),
        );
        if (language) {
          selected = { language, auto };
          break;
        }
      }
      if (selected) {
        await run(
          "yt-dlp",
          [
            ...common,
            "--skip-download",
            selected.auto ? "--write-auto-subs" : "--write-subs",
            "--sub-langs",
            selected.language.replace(/[.]/g, "\\."),
            "--sub-format",
            "vtt",
            "-o",
            "caption.%(ext)s",
            "--",
            canonical,
          ],
          dir,
          timeout,
        );
        const file = (await readdir(dir)).find((f) => f.endsWith(".vtt"));
        if (!file)
          throw new LabError(
            "TRANSCRIPT_UNAVAILABLE",
            "YouTube không cung cấp phụ đề tải được.",
          );
        transcript = parseSubtitles(
          await readFile(join(dir, file), "utf8"),
          selected.auto ? "youtube_auto" : "youtube_manual",
          selected.language,
        );
      } else
        throw new LabError(
          "NO_TRANSCRIPT",
          "Video không có phụ đề/transcript khả dụng. Hệ thống không xử lý audio thay thế và không tự thử lại. Hãy chọn video có phụ đề.",
        );
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }
  if (
    transcript.text.length > Number(process.env.MAX_TRANSCRIPT_CHARS || 300000)
  )
    throw new LabError("TRANSCRIPT_LIMIT", "Transcript vượt giới hạn ký tự.");
  await pool.query(
    `INSERT INTO transcripts(video_id,job_id,language,source_type,text,segments,content_hash) VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT(job_id) DO NOTHING`,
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
