import "dotenv/config";
import pg from "pg";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { spawn, type ChildProcess } from "node:child_process";
import { createServer } from "node:net";
import { mkdir, writeFile } from "node:fs/promises";
const suffix = randomUUID().replaceAll("-", "").slice(0, 12),
  dbNames = [
    "b9_test_" + suffix + "_sender",
    "b9_test_" + suffix + "_receiver",
  ];
const adminUrl =
  process.env.TEST_ADMIN_URL ||
  process.env.DATABASE_URL ||
  "postgres://broker:broker@127.0.0.1:54328/brokerlab";
const admin = new pg.Pool({ connectionString: adminUrl });
const senderUrl = new URL(adminUrl);
senderUrl.pathname = "/" + dbNames[0];
const receiverUrl = new URL(
  process.env.LIBRARY_DATABASE_URL ||
    "postgres://library:" +
      process.env.LIBRARY_DATABASE_PASSWORD +
      "@127.0.0.1:54328/summary_library",
);
receiverUrl.pathname = "/" + dbNames[1];
await admin.query('CREATE DATABASE "' + dbNames[0] + '"');
await admin.query(
  'CREATE DATABASE "' +
    dbNames[1] +
    '" OWNER "' +
    decodeURIComponent(receiverUrl.username).replaceAll('"', '""') +
    '"',
);
process.env.DATABASE_URL = senderUrl.href;
process.env.LIBRARY_DATABASE_URL = receiverUrl.href;
process.env.WEBHOOK_SECRET = "isolated-test-secret-" + suffix;
process.env.LAB_TEST_ENABLED = "true";
process.env.LIBRARY_BIND = "127.0.0.1";
const brokerUrl = new URL(
  process.env.RABBITMQ_URL || "amqp://broker:broker@127.0.0.1:56728",
);
const vhost = "b9_test_" + suffix;
const management =
  process.env.RABBITMQ_MANAGEMENT_URL || "http://127.0.0.1:15678";
