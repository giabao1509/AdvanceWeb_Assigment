import { pool } from "../packages/database/src/db.js";
import { publish } from "../packages/messaging/src/broker.js";
import {
  requireRealRun,
  Evidence,
  request,
  faults,
  submit,
  done,
  until,
  video,
  dbSnapshot,
  providerSnapshot,
  dlqMessages,
} from "./helpers/lab.js";
requireRealRun();
const cases: Record<
  string,
  { mode: string; run: (e: Evidence) => Promise<void> }
> = {
  H0: {
    mode: "QUEUE",
    run: async (e) => {
      await faults(e.run_id);
      const response = await submit(e.run_id);
      e.ids.push(response.body.job_id);
      const at202 = await dbSnapshot(e.ids);
      await done(e.ids[0]);
      await until(
        () => dbSnapshot(e.ids),
        (s) => s.events.some((x) => x.event === "ACK_SENT"),
      );
      const db = await dbSnapshot(e.ids),
        calls = await providerSnapshot(e.ids);
      e.actual = {
        http_status: response.status,
        response_latency_ms: response.latency_ms,
        status_at_response: at202.jobs[0].status,
        job_status: db.jobs[0].status,
        attempt_count: db.attempts.length,
        llm_call_count: calls.length,
      };
      e.expected = {
        http_status: 202,
        attempt_count: 1,
        llm_call_count: 1,
        summary_count: 1,
      };
      e.assert(
        "202 before work completes",
        response.status === 202 && at202.jobs[0].status === "QUEUED",
        "202 / QUEUED",
        [response.status, at202.jobs[0].status],
      );
      e.assert(
        "publisher confirmed",
        db.events.some((x) => x.event === "PUBLISH_CONFIRMED"),
        true,
        db.events.map((x) => x.event),
      );
      e.assert(
        "one successful attempt / summary / call",
        db.attempts.length === 1 &&
          db.attempts[0].result === "SUCCEEDED" &&
          db.summaries.length === 1 &&
          calls.length === 1,
        [1, 1, 1],
        [db.attempts.length, db.summaries.length, calls.length],
      );
      const commit = db.events.find((x) => x.event === "SUMMARY_COMMITTED"),
        ack = db.events.find((x) => x.event === "ACK_SENT");
      e.assert(
        "ACK after commit",
        Boolean(commit && ack && ack.id > commit.id),
        true,
        [commit?.id, ack?.id],
      );
    },
  },
  H1: {
    mode: "QUEUE",
    run: async (e) => {
      await faults(e.run_id);
      const responses = await Promise.all(
        Array.from({ length: 20 }, () => submit(e.run_id)),
      );
      e.ids = responses.map((r) => r.body.job_id);
      await until(
        () => dbSnapshot(e.ids),
        (s) =>
          s.jobs.length === 20 && s.jobs.every((j) => j.status !== "QUEUED"),
      );
      await until(
        () => dbSnapshot(e.ids),
        (s) => s.events.filter((x) => x.event === "ACK_SENT").length === 20,
      );
      const before = await providerSnapshot(e.ids),
        raw = (await pool.query("SELECT * FROM jobs WHERE id=$1", [e.ids[0]]))
          .rows[0];
      await publish(raw);
      await until(
        () => dbSnapshot(e.ids),
        (s) => s.attempts.some((x) => x.result === "DUPLICATE"),
      );
      const db = await dbSnapshot(e.ids),
        calls = await providerSnapshot(e.ids),
        workers = [
          ...new Set(
            db.attempts
              .filter((x) => x.result === "SUCCEEDED")
              .map((x) => x.worker_id),
          ),
        ];
      e.expected = {
        done_jobs: 20,
        summary_count: 20,
        llm_call_count: 20,
        worker_count: 2,
      };
      e.actual = {
        done_jobs: db.jobs.filter((j) => j.status === "DONE").length,
        summary_count: db.summaries.length,
        llm_call_count: calls.length,
        workers,
      };
      e.assert(
        "20 jobs accepted and done",
        responses.every((r) => r.status === 202) &&
          db.jobs.every((j) => j.status === "DONE"),
        20,
        e.actual.done_jobs,
      );
      e.assert(
        "both workers process jobs",
        workers.includes("worker-1") && workers.includes("worker-2"),
        2,
        workers,
      );
      e.assert(
        "one summary and success per job",
        db.summaries.length === 20 &&
          e.ids.every(
            (id) =>
              db.attempts.filter(
                (a) => a.job_id === id && a.result === "SUCCEEDED",
              ).length === 1,
          ),
        20,
        db.summaries.length,
      );
      e.assert(
        "duplicate delivery does not call LLM again",
        before.length === 20 && calls.length === 20,
        20,
        calls.length,
      );
    },
  },
  F7: {
    mode: "QUEUE",
    run: async (e) => {
      const id = await video(`V7-${e.run_id}`);
      await faults(e.run_id, { wait_for_newer_version: true });
      const first = await submit(e.run_id, "QUEUE", id),
        second = await submit(e.run_id, "QUEUE", id);
      e.ids = [first.body.job_id, second.body.job_id];
      await done(e.ids[1]);
      const interim = await request(`/videos/${id}/summary`);
      await e.snapshot("version2_done_first");
      await done(e.ids[0]);
      const current = await request(`/videos/${id}/summary`);
      const db = await dbSnapshot(e.ids);
      e.expected = { current_version: 2, completion_order: [2, 1] };
      e.actual = {
        current_version: current.body.version,
        completion_order: db.summaries
          .slice()
          .sort(
            (a, b) =>
              new Date(a.created_at).getTime() -
              new Date(b.created_at).getTime(),
          )
          .map((x) => x.version),
      };
      e.assert(
        "newer version finishes first",
        db.summaries.length === 2 &&
          new Date(db.summaries[1].created_at) <
            new Date(db.summaries[0].created_at),
        [2, 1],
        e.actual.completion_order,
      );
      e.assert(
        "current summary remains highest DONE",
        interim.body.version === 2 && current.body.version === 2,
        2,
        current.body.version,
      );
    },
  },
};
cases.F2 = {
  mode: "QUEUE",
  run: async (e) => {
    await faults(e.run_id, {
      statuses: [429, e.case_id === "F2_MIXED" ? 503 : 429, 200],
    });
    const response = await submit(e.run_id, "QUEUE");
    e.ids = [response.body.job_id];
    await done(e.ids[0]);
    const db = await dbSnapshot(e.ids),
      calls = await providerSnapshot(e.ids);
    const delays = db.attempts
      .slice(1)
      .map(
        (a, i) =>
          new Date(a.started_at).getTime() -
          new Date(db.attempts[i].finished_at).getTime(),
      );
    e.expected = {
      attempt_count: 3,
      job_status: "DONE",
      faults: [429, e.case_id === "F2_MIXED" ? 503 : 429, 200],
      retry_delays_ms: [1000, 3000],
    };
    e.actual = {
      attempt_count: db.attempts.length,
      job_status: db.jobs[0].status,
      llm_call_count: calls.length,
      retry_delays_ms: delays,
      faults: db.attempts.map((a) =>
        a.error_code?.startsWith("LAB_INJECTED_")
          ? Number(a.error_code.split("_").at(-1))
          : calls.find((c) => c.attempt_id === a.id)?.http_status,
      ),
    };
    e.assert(
      "two transient errors then success",
      db.attempts.map((a) => a.result).join(",") ===
        "TRANSIENT_ERROR,TRANSIENT_ERROR,SUCCEEDED",
      ["TRANSIENT_ERROR", "TRANSIENT_ERROR", "SUCCEEDED"],
      db.attempts.map((a) => a.result),
    );
    e.assert(
      "retry delays follow TTL without busy loop",
      delays.length === 2 &&
        delays[0] >= 900 &&
        delays[0] < 6000 &&
        delays[1] >= 2900 &&
        delays[1] < 9000,
      [1000, 3000],
      delays,
    );
    e.assert(
      "one summary from one successful real provider call",
      db.summaries.length === 1 &&
        calls.length === 1 &&
        calls[0].outcome === "SUCCEEDED",
      [1, 1],
      [db.summaries.length, calls.length],
    );
    e.assert(
      "injected errors followed by real provider success",
      JSON.stringify(e.actual.faults) === JSON.stringify(e.expected.faults),
      e.expected.faults,
      e.actual.faults,
    );
  },
};
cases.V9 = {
  mode: "QUEUE",
  run: async (e) => {
    await faults(e.run_id);
    const r = await submit(e.run_id, "QUEUE", "V9");
    e.ids = [r.body.job_id];
    await until(
      () => dbSnapshot(e.ids),
      (d) =>
        d.jobs[0].stage === "DEAD_LETTERED" &&
        d.events.some((x) => x.event === "ACK_SENT"),
    );
    const db = await dbSnapshot(e.ids),
      calls = await providerSnapshot(e.ids),
      messages = (await dlqMessages()).filter(
        (m) => m.message_id === r.body.message_id,
      );
    e.snapshots.dlq = messages;
    e.expected = {
      attempt_count: 1,
      llm_call_count: 0,
      error_code: "NO_AUDIO",
      dlq_message_count: 1,
    };
    e.actual = {
      job_status: db.jobs[0].status,
      attempt_count: db.attempts.length,
      llm_call_count: calls.length,
      dlq_message_count: messages.length,
    };
    e.assert(
      "permanent NO_AUDIO without LLM",
      db.attempts.length === 1 &&
        db.attempts[0].result === "PERMANENT_ERROR" &&
        db.attempts[0].error_code === "NO_AUDIO" &&
        calls.length === 0,
      [1, "NO_AUDIO", 0],
      [db.attempts.length, db.attempts[0].error_code, calls.length],
    );
    e.assert(
      "DLQ contains persistent message and error metadata",
      messages.length === 1 &&
        messages[0].persistent &&
        messages[0].headers?.error_code === "NO_AUDIO" &&
        messages[0].headers?.attempt_count === 1 &&
        Boolean(messages[0].headers?.correlation_id),
      true,
      messages,
    );
  },
};
cases.F3 = {
  mode: "QUEUE",
  run: async (e) => {
    await faults(e.run_id);
    const r = await submit(e.run_id, "QUEUE", "V_NO_TRANSCRIPT");
    e.ids = [r.body.job_id];
    await until(
      () => dbSnapshot(e.ids),
      (d) =>
        d.jobs[0].stage === "DEAD_LETTERED" &&
        d.events.some((x) => x.event === "ACK_SENT"),
    );
    const db = await dbSnapshot(e.ids),
      calls = await providerSnapshot(e.ids),
      messages = (await dlqMessages()).filter(
        (m) => m.message_id === r.body.message_id,
      );
    e.snapshots.dlq = messages;
    e.expected = {
      attempt_count: 1,
      llm_call_count: 0,
      error_code: "NO_TRANSCRIPT",
      dlq_message_count: 1,
    };
    e.actual = {
      job_status: db.jobs[0].status,
      attempt_count: db.attempts.length,
      llm_call_count: calls.length,
      dlq_message_count: messages.length,
    };
    e.assert(
      "permanent NO_TRANSCRIPT without LLM",
      db.attempts.length === 1 &&
        db.attempts[0].result === "PERMANENT_ERROR" &&
        db.attempts[0].error_code === "NO_TRANSCRIPT" &&
        calls.length === 0,
      [1, "NO_TRANSCRIPT", 0],
      [db.attempts.length, db.attempts[0].error_code, calls.length],
    );
    e.assert(
      "DLQ contains persistent message and error metadata",
      messages.length === 1 &&
        messages[0].persistent &&
        messages[0].headers?.error_code === "NO_TRANSCRIPT" &&
        messages[0].headers?.attempt_count === 1 &&
        Boolean(messages[0].headers?.correlation_id),
      true,
      messages,
    );
  },
};
cases.F4 = {
  mode: "QUEUE",
  run: async (e) => {
    await faults(e.run_id, { statuses: [503] });
    const r = await submit(e.run_id, "QUEUE");
    e.ids = [r.body.job_id];
    await until(
      () => dbSnapshot(e.ids),
      (d) =>
        d.jobs[0].stage === "DEAD_LETTERED" &&
        d.events.some((x) => x.event === "ACK_SENT"),
    );
    const exhausted = await dbSnapshot(e.ids),
      calls = await providerSnapshot(e.ids),
      dlq = await dlqMessages();
    const target = dlq.filter((m) => m.message_id === r.body.message_id);
    e.snapshots.dlq_before_replay = dlq;
    await e.snapshot("exhausted");
    const delays = exhausted.attempts
      .slice(1)
      .map(
        (a, i) =>
          new Date(a.started_at).getTime() -
          new Date(exhausted.attempts[i].finished_at).getTime(),
      );
    e.assert(
      "four attempts then DLQ",
      exhausted.attempts.length === 4 &&
        calls.length === 0 &&
        target.length === 1 &&
        target[0].headers?.attempt_count === 4,
      [4, 0, 1],
      [exhausted.attempts.length, calls.length, target.length],
    );
    e.assert(
      "1/3/9s backoff",
      delays.length === 3 &&
        delays.every(
          (d, i) => d >= [900, 2900, 8900][i] && d < [6000, 9000, 15000][i],
        ),
      [1000, 3000, 9000],
      delays,
    );
    await faults(e.run_id);
    const replay = await request(`/admin/dlq/${r.body.message_id}/replay`, {
      reason: "F4 controlled recovery",
    });
    await done(e.ids[0]);
    const realCalls = await providerSnapshot(e.ids);
    const after = await dbSnapshot(e.ids),
      remaining = await dlqMessages();
    e.snapshots.dlq_after_replay = remaining;
    e.expected = {
      attempts_before_replay: 4,
      attempts_after_replay: 5,
      message_id_preserved: true,
    };
    e.actual = {
      attempts_before_replay: 4,
      retry_delays_ms: delays,
      attempts_after_replay: after.attempts.length,
      replay_generation: after.jobs[0].replay_generation,
      job_status: after.jobs[0].status,
      real_calls_after_replay: realCalls.length,
    };
    e.assert(
      "replay preserves ID, history and increments generation",
      replay.status === 200 &&
        replay.body.message_id === r.body.message_id &&
        after.attempts.length === 5 &&
        after.attempts[4].attempt_no === 5 &&
        after.attempts[4].replay_generation === 1 &&
        after.jobs[0].status === "DONE" &&
        realCalls.length === 1 &&
        realCalls[0].outcome === "SUCCEEDED",
      true,
      replay.body,
    );
    e.assert(
      "replay removes only target DLQ delivery",
      !remaining.some((m) => m.message_id === r.body.message_id) &&
        dlq
          .filter((m) => m.message_id !== r.body.message_id)
          .every((m) => remaining.some((n) => n.message_id === m.message_id)),
      true,
      remaining.map((m) => m.message_id),
    );
  },
};
cases.NO_TRANSCRIPT = {
  mode: "QUEUE",
  run: async (e) => {
    await faults(e.run_id);
    const synchronous = await request("/baseline/summaries", {
      video_id: "V_NO_TRANSCRIPT",
      test_run_id: e.run_id,
    });
    const inlineJob = (
      await pool.query(
        "SELECT id FROM jobs WHERE test_run_id=$1 AND execution_mode='SYNC'",
        [e.run_id],
      )
    ).rows[0];
    e.ids.push(inlineJob.id);
    const inlineSnapshot = await dbSnapshot([inlineJob.id]);
    e.assert(
      "SYNC: permanent NO_TRANSCRIPT returned synchronously without broker",
      synchronous.status === 422 &&
        synchronous.body.code === "NO_TRANSCRIPT" &&
        inlineSnapshot.attempts.length === 1 &&
        inlineSnapshot.jobs[0].message_id === null,
      [422, "NO_TRANSCRIPT", 1],
      [
        synchronous.status,
        synchronous.body.code,
        inlineSnapshot.attempts.length,
      ],
    );
    for (const execution of ["QUEUE"]) {
      await faults(e.run_id);
      const r = await submit(e.run_id, execution, "V_NO_TRANSCRIPT");
      e.ids.push(r.body.job_id);
      await until(
        () => dbSnapshot([r.body.job_id]),
        (d) =>
          d.jobs[0].stage === "DEAD_LETTERED" &&
          d.events.some((x) => x.event === "ACK_SENT"),
      );
      const db = await dbSnapshot([r.body.job_id]),
        calls = await providerSnapshot([r.body.job_id]);
      e.assert(
        `${execution}: NO_TRANSCRIPT permanent, one attempt, no LLM or retry`,
        db.attempts.length === 1 &&
          db.attempts[0].error_type === "PermanentError" &&
          db.attempts[0].error_code === "NO_TRANSCRIPT" &&
          calls.length === 0 &&
          !db.events.some((x) => x.event === "RETRY_CONFIRMED"),
        [1, "NO_TRANSCRIPT", 0],
        [db.attempts.length, db.attempts[0].error_code, calls.length],
      );
    }
    e.expected = { policy: "PermanentError(NO_TRANSCRIPT), no retry, no ASR" };
    e.actual = { validated_modes: ["SYNC", "QUEUE"] };
  },
};
cases.MODE_POLICY = {
  mode: "QUEUE",
  run: async (e) => {
    await faults(e.run_id, { statuses: [503] });
    const failed = await submit(e.run_id, "QUEUE");
    e.ids = [failed.body.job_id];
    await done(e.ids[0]);
    const db = await dbSnapshot(e.ids);
    e.assert(
      "QUEUE uses four turns and three retries",
      db.attempts.length === 4 &&
        db.events.filter((x) => x.event === "RETRY_CONFIRMED").length === 3,
      4,
      db.attempts.length,
    );
    await faults(e.run_id, { statuses: [200] });
    const replay = await request(
      `/admin/dlq/${failed.body.message_id}/replay`,
      { reason: "Policy check: clear transient fault" },
    );
    await done(e.ids[0]);
    const after = await dbSnapshot(e.ids);
    e.assert(
      "QUEUE replay retains job and completes",
      replay.status === 200 &&
        after.jobs[0].status === "DONE" &&
        after.summaries.length === 1,
      true,
      after.jobs[0].status,
    );
    e.expected = { modes: ["SYNC", "QUEUE"], queue_retry: true };
    e.actual = {
      attempts: after.attempts.length,
      status: after.jobs[0].status,
    };
  },
};
cases.F2_MIXED = cases.F2;
const args = process.argv.slice(2).filter((x) => x !== "--allow-paid");
const selected = args.length
  ? args
  : ["H0", "F2", "F3", "F4", "F7", "NO_TRANSCRIPT", "MODE_POLICY"];
let passed = true;
try {
  for (const name of selected) {
    if (!cases[name]) throw new Error(`Unknown case ${name}`);
    const spec = cases[name],
      e = new Evidence(name, spec.mode);
    let error;
    try {
      await spec.run(e);
    } catch (err) {
      error = err;
    }
    passed = (await e.save(error)) && passed;
  }
} finally {
  await pool.end();
}
if (!passed) process.exitCode = 1;
