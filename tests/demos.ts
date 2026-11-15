import { pool } from "../packages/database/src/db.js";
import {
  requireRealRun,
  Evidence,
  request,
  faults,
  submit,
  done,
  until,
  dbSnapshot,
  providerSnapshot,
  pendingMessages,
  queues,
} from "./helpers/lab.js";
import { docker, inspect } from "./helpers/docker.js";
requireRealRun();
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function workersReady() {
  await until(
    () => request("/health"),
    (r) => r.body.workers?.filter((w: any) => w.healthy).length === 2,
    30000,
  );
}
async function crash(e: Evidence, marker: string) {
  try {
    await faults(e.run_id);
    await docker(e, ["stop", "-t", "1", "worker-2"]);
    const r = await submit(e.run_id, "QUEUE", "QUEUE", {
      test_config: { crash_marker: marker },
    });
    if (r.status !== 202) throw new Error(`Submission ${r.status}`);
    e.ids = [r.body.job_id];
    const marked = await until(
      () => dbSnapshot(e.ids),
      (d) => d.events.some((x) => x.event === "CRASH_MARKER"),
    );
    const target = marked.events.find(
      (x) => x.event === "CRASH_MARKER",
    ).worker_id;
    await inspect(e, target);
    const observed = await docker(e, [
      "exec",
      "-T",
      "rabbitmq",
      "rabbitmqctl",
      "list_queues",
      "name",
      "messages_ready",
      "messages_unacknowledged",
      "--formatter",
      "json",
    ]);
    const brokerQueues = JSON.parse(observed.stdout);
    e.snapshots.unacked = {
      captured_at: new Date().toISOString(),
      rabbitmqctl: brokerQueues,
    };
    e.assert(
      "broker observes unacked delivery at marker",
      brokerQueues.some(
        (q: any) => q.name === "summaries" && q.messages_unacknowledged >= 1,
      ),
      true,
      brokerQueues,
    );
    await e.snapshot("marker_before_kill");
    await docker(e, ["kill", "-s", "SIGKILL", target]);
    const killed = await inspect(e, target);
    await until(
      () => queues(),
      (q) =>
        (q.amqp as any[])?.some(
          (x) => x.name === "summaries" && x.messageCount >= 1,
        ),
      15000,
    );
    await e.snapshot("container_killed");
    const before = await dbSnapshot(e.ids),
      beforeCalls = await providerSnapshot(e.ids);
    const isCommitted = marker === "after_commit_before_ack";
    e.assert(
      "container actually killed with SIGKILL",
      killed.state.includes("|exited|137|"),
      137,
      killed.state,
    );
    e.assert(
      "snapshot at crash boundary",
      before.jobs[0].status === (isCommitted ? "DONE" : "QUEUED") &&
        before.summaries.length === (isCommitted ? 1 : 0) &&
        beforeCalls.length === (marker === "before_llm_call" ? 0 : 1),
      {
        status: isCommitted ? "DONE" : "QUEUED",
        summaries: isCommitted ? 1 : 0,
        real_calls: marker === "before_llm_call" ? 0 : 1,
      },
      {
        status: before.jobs[0].status,
        summaries: before.summaries.length,
        real_calls: beforeCalls.length,
      },
    );
    await docker(e, ["start", "worker-2"]);
    await until(
      () => dbSnapshot(e.ids),
      (d) =>
        d.jobs[0].status === "DONE" &&
        d.attempts.some((a) => a.redelivered && a.finished_at),
      360000,
    );
    await until(
      () => dbSnapshot(e.ids),
      (d) => d.events.some((x) => x.event === "ACK_SENT"),
    );
    const after = await dbSnapshot(e.ids),
      calls = await providerSnapshot(e.ids);
    const expectedCalls = marker === "after_llm_before_commit" ? 2 : 1;
    e.expected = {
      marker,
      summary_count: 1,
      llm_call_count: expectedCalls,
      redelivered: true,
    };
    e.actual = {
      job_status: after.jobs[0].status,
      summary_count: after.summaries.length,
      llm_call_count: calls.length,
      attempt_results: after.attempts.map((a) => a.result),
    };
    e.assert(
      "redelivery completes with one summary",
      after.jobs[0].status === "DONE" &&
        after.summaries.length === 1 &&
        after.attempts.some((a) => a.redelivered),
      true,
      e.actual,
    );
    e.assert(
      "real provider calls expose external-call boundary",
      calls.length === expectedCalls,
      expectedCalls,
      calls.length,
    );
    e.assert(
      "attempt history explains recovery",
      after.attempts.some(
        (a) => a.result === (isCommitted ? "DUPLICATE" : "CRASHED"),
      ),
      isCommitted ? "DUPLICATE" : "CRASHED",
      after.attempts.map((a) => a.result),
    );
  } finally {
    await docker(e, ["start", "worker-1", "worker-2"], true);
    await workersReady().catch(() => {});
  }
}
async function f6(e: Evidence) {
  try {
    await faults(e.run_id);
    await docker(e, ["stop", "-t", "1", "worker-1", "worker-2"]);
    const accepted = [];
    for (let i = 0; i < 5; i++) {
      const r = await submit(e.run_id, "QUEUE");
      if (r.status !== 202) throw new Error("Pending job not confirmed");
      accepted.push(r.body);
      e.ids.push(r.body.job_id);
    }
    const pendingBefore = await pendingMessages();
    e.snapshots.pending_before_restart = pendingBefore;
    await e.snapshot("five_pending");
    await inspect(e, "rabbitmq");
    await docker(e, ["stop", "-t", "2", "rabbitmq"]);
    await inspect(e, "rabbitmq");
    const unavailable = await submit(e.run_id, "QUEUE");
    const downJob = (
      await pool.query(
        "SELECT * FROM jobs WHERE test_run_id=$1 AND NOT(id=ANY($2::text[])) ORDER BY created_at DESC LIMIT 1",
        [e.run_id, e.ids],
      )
    ).rows[0];
    if (downJob) e.ids.push(downJob.id);
    await e.snapshot("broker_down");
    e.assert(
      "broker unavailable returns 503 with persisted orphan",
      unavailable.status === 503 &&
        downJob?.status === "QUEUED" &&
        !downJob?.published_at,
      503,
      unavailable,
    );
    await docker(e, ["start", "rabbitmq"]);
    await until(
      () => request("/health"),
      (r) => r.body.rabbitmq === "ok",
      45000,
    );
    const pendingAfter = await pendingMessages();
    e.snapshots.pending_after_restart = pendingAfter;
    await e.snapshot("broker_restarted_workers_stopped");
    e.assert(
      "five confirmed persistent messages survive restart",
      accepted.every(
        (j) =>
          pendingBefore.some(
            (m) => m.message_id === j.message_id && m.persistent,
          ) &&
          pendingAfter.some(
            (m) => m.message_id === j.message_id && m.persistent,
          ),
      ),
      5,
      pendingAfter.map((m) => m.message_id),
    );
    await docker(e, ["start", "worker-1", "worker-2"]);
    await Promise.all(accepted.map((j) => done(j.job_id)));
    const finished = await dbSnapshot(accepted.map((j) => j.job_id));
    e.assert(
      "five accepted jobs finish after worker restart",
      finished.jobs.every((j) => j.status === "DONE") &&
        finished.summaries.length === 5,
      5,
      finished.summaries.length,
    );
    const pendingRequest = submit(e.run_id, "QUEUE", "QUEUE", {
      test_config: { crash_marker: "after_job_commit_before_publish" },
    }).catch((err) => ({
      status: 0,
      body: { code: "CONNECTION_CLOSED" },
      latency_ms: 0,
    }));
    const marked = await until(
      async () => {
        const ids = (
          await pool.query("SELECT id FROM jobs WHERE test_run_id=$1", [
            e.run_id,
          ])
        ).rows.map((r) => r.id);
        return dbSnapshot(ids);
      },
      (d) => d.events.some((x) => x.event === "CRASH_MARKER"),
    );
    const gapId = marked.events.find((x) => x.event === "CRASH_MARKER").job_id;
    e.ids.push(gapId);
    await e.snapshot("api_after_job_commit_before_publish");
    await inspect(e, "api");
    await docker(e, ["kill", "-s", "SIGKILL", "api"]);
    const killed = await inspect(e, "api");
    await pendingRequest;
    await e.snapshot("api_killed");
    await docker(e, ["start", "api"]);
    await until(
      () =>
        request("/health").catch(() => ({
          status: 0,
          body: {},
          latency_ms: 0,
        })),
      (r) => r.status === 200,
      30000,
    );
    await sleep(300);
    await docker(e, ["stop", "-t", "1", "worker-1", "worker-2"]);
    const queue = await pendingMessages();
    e.snapshots.main_after_api_restart = queue;
    const gaps = await dbSnapshot([downJob.id, gapId]);
    e.expected = {
      pending_survive: 5,
      broker_down_http: 503,
      dual_write_gap: true,
    };
    e.actual = {
      confirmed_jobs_done: 5,
      broker_down_http: unavailable.status,
      orphan_job_ids: gaps.jobs.map((j) => j.id),
      orphan_statuses: gaps.jobs.map((j) => j.status),
      orphan_attempts: gaps.attempts.length,
    };
    e.assert(
      "API killed at real dual-write boundary",
      killed.state.includes("|exited|137|"),
      137,
      killed.state,
    );
    e.assert(
      "dual-write gap remains visible after restart",
      gaps.jobs.length === 2 &&
        gaps.jobs.every((j) => j.status === "QUEUED" && !j.published_at) &&
        gaps.attempts.length === 0 &&
        gaps.jobs.every(
          (j) => !queue.some((m) => m.message_id === j.message_id),
        ),
      true,
      e.actual,
    );
  } finally {
    await docker(e, ["start", "rabbitmq", "api", "worker-1", "worker-2"], true);
    await workersReady().catch(() => {});
  }
}
const cases: Record<string, (e: Evidence) => Promise<void>> = {
  F1: (e) => crash(e, "before_llm_call"),
  F5: (e) => crash(e, "after_commit_before_ack"),
  F8: (e) => crash(e, "after_llm_before_commit"),
  F6: f6,
};
let passed = true;
try {
  const selected = process.argv.slice(2).filter((x) => x !== "--allow-paid");
  for (const name of selected.length ? selected : ["F1", "F5", "F6", "F8"]) {
    if (!cases[name]) throw new Error(`Unknown demo ${name}`);
    const e = new Evidence(name, "QUEUE");
    let error;
    try {
      await workersReady();
      await cases[name](e);
    } catch (err) {
      error = err;
    }
    const logs = await docker(
      e,
      [
        "logs",
        "--no-color",
        "--since",
        e.created_at,
        "api",
        "worker-1",
        "worker-2",
        "rabbitmq",
      ],
      true,
    );
    e.snapshots.process_logs = { stdout: logs.stdout, stderr: logs.stderr };
    passed = (await e.save(error)) && passed;
  }
} finally {
  await pool.end();
}
if (!passed) process.exitCode = 1;