async function managementCall(path: string, method: string, body?: unknown) {
  const r = await fetch(management + path, {
    method,
    headers: {
      authorization:
        "Basic " +
        Buffer.from(
          decodeURIComponent(brokerUrl.username) +
            ":" +
            decodeURIComponent(brokerUrl.password),
        ).toString("base64"),
      "content-type": "application/json",
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!r.ok) throw new Error("Isolated broker setup failed: HTTP " + r.status);
  await r.body?.cancel();
}
await managementCall("/api/vhosts/" + vhost, "PUT", {});
await managementCall(
  "/api/permissions/" +
    vhost +
    "/" +
    encodeURIComponent(decodeURIComponent(brokerUrl.username)),
  "PUT",
  { configure: ".*", write: ".*", read: ".*" },
);
brokerUrl.pathname = "/" + vhost;
process.env.RABBITMQ_URL = brokerUrl.href;
const port = await new Promise<number>((resolve) => {
  const s = createServer();
  s.listen(0, "127.0.0.1", () => {
    const p = (s.address() as any).port;
    s.close(() => resolve(p));
  });
});
process.env.LIBRARY_PORT = String(port);
process.env.WEBHOOK_ENDPOINT =
  "http://127.0.0.1:" + port + "/webhooks/summaries";
const { pool } = await import("../../packages/database/src/db.js");
const { migrate } = await import("../../packages/database/src/migrate.js");
const { libraryPool, migrateLibrary } = await import(
  "../../packages/library-database/src/db.js"
);
const { commitSummaryResult } = await import(
  "../../packages/database/src/summary-result.js"
);
const { deliverOne, recoverAttempts, replayEvent } = await import(
  "../../packages/database/src/outbox.js"
);
const { applyOne } = await import(
  "../../packages/library-database/src/inbox.js"
);
const { sign, hashBody } = await import(
  "../../packages/events/src/contract.js"
);
const { sleep } = await import("../../packages/events/src/runtime.js");
const { createJob } = await import("../../packages/database/src/jobs.js");
const { openBroker } = await import("../../packages/messaging/src/broker.js");
await migrate();
await migrateLibrary();
const children = new Set<ChildProcess>(),
  records: any[] = [];
async function until<T>(
  fn: () => Promise<T>,
  check: (v: T) => boolean,
  timeout = 15000,
) {
  const deadline = Date.now() + timeout;
  for (;;) {
    const v = await fn();
    if (check(v)) return v;
    if (Date.now() > deadline)
      throw new Error("Timed out waiting for test state");
    await sleep(100);
  }
}
function start(mode: string, arg = "", markerName = "") {
  const c = spawn(
    process.execPath,
    ["--import", "tsx", "tests/reliable-events/child.ts", mode, arg],
    {
      env: { ...process.env, EVENT_MARKER: markerName },
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    },
  );
  children.add(c);
  let output = "";
  c.stdout!.on("data", (b) => {
    output += b.toString();
  });
  c.stderr!.on("data", (b) => {
    output += b.toString();
  });
  return {
    child: c,
    marker: () =>
      until(
        async () => output,
        (v) => v.includes('"event":"MARKER"'),
        15000,
      ),
  };
}
async function kill(c: ChildProcess) {
  if (c.exitCode !== null || c.signalCode !== null) {
    children.delete(c);
    return;
  }
  const done = new Promise<void>((resolve) => c.once("exit", () => resolve()));
  c.kill("SIGKILL");
  await done;
  records.push({
    operation: "SIGKILL",
    pid: c.pid,
    at: new Date().toISOString(),
    exit_code: c.exitCode,
    signal: c.signalCode,
  });
  children.delete(c);
}
async function seed(version = 1, video = "V7") {
  const id = "J-" + randomUUID();
  await pool.query(
    "INSERT INTO videos(id,source,external_video_id,title) VALUES($1,'fixture',$1,'Test fixture') ON CONFLICT DO NOTHING",
    [video],
  );
  await pool.query(
    "INSERT INTO jobs(id,message_id,video_id,version,execution_mode,provider_mode,options,correlation_id,llm_config,test_config) VALUES($1,$2,$3,$4,'QUEUE','real',$5,$6,'{}',$7)",
    [
      id,
      randomUUID(),
      video,
      version,
      { language: "vi", length: "short" },
      randomUUID(),
      { event_fixture: true },
    ],
  );
  await pool.query(
    "UPDATE videos SET latest_version=greatest(latest_version,$2) WHERE id=$1",
    [video, version],
  );
  return id;
}
const complete = (id: string) =>
  commitSummaryResult(id, {
    content: "Fixture summary",
    provider: "fixture",
    model: "none",
    source: "fixture",
  });
const ob = async (id: string) =>
  (await pool.query("SELECT * FROM outbox_events WHERE event_id=$1", [id]))
    .rows[0];
const ib = async (id: string) =>
  (await libraryPool.query("SELECT * FROM inbox WHERE event_id=$1", [id]))
    .rows[0];
async function send(id: string, variant = "normal") {
  let raw: Buffer = (await ob(id)).raw_body,
    ts = String(Math.floor(Date.now() / 1000)),
    sig = sign(raw, ts, process.env.WEBHOOK_SECRET!);
  if (variant === "bad") sig = "0".repeat(64);
  if (variant === "tampered") raw = Buffer.from(raw.toString() + " ");
  if (["old", "future"].includes(variant)) {
    ts = String(Number(ts) + (variant === "old" ? -601 : 601));
    sig = sign(raw, ts, process.env.WEBHOOK_SECRET!);
  }
  if (variant === "conflict") {
    const e = JSON.parse(raw.toString());
    e.data.summary += " changed";
    raw = Buffer.from(JSON.stringify(e));
    sig = sign(raw, ts, process.env.WEBHOOK_SECRET!);
  }
  const r = await fetch(process.env.WEBHOOK_ENDPOINT!, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-webhook-timestamp": ts,
      "x-webhook-signature": sig,
    },
    body: new Uint8Array(raw),
  });
  await r.body?.cancel();
  return r.status;
}
async function snapshot() {
  return {
    sender: {
      jobs: (await pool.query("SELECT id,status FROM jobs")).rows,
      outbox: (
        await pool.query(
          "SELECT event_id,job_id,status,body_hash,replay_round FROM outbox_events",
        )
      ).rows,
      attempts: (
        await pool.query(
          "SELECT * FROM webhook_delivery_attempts ORDER BY started_at",
        )
      ).rows,
    },
    receiver: {
      inbox: (
        await libraryPool.query(
          "SELECT event_id,status,body_hash,duplicate_count,applied FROM inbox",
        )
      ).rows,
      summaries: (await libraryPool.query("SELECT * FROM video_summaries"))
        .rows,
    },
  };
}
async function reset() {
  for (const c of [...children]) if (c !== server.child) await kill(c);
  assert(dbNames.every((n) => n.startsWith("b9_test_")));
  await pool.query("TRUNCATE videos,runtime_controls,runtime_markers CASCADE");
  await libraryPool.query(
    "TRUNCATE inbox,video_summaries,runtime_controls,runtime_markers",
  );
}
async function test(name: string, fn: () => Promise<void>) {
  await reset();
  const started = Date.now();
  try {
    await fn();
    records.push({
      case: name,
      status: "PASS",
      duration_ms: Date.now() - started,
      snapshot: await snapshot(),
    });
    console.log("PASS " + name);
  } catch (e) {
    records.push({
      case: name,
      status: "FAIL",
      error: (e as Error).message,
      snapshot: await snapshot(),
    });
    throw e;
  }
}
const server = start("receiver");
await until(
  async () => {
    try {
      return (await fetch("http://127.0.0.1:" + port + "/health")).ok;
    } catch {
      return false;
    }
  },
  (v) => v,
);
try {
  await test("H0", async () => {
    const j = await seed(),
      e = await complete(j);
    assert.equal(await complete(j), e);
    await deliverOne();
    await applyOne();
    assert.equal((await ob(e)).status, "DELIVERED");
    assert.equal((await ib(e)).status, "PROCESSED");
    assert.equal(
      (await libraryPool.query("SELECT applied_count FROM video_summaries"))
        .rows[0].applied_count,
      1,
    );
  });
  await test("F1", async () => {
    const j = await seed(),
      p = start("complete", j, "after_job_update_before_outbox");
    await p.marker();
    await kill(p.child);
    assert.equal(
      (await pool.query("SELECT status FROM jobs WHERE id=$1", [j])).rows[0]
        .status,
      "QUEUED",
    );
    assert.equal((await pool.query("SELECT * FROM outbox_events")).rowCount, 0);
    assert.equal((await pool.query("SELECT * FROM summaries")).rowCount, 0);
    await complete(j);
    await deliverOne();
    await applyOne();
  });
  await test("F2", async () => {
    const j = await seed(),
      p = start("complete", j, "after_sender_commit_before_response");
    await p.marker();
    await kill(p.child);
    const e = (await pool.query("SELECT event_id FROM outbox_events")).rows[0]
      .event_id;
    assert.equal(await complete(j), e);
    assert.equal((await pool.query("SELECT * FROM outbox_events")).rowCount, 1);
    await deliverOne();
    await applyOne();
  });
  await test("F3", async () => {
    const e = await complete(await seed()),
      p = start("relay", "", "after_http_2xx_before_delivery_commit");
    await p.marker();
    assert.equal((await ib(e)).status, "RECEIVED");
    await kill(p.child);
    await recoverAttempts();
    assert.equal(
      (await pool.query("SELECT outcome FROM webhook_delivery_attempts"))
        .rows[0].outcome,
      "UNKNOWN",
    );
    await until(
      async () => {
        await deliverOne();
        return (await ob(e)).status;
      },
      (v) => v === "DELIVERED",
    );
    await applyOne();
    assert.equal((await ib(e)).duplicate_count, 1);
  });
  await test("F4", async () => {
    const e = await complete(await seed());
    await libraryPool.query(
      "INSERT INTO runtime_controls VALUES('close_after_commit','{}')",
    );
    await deliverOne();
    assert.equal((await ib(e)).status, "RECEIVED");
    await until(
      async () => {
        await deliverOne();
        return (await ob(e)).status;
      },
      (v) => v === "DELIVERED",
    );
    await applyOne();
    assert.equal((await ib(e)).duplicate_count, 1);
  });
  await test("F5", async () => {
    const e = await complete(await seed());
    for (const variant of ["bad", "tampered", "old", "future"])
      assert.equal(await send(e, variant), 401);
    assert.equal((await libraryPool.query("SELECT * FROM inbox")).rowCount, 0);
  });
  await test("F6", async () => {
    const e = await complete(await seed());
    assert.deepEqual(
      await Promise.all(Array.from({ length: 5 }, () => send(e))),
      [202, 202, 202, 202, 202],
    );
    assert.equal((await libraryPool.query("SELECT * FROM inbox")).rowCount, 1);
    assert.equal(await send(e, "conflict"), 409);
    await applyOne();
    assert.equal(
      (await libraryPool.query("SELECT applied_count FROM video_summaries"))
        .rows[0].applied_count,
      1,
    );
  });
  await test("F7", async () => {
    const e = await complete(await seed());
    await deliverOne();
    const p = start("worker", "", "after_projection_write_before_commit");
    await p.marker();
    await kill(p.child);
    assert.equal((await ib(e)).status, "RECEIVED");
    assert.equal(
      (await libraryPool.query("SELECT * FROM video_summaries")).rowCount,
      0,
    );
    await applyOne();
    assert.equal((await ib(e)).status, "PROCESSED");
  });
  await test("F8", async () => {
    const e = await complete(await seed()),
      hash = (await ob(e)).body_hash;
    await libraryPool.query(
      "INSERT INTO runtime_controls VALUES('http_fault','{\"status\":503}')",
    );
    await until(
      async () => {
        await deliverOne();
        return (await ob(e)).status;
      },
      (v) => v === "DEAD",
      25000,
    );
    const attempts = (
      await pool.query(
        "SELECT * FROM webhook_delivery_attempts ORDER BY attempt_no",
      )
    ).rows;
    assert.equal(attempts.length, 4);
    assert.equal((await libraryPool.query("SELECT * FROM inbox")).rowCount, 0);
    for (let i = 1; i < 4; i++)
      assert(
        new Date(attempts[i].started_at).getTime() -
          new Date(attempts[i - 1].finished_at).getTime() >=
          [1000, 3000, 9000][i - 1] - 50,
      );
    await libraryPool.query("DELETE FROM runtime_controls");
    await replayEvent(e, "test replay");
    assert.equal((await ob(e)).body_hash, hash);
    await deliverOne();
    await applyOne();
    assert.equal((await ob(e)).status, "DELIVERED");
    assert.equal((await ob(e)).replay_round, 2);
  });
  await test("F9", async () => {
    const e1 = await complete(await seed(1)),
      e2 = await complete(await seed(2));
    await pool.query("INSERT INTO runtime_controls VALUES('skip_event',$1)", [
      { event_id: e1 },
    ]);
    await deliverOne();
    await applyOne();
    assert.equal((await ib(e2)).status, "PROCESSED");
    await pool.query("DELETE FROM runtime_controls");
    await deliverOne();
    await applyOne();
    const row = (await libraryPool.query("SELECT * FROM video_summaries"))
      .rows[0];
    assert.equal(row.version, 2);
    assert.equal(row.applied_count, 1);
    assert.equal((await ib(e1)).status, "PROCESSED");
  });
  await test("F10", async () => {
    const e = await complete(await seed());
    await deliverOne();
    assert.equal((await ob(e)).status, "DELIVERED");
    assert.equal((await ib(e)).status, "RECEIVED");
    assert.equal(
      (await fetch("http://127.0.0.1:" + port + "/videos/V7/summary")).status,
      404,
    );
    await applyOne();
    assert.equal(
      (await fetch("http://127.0.0.1:" + port + "/videos/V7/summary")).status,
      200,
    );
  });
  await test("HTTP_CONTRACT", async () => {
    const e = await complete(await seed());
    await assert.rejects(() => replayEvent(e, "invalid state"));
    await libraryPool.query(
      "INSERT INTO runtime_controls VALUES('http_fault','{\"status\":301}')",
    );
    await deliverOne();
    assert.equal((await ob(e)).status, "DEAD");
    await libraryPool.query("DELETE FROM runtime_controls");
    const raw = Buffer.from('{"type":"bad"}'),
      ts = String(Math.floor(Date.now() / 1000));
    const r = await fetch(process.env.WEBHOOK_ENDPOINT!, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-webhook-timestamp": ts,
        "x-webhook-signature": sign(raw, ts, process.env.WEBHOOK_SECRET!),
      },
      body: raw,
    });
    assert.equal(r.status, 400);
    await assert.rejects(() =>
      pool.query("UPDATE outbox_events SET raw_body=$2 WHERE event_id=$1", [
        e,
        Buffer.from("changed"),
      ]),
    );
  });
  await test("RETRY_AFTER", async () => {
    const e = await complete(await seed());
    await libraryPool.query(
      "INSERT INTO runtime_controls VALUES('http_fault','{\"status\":429,\"retry_after\":2}')",
    );
    await deliverOne();
    const row = await ob(e);
    assert(new Date(row.next_attempt_at).getTime() > Date.now() + 1800);
    await recoverAttempts();
    await deliverOne();
    assert.equal(
      (await pool.query("SELECT * FROM webhook_delivery_attempts")).rowCount,
      1,
    );
    await libraryPool.query("DELETE FROM runtime_controls");
    await until(
      async () => {
        await deliverOne();
        return (await ob(e)).status;
      },
      (v) => v === "DELIVERED",
    );
  });
  await test("REQUEST_AND_DISPATCH", async () => {
    await pool.query(
      "INSERT INTO videos(id,source,external_video_id,title) VALUES('dispatch-video','fixture','dispatch-video','Dispatcher fixture')",
    );
    const request = { id: randomUUID(), hash: "same-input" };
    const created = await Promise.all(
      Array.from({ length: 5 }, () =>
        createJob(
          "dispatch-video",
          "QUEUE",
          "real",
          { language: "vi", length: "short" },
          undefined,
          {},
          null,
          request,
        ),
      ),
    );
    const job = created[0];
    assert(created.every((x) => x.id === job.id));
    assert.equal(job.version, 1);
    assert.equal(
      (await pool.query("SELECT * FROM job_dispatch_outbox")).rowCount,
      1,
    );
    await assert.rejects(() =>
      createJob(
        "dispatch-video",
        "QUEUE",
        "real",
        { language: "vi", length: "short" },
        undefined,
        {},
        null,
        { ...request, hash: "changed" },
      ),
    );
    await assert.rejects(() =>
      createJob("dispatch-video", "SYNC", "real", {
        language: "vi",
        length: "short",
      }),
    );
    const broker = await openBroker();
    try {
      const before = start("dispatcher", "", "before_job_publish");
      await before.marker();
      await kill(before.child);
      assert.equal(
        (await broker.channel.checkQueue("summaries")).messageCount,
        0,
      );
      assert.equal(
        (await pool.query("SELECT status FROM job_dispatch_outbox")).rows[0]
          .status,
        "PENDING",
      );
      const after = start(
        "dispatcher",
        "",
        "after_publish_before_dispatch_commit",
      );
      await after.marker();
      await kill(after.child);
      assert.equal(
        (await broker.channel.checkQueue("summaries")).messageCount,
        1,
      );
      const normal = start("dispatcher");
      await until(
        async () =>
          (await pool.query("SELECT status FROM job_dispatch_outbox")).rows[0]
            .status,
        (v) => v === "SENT",
      );
      await kill(normal.child);
      assert.equal(
        (await broker.channel.checkQueue("summaries")).messageCount,
        2,
      );
      const a = await broker.channel.get("summaries", { noAck: true }),
        b = await broker.channel.get("summaries", { noAck: true });
      assert(a && b);
      assert.equal(a.properties.messageId, b.properties.messageId);
      assert.equal(a.properties.messageId, job.message_id);
    } finally {
      await broker.connection.close();
    }
  });
  await test("CACHE_AND_CREDENTIALS", async () => {
    const id = await seed(),
      url = "https://www.youtube.com/watch?v=JnfBXjWm7hc";
    await pool.query("UPDATE videos SET canonical_url=$1 WHERE id=$2", [
      url,
      "V7",
    ]);
    await pool.query(
      "INSERT INTO youtube_caption_cache(youtube_id,requested_language,metadata,transcript) VALUES($1,$2,$3,$4)",
      [
        "JnfBXjWm7hc",
        "vi",
        { title: "Cached", channel: "Fixture", duration: 60 },
        {
          text: "Cached transcript",
          segments: [],
          source: "youtube_manual",
          language: "vi",
        },
      ],
    );
    const { getTranscript } = await import(
      "../../apps/worker/src/transcripts/youtube.js"
    );
    const j = (await pool.query("SELECT * FROM jobs WHERE id=$1", [id]))
      .rows[0];
    const t = await getTranscript(j);
    assert.equal(t.text, "Cached transcript");
    assert.equal(
      (
        await pool.query(
          "SELECT * FROM process_events WHERE event='TRANSCRIPT_CACHE_HIT'",
        )
      ).rowCount,
      1,
    );
    assert.equal(
      (
        await pool.query(
          "SELECT * FROM process_events WHERE event='YOUTUBE_FETCH_STARTED'",
        )
      ).rowCount,
      0,
    );
    const key = "offline-key-never-sent";
    const encryptedJob = await createJob(
      "V7",
      "QUEUE",
      "real",
      { language: "vi", length: "short" },
      undefined,
      { event_fixture: true },
      {
        apiKey: key,
        config: {
          credential_source: "user",
          api_style: "responses",
          base_url: "https://api.river.ai/v1",
          model: "test",
        },
      },
    );
    const credential = (
      await pool.query("SELECT * FROM job_credentials WHERE job_id=$1", [
        encryptedJob.id,
      ])
    ).rows[0];
    const { openCredential } = await import(
      "../../packages/shared/src/crypto.js"
    );
    assert.equal(openCredential(credential, encryptedJob.id), key);
    assert(!JSON.stringify(credential).includes(key));
    await complete(encryptedJob.id);
    assert.equal(
      (
        await pool.query("SELECT * FROM job_credentials WHERE job_id=$1", [
          encryptedJob.id,
        ])
      ).rowCount,
      0,
    );
  });
  await test("CALL_BUDGET", async () => {
    await pool.query(
      "INSERT INTO videos(id,source,external_video_id,title) VALUES('budget','fixture','budget','Budget fixture')",
    );
    const j = await createJob(
      "budget",
      "QUEUE",
      "real",
      { language: "vi", length: "short" },
      undefined,
      { event_fixture: true, max_llm_calls: 1 },
    );
    const attempt = (
      await pool.query(
        "INSERT INTO processing_attempts(job_id,message_id,attempt_no,replay_generation,worker_id) VALUES($1,$2,1,0,'test') RETURNING id",
        [j.id, j.message_id],
      )
    ).rows[0];
    const { reserveInvocation } = await import(
      "../../apps/worker/src/summarizers/openai.js"
    );
    await reserveInvocation(j, attempt.id, "fixture", "none");
    await assert.rejects(
      () => reserveInvocation(j, attempt.id, "fixture", "none"),
      (e: any) => e.code === "LLM_BUDGET_LIMIT",
    );
    await pool.query("DELETE FROM llm_invocations WHERE job_id=$1", [j.id]);
  });
  assert.equal(
    Number(
      (await pool.query("SELECT count(*) FROM llm_invocations")).rows[0].count,
    ),
    0,
  );
  console.log(
    "All Block-09 transaction/HTTP/broker cases passed. No LLM calls.",
  );
} finally {
  for (const c of [...children]) await kill(c);
  await mkdir("test-results/block09", { recursive: true });
  await writeFile(
    "test-results/block09/result.json",
    JSON.stringify(
      { suite: "block09", at: new Date().toISOString(), records },
      null,
      2,
    ),
  );
  await pool.end();
  await libraryPool.end();
  for (const name of dbNames) {
    await admin.query(
      "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname=$1 AND pid<>pg_backend_pid()",
      [name],
    );
    await admin.query('DROP DATABASE "' + name + '"');
  }
  await admin.end();
  await managementCall("/api/vhosts/" + vhost, "DELETE");
}
