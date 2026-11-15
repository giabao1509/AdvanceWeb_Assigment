import "dotenv/config";
import { mkdir, writeFile } from "node:fs/promises";
import { createHash, randomUUID } from "node:crypto";
import { pool } from "../packages/database/src/db.js";
import { youtubeUrl } from "../packages/shared/src/validation.js";
if (!process.argv.includes("--allow-paid"))
  throw new Error(
    "Real smoke requires explicit --allow-paid. Never included in test:all.",
  );
if (!process.env.OPENAI_API_KEY)
  throw new Error(
    "Configure OPENAI_API_KEY in .env before running paid smoke.",
  );
const input =
  process.argv.find((x) => x.startsWith("https://")) ||
  "https://www.youtube.com/watch?v=JnfBXjWm7hc";
const url = youtubeUrl(input);
const base = process.env.API_URL || "http://127.0.0.1:3000";
const runId = `REAL-${randomUUID()}`;
const started_at = new Date().toISOString();
let result: Record<string, unknown> = {
  run_id: runId,
  provider_mode: "real",
  youtube_url: url.canonical,
  started_at,
};
try {
  const byok = process.argv.includes("--byok");
  const llm = byok
    ? {
        base_url: process.env.OPENAI_BASE_URL || "https://api.openai.com/v1",
        api_style: process.env.LLM_API_STYLE || "responses",
        model: process.env.OPENAI_SUMMARY_MODEL || "gpt-6-luna",
        api_key: process.env.OPENAI_API_KEY,
      }
    : undefined;
  const response = await fetch(`${base}/youtube/summaries`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      youtube_url: url.canonical,
      execution_mode: "QUEUE",
      options: { language: "vi", length: "short" },
      llm,
    }),
  });
  const accepted = await response.json();
  result = {
    ...result,
    http_status: response.status,
    job_id: accepted.job_id,
    credential_source: byok ? "user" : "server",
  };
  if (response.status !== 202)
    throw new Error(`API rejected smoke: ${accepted.code || response.status}`);
  let job: any;
  const start = Date.now();
  do {
    const r = await fetch(`${base}/summaries/${accepted.job_id}`);
    job = await r.json();
    if (job.status !== "QUEUED") break;
    if (Date.now() - start > 240000)
      throw new Error(
        "Smoke UI wait exceeded; job may still be running. Do not resubmit automatically.",
      );
    await new Promise((r) => setTimeout(r, 1000));
  } while (true);
  const transcript = (
    await pool.query(
      "SELECT source_type,text,segments,content_hash FROM transcripts WHERE job_id=$1",
      [accepted.job_id],
    )
  ).rows[0];
  const calls = (
    await pool.query(
      "SELECT provider,model,outcome,input_tokens,output_tokens,provider_request_id FROM llm_invocations WHERE job_id=$1 ORDER BY id",
      [accepted.job_id],
    )
  ).rows;
  result = {
    ...result,
    job_status: job.status,
    last_error: job.last_error,
    transcript: transcript
      ? {
          source: transcript.source_type,
          chars: transcript.text.length,
          segments: transcript.segments.length,
          sha256: transcript.content_hash,
        }
      : null,
    llm_invocations: calls,
    summary: job.summary
      ? {
          provider: job.summary.provider,
          model: job.summary.model,
          chars: job.summary.content.length,
          sha256: createHash("sha256")
            .update(job.summary.content)
            .digest("hex"),
        }
      : null,
  };
  const remaining = Number(
    (
      await pool.query("SELECT count(*) FROM job_credentials WHERE job_id=$1", [
        accepted.job_id,
      ])
    ).rows[0].count,
  );
  result.encrypted_credentials_remaining = remaining;
  const passed =
    job.status === "DONE" &&
    job.summary?.provider !== "mock" &&
    Boolean(transcript) &&
    calls.some((c) => c.outcome === "SUCCEEDED") &&
    (!byok || remaining === 0);
  result.status = passed ? "PASS" : "FAIL";
  if (!passed) process.exitCode = 1;
} catch (e) {
  result = {
    ...result,
    status: "FAIL",
    error: e instanceof Error ? e.message : String(e),
  };
  process.exitCode = 1;
} finally {
  result.finished_at = new Date().toISOString();
  await mkdir("test-results/real", { recursive: true });
  await writeFile(
    `test-results/real/${runId}.json`,
    JSON.stringify(result, null, 2),
  );
  console.log(JSON.stringify(result));
  await pool.end();
}
