import "dotenv/config";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { pool } from "../packages/database/src/db.js";
import { createJob } from "../packages/database/src/jobs.js";
import { config } from "../packages/shared/src/config.js";
import { LabError } from "../packages/shared/src/errors.js";
import { openBroker } from "../packages/messaging/src/broker.js";
import { getTranscript } from "../apps/worker/src/transcripts/youtube.js";
import {
  checkYoutubeAccess,
  recordYoutubeFailure,
} from "../apps/worker/src/transcripts/access.js";
import { handoffFailure, claim } from "../apps/worker/src/processor.js";

// Real PostgreSQL + isolated RabbitMQ vhost. Synthetic captions, no external calls.
const suffix = randomUUID(),
  run = "YOUTUBE-" + suffix;
const youtubeId = suffix.replaceAll("-", "").slice(0, 11);
const videoIds = [run + "-a", run + "-b"];
const checks: string[] = [];
const originalRabbit = config.rabbitUrl;
const rabbit = new URL(originalRabbit);
const management =
  process.env.RABBITMQ_MANAGEMENT_URL || "http://127.0.0.1:15678";
const authorization =
  "Basic " +
  Buffer.from(
    decodeURIComponent(rabbit.username) +
      ":" +
      decodeURIComponent(rabbit.password),
  ).toString("base64");
async function admin(method: string, path: string, body?: unknown) {
  const response = await fetch(management + "/api/" + path, {
    method,
    headers: { authorization, "content-type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  assert(response.ok, `Rabbit admin request failed (${response.status})`);
}
let vhostCreated = false;
let broker: Awaited<ReturnType<typeof openBroker>> | undefined;
try {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(
      "UPDATE youtube_access SET cooldown_until=NULL,rate_limit_count=0 WHERE id=1",
    );
    const error = new LabError(
      "YOUTUBE_RATE_LIMITED",
      "offline contract",
      true,
      503,
      180000,
    );
    await recordYoutubeFailure(client, error);
    assert.equal(error.retryAfterMs, 180000);
    await checkYoutubeAccess(client);
    assert.equal(
      (
        await client.query(
          "SELECT cooldown_until FROM youtube_access WHERE id=1",
        )
      ).rows[0].cooldown_until,
      null,
    );
    checks.push(
      "YouTube 429 keeps Retry-After as metadata, without a provider-specific cooldown",
    );
  } finally {
    await client.query("ROLLBACK");
    client.release();
  }
  await pool.query(
    "INSERT INTO youtube_caption_cache(youtube_id,requested_language,metadata,transcript) VALUES($1,'vi',$2,$3)",
    [
      youtubeId,
      {
        title: "Offline cache contract fixture",
        channel: "Test",
        duration: 10,
      },
      {
        text: "Offline caption fixture",
        segments: [
          { start_ms: 0, end_ms: 1000, text: "Offline caption fixture" },
        ],
        source: "youtube_manual",
        language: "en",
      },
    ],
  );
  for (const videoId of videoIds)
    await pool.query(
      "INSERT INTO videos(id,source,external_video_id,canonical_url) VALUES($1,'fixture',$1,$2)",
      [videoId, "https://www.youtube.com/watch?v=" + youtubeId],
    );
  const jobs = await Promise.all(
    videoIds.map((id) =>
      createJob(id, "QUEUE", "real", { language: "vi", length: "short" }, run),
    ),
  );
  const captions = await Promise.all(jobs.map(getTranscript));
  assert(
    captions.every(
      (t) => t.text === "Offline caption fixture" && t.language === "en",
    ),
  );
  assert.equal(
    Number(
      (
        await pool.query(
          "SELECT count(*) FROM process_events WHERE job_id=ANY($1::text[]) AND event='TRANSCRIPT_CACHE_HIT'",
          [jobs.map((j) => j.id)],
        )
      ).rows[0].count,
    ),
    2,
  );
  assert.equal(
    Number(
      (
        await pool.query(
          "SELECT count(*) FROM process_events WHERE job_id=ANY($1::text[]) AND event='YOUTUBE_FETCH_STARTED'",
          [jobs.map((j) => j.id)],
        )
      ).rows[0].count,
    ),
    0,
  );
  checks.push(
    "Concurrent aliases use one canonical cache and retain actual caption language; zero YouTube fetches",
  );
  await admin("PUT", "vhosts/" + run, {});
  vhostCreated = true;
  await admin(
    "PUT",
    "permissions/" +
      run +
      "/" +
      encodeURIComponent(decodeURIComponent(rabbit.username)),
    { configure: ".*", write: ".*", read: ".*" },
  );
  rabbit.pathname = "/" + run;
  config.rabbitUrl = rabbit.href;
  broker = await openBroker();
  for (let i = 0; i < jobs.length; i++) {
    const claimed = await claim(jobs[i].id, "contract-worker", false);
    assert.equal(claimed.kind, "claimed");
    assert("attempt" in claimed);
    await handoffFailure(
      jobs[i],
      claimed.attempt!,
      i === 0
        ? new LabError(
            "YOUTUBE_RATE_LIMITED",
            "offline contract",
            true,
            503,
            60000,
          )
        : new LabError("LAB_INJECTED_429", "offline demo contract", true, 503),
      "contract-worker",
    );
  }
  const events = (
    await pool.query(
      "SELECT detail FROM process_events WHERE job_id=$1 AND event='RETRY_CONFIRMED'",
      [jobs[0].id],
    )
  ).rows;
  assert.equal(events[0].detail.delay_ms, 1000);
  assert.equal(events[0].detail.queue, "summaries.retry");
  assert.equal(
    (await broker.channel.checkQueue("summaries.retry")).consumerCount,
    0,
  );
  checks.push(
    "YouTube and AI errors use the same 1/3/9-second queues; Retry-After does not override policy",
  );
  assert.equal(
    Number(
      (
        await pool.query(
          "SELECT count(*) FROM llm_invocations WHERE job_id=ANY($1::text[])",
          [jobs.map((j) => j.id)],
        )
      ).rows[0].count,
    ),
    0,
  );
  checks.push("No LLM invocation during resilience checks");
} finally {
  config.rabbitUrl = originalRabbit;
  if (broker) await broker.connection.close().catch(() => {});
  if (vhostCreated) await admin("DELETE", "vhosts/" + run);
  const ids = (
    await pool.query("SELECT id FROM jobs WHERE test_run_id=$1", [run])
  ).rows.map((j) => j.id);
  for (const table of ["process_events", "processing_attempts", "transcripts"])
    await pool.query(`DELETE FROM ${table} WHERE job_id=ANY($1::text[])`, [
      ids,
    ]);
  await pool.query("DELETE FROM jobs WHERE test_run_id=$1", [run]);
  await pool.query("DELETE FROM videos WHERE id=ANY($1::text[])", [videoIds]);
  await pool.query("DELETE FROM youtube_caption_cache WHERE youtube_id=$1", [
    youtubeId,
  ]);
  await pool.end();
}
const result = {
  status: "PASS",
  scope:
    "Offline contract fixtures, real PostgreSQL and isolated RabbitMQ vhost",
  checks,
  external_calls: 0,
  fixtures_cleaned: true,
};
await mkdir("test-results/youtube-resilience", { recursive: true });
await writeFile(
  "test-results/youtube-resilience/contracts.json",
  JSON.stringify(result, null, 2),
);
console.log(JSON.stringify(result));
