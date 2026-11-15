import "dotenv/config";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import type { ConsumeMessage } from "amqplib";
import { pool } from "../packages/database/src/db.js";
import { createJob } from "../packages/database/src/jobs.js";
import { config } from "../packages/shared/src/config.js";
import { typedError } from "../packages/shared/src/errors.js";
import {
  openBroker,
  publish,
  publishOn,
} from "../packages/messaging/src/broker.js";
import { handleDelivery } from "../apps/worker/src/consumer.js";
import {
  claim,
  processJob,
  terminalFailure,
  handoffFailure,
} from "../apps/worker/src/processor.js";
const run = "POLICY-" + randomUUID(),
  urlId = randomUUID().replaceAll("-", "").slice(0, 11);
const original = config.rabbitUrl,
  rabbit = new URL(original),
  checks: string[] = [],
  jobs: any[] = [],
  videos: string[] = [],
  runs: string[] = [];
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
  const r = await fetch(management + "/api/" + path, {
    method,
    headers: { authorization, "content-type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  assert(r.ok, `Rabbit admin ${r.status}`);
}
async function until(fn: () => Promise<boolean>, timeout = 45000) {
  const start = Date.now();
  while (!(await fn())) {
    assert(
      Date.now() - start < timeout,
      "Timed out waiting for actual broker processing",
    );
    await new Promise((r) => setTimeout(r, 100));
  }
}
async function fixture(
  name: string,
  policy: any,
  audio = true,
  mode: "SYNC" | "QUEUE" = "QUEUE",
) {
  const id = run + "-" + name;
  videos.push(id);
  runs.push(id);
  await pool.query(
    "INSERT INTO videos(id,source,external_video_id,canonical_url,title,has_audio) VALUES($1,'fixture',$1,$2,$3,$4)",
    [
      id,
      "https://www.youtube.com/watch?v=" + urlId,
      "Offline broker contract fixture",
      audio,
    ],
  );
  await pool.query(
    "INSERT INTO lab_runs(run_id,policy,max_real_calls) VALUES($1,$2,1)",
    [id, policy],
  );
  const job = await createJob(
    id,
    mode,
    "real",
    { language: "vi", length: "short" },
    id,
    { lab_run: true },
  );
  jobs.push(job);
  return job;
}
let broker: Awaited<ReturnType<typeof openBroker>> | undefined,
  created = false;
const errors: string[] = [];
const invalidId = "MISSING-" + randomUUID();
try {
  await admin("PUT", "vhosts/" + run, {});
  created = true;
  await admin(
    "PUT",
    "permissions/" + run + "/" + decodeURIComponent(rabbit.username),
    { configure: ".*", write: ".*", read: ".*" },
  );
  rabbit.pathname = "/" + run;
  config.rabbitUrl = rabbit.href;
  broker = await openBroker();
  assert.equal(typedError({ status: 429 }).code, "LLM_RATE_LIMITED");
  assert.equal(typedError({ status: 503 }).transient, true);
  assert.equal(typedError({ code: "40P01" }).code, "DB_DEADLOCK");
  await pool.query(
    "INSERT INTO youtube_caption_cache(youtube_id,requested_language,metadata,transcript) VALUES($1,'vi',$2,$3)",
    [
      urlId,
      { title: "Offline fixture", channel: "Contract", duration: 10 },
      {
        text: "Contract fixture, never sent to AI",
        segments: [{ start_ms: 0, end_ms: 1000, text: "Contract fixture" }],
        source: "youtube_manual",
        language: "en",
      },
    ],
  );
  const rate = await fixture("429", { statuses: [429] }),
    overload = await fixture("503", { statuses: [503] }),
    deadlock = await fixture("deadlock", {
      deadlock_once: true,
      statuses: [503],
    }),
    noAudio = await fixture("V9", { statuses: [200] }, false);
  const duplicate = await fixture("J42", { statuses: [200] });
  await pool.query(
    "INSERT INTO summaries(id,job_id,video_id,version,content,language,provider,model,transcript_source) VALUES($1,$2,$3,1,'Existing completed test result','vi','offline-fixture','not-a-generated-result','fixture')",
    [randomUUID(), duplicate.id, duplicate.video_id],
  );
  await pool.query("UPDATE jobs SET status='DONE',stage='DONE' WHERE id=$1", [
    duplicate.id,
  ]);
  await broker.channel.prefetch(4);
  const consumed = await broker.channel.consume(
    "summaries",
    (delivery) => {
      if (delivery)
        void handleDelivery(broker!.channel, delivery, "contract-worker").catch(
          (e) => errors.push(e.code || e.message),
        );
    },
    { noAck: false },
  );
  for (const job of [rate, overload, deadlock, noAudio, duplicate])
    await publish(job);
  await publish(duplicate);
  await publishOn(
    broker.channel,
    "summaries",
    { message_id: invalidId, api_key: "NEVER-LOG-THIS-FAKE-SECRET" },
    invalidId,
  );
  await until(
    async () =>
      Number(
        (
          await pool.query(
            "SELECT count(*) FROM jobs WHERE id=ANY($1::text[]) AND stage='DEAD_LETTERED'",
            [[rate.id, overload.id, deadlock.id, noAudio.id]],
          )
        ).rows[0].count,
      ) === 4,
  );
  assert.deepEqual(errors, []);
  const attempts = (
    await pool.query(
      "SELECT * FROM processing_attempts WHERE job_id=ANY($1::text[]) ORDER BY id",
      [jobs.map((j) => j.id)],
    )
  ).rows;
  for (const [job, code] of [
    [rate, "LAB_INJECTED_429"],
    [overload, "LAB_INJECTED_503"],
  ] as const) {
    const turns = attempts.filter((a) => a.job_id === job.id);
    assert.equal(turns.length, 4);
    assert(
      turns.every(
        (a) => a.result === "TRANSIENT_ERROR" && a.error_code === code,
      ),
    );
    const events = (
      await pool.query(
        "SELECT detail FROM process_events WHERE job_id=$1 AND event='RETRY_CONFIRMED' ORDER BY id",
        [job.id],
      )
    ).rows;
    assert.deepEqual(
      events.map((e) => e.detail.delay_ms),
      [1000, 3000, 9000],
    );
    for (let n = 1; n < turns.length; n++)
      assert(
        new Date(turns[n].started_at).getTime() -
          new Date(turns[n - 1].finished_at).getTime() >=
          [1000, 3000, 9000][n - 1] - 50,
      );
    assert.equal(
      (
        await pool.query("SELECT terminal_reason FROM jobs WHERE id=$1", [
          job.id,
        ])
      ).rows[0].terminal_reason,
      "RETRIES_EXHAUSTED",
    );
  }
  checks.push(
    "429/503 classified transient; controlled provider faults pass through real retry queues at 1/3/9 seconds, then DLQ after four turns",
  );
  const d = attempts.filter((a) => a.job_id === deadlock.id);
  assert.equal(d[0].error_code, "DB_DEADLOCK");
  assert.equal(d.length, 4);
  checks.push(
    "Real PostgreSQL 40P01 deadlock is rolled back and retried through the broker; subsequent controlled 503 turns exhaust safely",
  );
  const v9 = attempts.filter((a) => a.job_id === noAudio.id);
  assert.equal(v9.length, 1);
  assert.equal(v9[0].error_code, "NO_AUDIO");
  checks.push(
    "V9 known no-audio fixture reaches DLQ immediately, without retry or AI",
  );
  await until(
    async () =>
      Number(
        (
          await pool.query(
            "SELECT count(*) FROM processing_attempts WHERE job_id=$1 AND result='DUPLICATE'",
            [duplicate.id],
          )
        ).rows[0].count,
      ) === 2,
  );
  assert.equal(
    Number(
      (
        await pool.query("SELECT count(*) FROM summaries WHERE job_id=$1", [
          duplicate.id,
        ])
      ).rows[0].count,
    ),
    1,
  );
  assert.equal(
    Number(
      (
        await pool.query(
          "SELECT count(*) FROM process_events WHERE job_id=$1 AND event IN ('RETRY_CONFIRMED','DLQ_CONFIRMED')",
          [duplicate.id],
        )
      ).rows[0].count,
    ),
    0,
  );
  checks.push(
    "Concurrent duplicate deliveries of a DONE job are logged and ACKed, retaining one summary and making zero AI calls",
  );
  await until(
    async () =>
      Number(
        (
          await pool.query(
            "SELECT count(*) FROM broker_events WHERE message_id=$1 AND error_code='MISSING_JOB_ID'",
            [invalidId],
          )
        ).rows[0].count,
      ) === 1,
  );
  const bad = (
    await pool.query("SELECT * FROM broker_events WHERE message_id=$1", [
      invalidId,
    ])
  ).rows[0];
  assert.equal(bad.job_id, null);
  assert(!JSON.stringify(bad).includes("NEVER-LOG-THIS"));
  checks.push(
    "Message missing job_id is confirmed in DLQ, audited without fake job or secret payload, and never retried",
  );
  const sync = await fixture("sync", { statuses: [200] }, false, "SYNC"),
    state = await claim(sync.id, "api-v0", false);
  assert.equal(state.kind, "claimed");
  if (state.kind === "claimed") {
    const r = await processJob(sync, state.attempt, state.owner, "api-v0");
    assert(!r.ok);
    if (!r.ok) await terminalFailure(sync, state.attempt, r.error);
  }
  const syncRow = (
    await pool.query("SELECT * FROM jobs WHERE id=$1", [sync.id])
  ).rows[0];
  assert.equal(syncRow.status, "FAILED");
  assert.equal(syncRow.message_id, null);
  checks.push(
    "Synchronous failure is FAILED without a message or DLQ delivery",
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
  await until(
    async () =>
      Number(
        (
          await pool.query(
            "SELECT count(*) FROM process_events WHERE job_id=ANY($1::text[]) AND event='ACK_SENT'",
            [jobs.filter((j) => j.execution_mode === "QUEUE").map((j) => j.id)],
          )
        ).rows[0].count,
      ) === 15,
  );
  await broker.channel.cancel(consumed.consumerTag);
  const dlq = (await broker.channel.checkQueue("summaries.dlq")).messageCount;
  assert.equal(dlq, 5);
  checks.push(
    "Exactly five expected DLQ messages; no dropped malformed message and no duplicate/synchronous message in DLQ",
  );
  const pending = await fixture("handoff-failure", { statuses: [503] }, false);
  await publish(pending);
  const originalDelivery = await broker.channel.get("summaries", {
    noAck: false,
  });
  assert(originalDelivery);
  const claimed = await claim(pending.id, "contract-worker", false);
  assert(claimed.kind === "claimed");
  const healthyRabbit = config.rabbitUrl;
  const unavailableRabbit = new URL(healthyRabbit);
  unavailableRabbit.port = "1";
  config.rabbitUrl = unavailableRabbit.href;
  try {
    await assert.rejects(
      () =>
        handoffFailure(
          pending,
          claimed.attempt,
          typedError({ status: 429 }),
          "contract-worker",
        ),
      (e: any) => e.code === "PUBLISH_UNCONFIRMED",
    );
  } finally {
    config.rabbitUrl = healthyRabbit;
  }
  assert.equal(
    (await pool.query("SELECT stage FROM jobs WHERE id=$1", [pending.id]))
      .rows[0].stage,
    "RETRY_PENDING",
  );
  await broker.connection.close();
  broker = await openBroker();
  const redelivery = await broker.channel.get("summaries", { noAck: false });
  assert(redelivery);
  await handleDelivery(broker.channel, redelivery, "contract-worker");
  assert.equal(
    Number(
      (
        await pool.query(
          "SELECT count(*) FROM processing_attempts WHERE job_id=$1",
          [pending.id],
        )
      ).rows[0].count,
    ),
    1,
  );
  let retryDelivery: any;
  await until(async () => {
    retryDelivery = await broker!.channel.get("summaries", { noAck: false });
    return !!retryDelivery;
  }, 5000);
  assert.equal(JSON.parse(retryDelivery.content.toString()).job_id, pending.id);
  broker.channel.ack(retryDelivery);
  checks.push(
    "Unconfirmed retry publish leaves the original unacked; redelivery resumes the saved handoff without consuming another processing turn",
  );
  const stale = await fixture("stale-owner", { statuses: [503] }, false);
  const staleClaim = await claim(stale.id, "contract-worker", false);
  assert(staleClaim.kind === "claimed");
  await pool.query("UPDATE jobs SET lease_owner='new-owner' WHERE id=$1", [
    stale.id,
  ]);
  await handoffFailure(
    stale,
    staleClaim.attempt,
    typedError({ status: 503 }),
    "contract-worker",
    staleClaim.owner,
  );
  const fresh = (
    await pool.query(
      "SELECT status,lease_owner,handoff FROM jobs WHERE id=$1",
      [stale.id],
    )
  ).rows[0];
  assert.equal(fresh.status, "QUEUED");
  assert.equal(fresh.lease_owner, "new-owner");
  assert.equal(fresh.handoff, null);
  checks.push(
    "A stale worker cannot overwrite the new owner with a retry or DLQ decision",
  );
} finally {
  if (broker) await broker.connection.close().catch(() => {});
  config.rabbitUrl = original;
  if (created) await admin("DELETE", "vhosts/" + run);
  const ids = jobs.map((j) => j.id);
  for (const table of [
    "process_events",
    "processing_attempts",
    "transcripts",
    "summaries",
    "job_credentials",
    "llm_invocations",
    "replay_events",
  ])
    await pool.query(`DELETE FROM ${table} WHERE job_id=ANY($1::text[])`, [
      ids,
    ]);
  await pool.query("DELETE FROM broker_events WHERE message_id=$1", [
    invalidId,
  ]);
  await pool.query("DELETE FROM jobs WHERE id=ANY($1::text[])", [ids]);
  await pool.query("DELETE FROM videos WHERE id=ANY($1::text[])", [videos]);
  await pool.query("DELETE FROM lab_runs WHERE run_id=ANY($1::text[])", [runs]);
  await pool.query("DELETE FROM youtube_caption_cache WHERE youtube_id=$1", [
    urlId,
  ]);
  await pool.end();
}
const result = {
  status: "PASS",
  scope:
    "Isolated real RabbitMQ vhost and PostgreSQL; controlled faults and seeded completed result, no external AI or YouTube",
  checks,
  paid_calls: 0,
  fixtures_cleaned: true,
};
await mkdir("test-results/broker-policy", { recursive: true });
await writeFile(
  "test-results/broker-policy/result.json",
  JSON.stringify(result, null, 2),
);
console.log(JSON.stringify(result));
