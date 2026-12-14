const mode = process.argv[2];
if (mode === "receiver") await import("../../apps/library-api/src/main.js");
else if (mode === "worker")
  await import("../../apps/library-worker/src/main.js");
else if (mode === "relay") await import("../../apps/webhook-relay/src/main.js");
else if (mode === "dispatcher")
  await import("../../apps/job-dispatcher/src/main.js");
else if (mode === "complete") {
  const { commitSummaryResult } = await import(
    "../../packages/database/src/summary-result.js"
  );
  const { pool } = await import("../../packages/database/src/db.js");
  await commitSummaryResult(process.argv[3], {
    content: "Fixture summary",
    provider: "fixture",
    model: "none",
    source: "fixture",
  });
  await pool.end();
}
