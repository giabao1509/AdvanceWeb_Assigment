import "dotenv/config";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { pool } from "../../packages/database/src/db.js";
import { youtubeUrl } from "../../packages/shared/src/validation.js";
export function requireRealRun() {
  if (
    process.env.LAB_ALLOW_PAID !== "true" &&
    !process.argv.includes("--allow-paid")
  )
    throw new Error(
      "Các case dùng API thật. Thêm --allow-paid để chạy có chủ đích; unit/contract không generation vẫn chạy offline.",
    );
}
import {
  queueSnapshot,
  openBroker,
} from "../../packages/messaging/src/broker.js";
export const base = process.env.API_URL || "http://127.0.0.1:3000";
export const token = process.env.LAB_TEST_TOKEN || "";
export async function request(path: string, body?: unknown) {
  const start = performance.now();
  const response = await fetch(`${base}${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: { "content-type": "application/json", "x-lab-token": token },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(360000),
  });
  return {
    status: response.status,
    body: await response.json(),
    latency_ms: performance.now() - start,
  };
}
export async function faults(
  runId: string,
  policy: Record<string, unknown> = {},
) {
  await pool.query(
    "INSERT INTO lab_runs(run_id,execution_id,policy,max_real_calls) VALUES($1,$2,$3,$4) ON CONFLICT(run_id) DO UPDATE SET policy=excluded.policy",
    [
      runId,
      process.env.TEST_EXECUTION_ID || null,
      { statuses: [200], ...policy },
      Number(process.env.LAB_MAX_REAL_CALLS || 30),
    ],
  );
}
export async function until<T>(
  fn: () => Promise<T>,
  check: (value: T) => boolean,
  timeout = 1200000,
): Promise<T> {
  const start = Date.now();
  for (;;) {
    const v = await fn();
    if (check(v)) return v;
    if (Date.now() - start > timeout)
      throw new Error("Timed out waiting for observed state");
    await new Promise((r) => setTimeout(r, 500));
  }
}
export async function done(id: string) {
  return until(
    () => request(`/summaries/${id}`),
    (r) => r.body.status !== "QUEUED",
  );
}
export async function video(id: string, audio = true) {
  const url = youtubeUrl(
    process.env.LAB_VIDEO_URL || "https://www.youtube.com/watch?v=JnfBXjWm7hc",
  );
  await pool.query(
    "INSERT INTO videos(id,source,external_video_id,title,has_audio,duration_sec,canonical_url) VALUES($1,'fixture',$1,$1,$2,60,$3) ON CONFLICT(id) DO NOTHING",
    [id, audio, url.canonical],
  );
  return id;
}
export async function submit(
  runId: string,
  execution = "QUEUE",
  videoId = "QUEUE",
  extra = {},
) {
  requireRealRun();
  if (["QUEUE", "V7", "V9", "V_NO_TRANSCRIPT"].includes(videoId)) {
    const template = videoId;
    videoId = await video(`${runId}:${template}`, template !== "V9");
    if (template === "V_NO_TRANSCRIPT")
      await pool.query("UPDATE videos SET has_transcript=false WHERE id=$1", [
        videoId,
      ]);
  }
  return request("/summaries", {
    video_id: videoId,
    execution_mode: execution,
    test_run_id: runId,
    ...extra,
  });
}
export async function dbSnapshot(ids: string[]) {
  return {
    jobs: (
      await pool.query(
        "SELECT * FROM jobs WHERE id=ANY($1::text[]) ORDER BY created_at",
        [ids],
      )
    ).rows,
    summaries: (
      await pool.query(
        "SELECT * FROM summaries WHERE job_id=ANY($1::text[]) ORDER BY version",
        [ids],
      )
    ).rows,
    attempts: (
      await pool.query(
        "SELECT * FROM processing_attempts WHERE job_id=ANY($1::text[]) ORDER BY id",
        [ids],
      )
    ).rows,
    events: (
      await pool.query(
        "SELECT * FROM process_events WHERE job_id=ANY($1::text[]) ORDER BY id",
        [ids],
      )
    ).rows,
    replays: (
      await pool.query(
        "SELECT * FROM replay_events WHERE job_id=ANY($1::text[]) ORDER BY id",
        [ids],
      )
    ).rows,
  };
}
export async function providerSnapshot(ids: string[]) {
  return (
    await pool.query(
      "SELECT * FROM llm_invocations WHERE job_id=ANY($1::text[]) ORDER BY id",
      [ids],
    )
  ).rows;
}
export async function dlqMessages() {
  const b = await openBroker();
  try {
    const size = (await b.channel.checkQueue("summaries.dlq")).messageCount;
    const rows = [];
    for (let n = 0; n < size; n++) {
      const m = await b.channel.get("summaries.dlq", { noAck: false });
      if (!m) break;
      rows.push({
        message_id: m.properties.messageId,
        headers: m.properties.headers,
        payload: JSON.parse(m.content.toString()),
        persistent: m.properties.deliveryMode === 2,
      });
    }
    return rows;
  } finally {
    await b.connection.close();
  }
}
export async function pendingMessages() {
  const b = await openBroker();
  try {
    const size = (await b.channel.checkQueue("summaries")).messageCount;
    const rows = [];
    for (let n = 0; n < size; n++) {
      const m = await b.channel.get("summaries", { noAck: false });
      if (!m) break;
      rows.push({
        message_id: m.properties.messageId,
        persistent: m.properties.deliveryMode === 2,
        payload: JSON.parse(m.content.toString()),
      });
    }
    return rows;
  } finally {
    await b.channel.close().catch(() => {});
    await b.connection.close();
  }
}
export async function queues() {
  const amqp = await queueSnapshot().catch(() => null);
  let management: unknown = null;
  try {
    const u = new URL(
      process.env.RABBITMQ_URL || "amqp://broker:broker@127.0.0.1:56728",
    );
    const r = await fetch(
      `${process.env.RABBITMQ_MANAGEMENT_URL || "http://127.0.0.1:15678"}/api/queues/%2F`,
      {
        headers: {
          authorization: `Basic ${Buffer.from(`${decodeURIComponent(u.username)}:${decodeURIComponent(u.password)}`).toString("base64")}`,
        },
        signal: AbortSignal.timeout(3000),
      },
    );
    if (r.ok)
      management = (await r.json()).map((q: any) => ({
        name: q.name,
        messages_ready: q.messages_ready,
        messages_unacknowledged: q.messages_unacknowledged,
        messages: q.messages,
        consumers: q.consumers,
        durable: q.durable,
        arguments: q.arguments,
      }));
  } catch {}
  return { captured_at: new Date().toISOString(), amqp, management };
}
export class Evidence {
  run_id: string;
  ids: string[] = [];
  assertions: {
    name: string;
    passed: boolean;
    expected: unknown;
    actual: unknown;
  }[] = [];
  actual: Record<string, unknown> = {};
  expected: Record<string, unknown> = {};
  process_events: unknown[] = [];
  snapshots: Record<string, unknown> = {};
  created_at = new Date().toISOString();
  constructor(
    public case_id: string,
    public execution_mode: string,
  ) {
    this.run_id = `${case_id}-${randomUUID()}`;
  }
  assert(name: string, passed: boolean, expected: unknown, actual: unknown) {
    this.assertions.push({ name, passed, expected, actual });
  }
  async snapshot(name: string) {
    this.snapshots[name] = {
      db: await dbSnapshot(this.ids),
      queues: await queues(),
      real_provider: await providerSnapshot(this.ids),
      transcripts: (
        await pool.query(
          "SELECT job_id,source_type,language,char_length(text) AS chars,content_hash FROM transcripts WHERE job_id=ANY($1::text[])",
          [this.ids],
        )
      ).rows,
      injected_faults: (
        await pool.query(
          "SELECT * FROM process_events WHERE job_id=ANY($1::text[]) AND event='LAB_FAULT_INJECTED' ORDER BY id",
          [this.ids],
        )
      ).rows,
      captured_at: new Date().toISOString(),
    };
  }
  async save(error?: unknown) {
    if (error)
      this.assert(
        "runner completed",
        false,
        "no exception",
        error instanceof Error ? error.message : String(error),
      );
    await this.snapshot("final").catch((e) =>
      this.assert("snapshot captured", false, true, String(e)),
    );
    const status =
      this.assertions.length > 0 && this.assertions.every((a) => a.passed)
        ? "PASS"
        : "FAIL";
    const dir = `test-results/runs/${this.run_id}`;
    await mkdir(dir, { recursive: true });
    const result = {
      run_id: this.run_id,
      execution_id: process.env.TEST_EXECUTION_ID || null,
      case_id: this.case_id,
      application_version: this.execution_mode,
      execution_mode: this.execution_mode,
      provider_mode: "real",
      input_source: (this.snapshots.final as any)?.transcripts?.length
        ? "youtube_captions"
        : "not_loaded",
      fault_source: (this.snapshots.final as any)?.injected_faults?.length
        ? "lab_injection_before_provider"
        : "none",
      status,
      created_at: this.created_at,
      finished_at: new Date().toISOString(),
      expected: this.expected,
      actual: this.actual,
      assertions: this.assertions,
      evidence: {
        job_ids: this.ids,
        process_events: this.process_events,
        artifacts: ["snapshots.json", "result.json"],
      },
    };
    await writeFile(
      `${dir}/snapshots.json`,
      JSON.stringify(this.snapshots, null, 2),
    );
    await writeFile(`${dir}/result.json`, JSON.stringify(result, null, 2));
    let latest: Record<string, unknown> = {};
    try {
      latest = JSON.parse(await readFile("test-results/latest.json", "utf8"));
    } catch {}
    latest[this.case_id] = result;
    await writeFile(
      "test-results/latest.json",
      JSON.stringify(latest, null, 2),
    );
    console.log(
      JSON.stringify({
        case_id: this.case_id,
        status,
        run_id: this.run_id,
        assertions: this.assertions.length,
      }),
    );
    return status === "PASS";
  }
}
