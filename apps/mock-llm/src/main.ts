import Fastify from "fastify";
import { pool } from "../../../packages/database/src/db.js";
import { config } from "../../../packages/shared/src/config.js";
const app = Fastify({
  logger: { redact: ["req.headers.x-lab-token", "req.headers.authorization"] },
});
app.addHook("onRequest", async (req, reply) => {
  if (req.url === "/mock/health") return;
  if (
    !config.testEnabled ||
    !config.testToken ||
    req.headers["x-lab-token"] !== config.testToken
  )
    return reply.code(403).send({ code: "TEST_ONLY" });
});
app.get("/mock/health", async () => {
  await pool.query("SELECT 1");
  return { status: "ok", provider: "mock" };
});
app.post("/mock/faults", async (req) => {
  const b = req.body as {
    run_id: string;
    statuses?: number[];
    delay_ms?: number;
    version_delays?: Record<string, number>;
  };
  if (
    !b.run_id ||
    !Array.isArray(b.statuses) ||
    b.statuses.some((x) => ![200, 429, 503, 504].includes(x)) ||
    (b.delay_ms ?? 0) > 15000
  )
    throw Object.assign(new Error("Invalid fault policy"), { statusCode: 400 });
  await pool.query(
    "INSERT INTO mock_faults VALUES($1,$2) ON CONFLICT(run_id) DO UPDATE SET policy=$2",
    [b.run_id, b],
  );
  return { configured: true };
});
app.delete("/mock/faults", async () => {
  await pool.query("DELETE FROM mock_faults");
  return { cleared: true };
});
app.get("/mock/calls/:job_id", async (req) => {
  const calls = (
    await pool.query("SELECT * FROM mock_calls WHERE job_id=$1 ORDER BY id", [
      (req.params as any).job_id,
    ])
  ).rows;
  return { count: calls.length, calls };
});
app.post("/generate", async (req, reply) => {
  const b = req.body as {
    job_id: string;
    test_run_id: string;
    version: number;
    language: string;
  };
  const policy = (
    await pool.query("SELECT policy FROM mock_faults WHERE run_id=$1", [
      b.test_run_id,
    ])
  ).rows[0]?.policy || { statuses: [200], delay_ms: 200 };
  const count =
    Number(
      (
        await pool.query("SELECT count(*) FROM mock_calls WHERE job_id=$1", [
          b.job_id,
        ])
      ).rows[0].count,
    ) + 1;
  const status =
    policy.statuses[Math.min(count - 1, policy.statuses.length - 1)] || 200;
  const call = (
    await pool.query(
      "INSERT INTO mock_calls(job_id,run_id,call_no,status) VALUES($1,$2,$3,$4) RETURNING id",
      [b.job_id, b.test_run_id, count, status],
    )
  ).rows[0];
  await new Promise((r) =>
    setTimeout(
      r,
      policy.version_delays?.[String(b.version)] ?? policy.delay_ms ?? 200,
    ),
  );
  await pool.query("UPDATE mock_calls SET finished_at=now() WHERE id=$1", [
    call.id,
  ]);
  if (status !== 200)
    return reply.code(status).send({ code: `MOCK_${status}`, transient: true });
  return {
    content: `## ${b.language === "en" ? "Overview" : "Tổng quan"}\nMock fixture summary.\n\n## ${b.language === "en" ? "Key points" : "Ý chính"}\n- Deterministic broker test, version ${b.version}.\n\n## ${b.language === "en" ? "Conclusion" : "Kết luận"}\nThis is mock evidence, not a YouTube summary.`,
    model: "mock-deterministic",
    provider: "mock",
  };
});
await app.listen({ port: 4001, host: "0.0.0.0" });
