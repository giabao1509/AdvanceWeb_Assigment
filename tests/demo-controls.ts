import "dotenv/config";
import { randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { until } from "./helpers/lab.js";
const base = process.env.API_URL || "http://127.0.0.1:3000",
  checks: { name: string; passed: boolean }[] = [];
const record = (name: string, passed: boolean) => checks.push({ name, passed });
async function post(
  path: string,
  body: any = {},
  extra: Record<string, string> = { "x-lab-action": "1" },
) {
  const r = await fetch(base + path, {
    method: "POST",
    headers: { "content-type": "application/json", ...extra },
    body: JSON.stringify(body),
  });
  return { status: r.status, body: await r.json() };
}
const state = () => fetch(base + "/api/workspace/state").then((r) => r.json());
try {
  record(
    "controls require the local action header",
    (await post("/api/services/api/kill", { request_id: randomUUID() }, {}))
      .status === 403,
  );
  record(
    "cross-origin service mutation rejected",
    (
      await post(
        "/api/services/api/kill",
        { request_id: randomUUID() },
        { "x-lab-action": "1", origin: "https://example.org" },
      )
    ).status === 403,
  );
  record(
    "database and arbitrary Docker operations cannot be controlled",
    (await post("/api/services/postgres/kill", { request_id: randomUUID() }))
      .status === 400 &&
      (await post("/api/services/api/remove", { request_id: randomUUID() }))
        .status === 400,
  );
  const id = randomUUID(),
    stopped = await post("/api/services/api/kill", { request_id: id });
  await until(
    state,
    (s) =>
      s.services.find((x: any) => x.service === "api")?.running === false &&
      !s.actions.some((a: any) => a.status === "RUNNING"),
    30000,
  );
  record("stop button really stops API", stopped.status === 202);
  await new Promise((r) => setTimeout(r, 2200));
  record(
    "API stays down until an explicit start",
    (await state()).services.find((x: any) => x.service === "api")?.running ===
      false,
  );
  record(
    "page, history and controls remain available while API is stopped",
    (await fetch(base + "/")).ok &&
      (await fetch(base + "/api/workspace/history")).ok &&
      (await fetch(base + "/api/workspace/messages?filter=active")).ok &&
      (await fetch(base + "/api/workspace/state")).ok,
  );
  const before = (await state()).actions.length;
  await state();
  await fetch(base + "/api/workspace/history");
  await state();
  record(
    "read-only refresh performs no service actions",
    (await state()).actions.length === before,
  );
  record(
    "duplicate action id never kills again",
    (await post("/api/services/api/kill", { request_id: id })).status === 200 &&
      (await state()).actions.length === before,
  );
  const started = await post("/api/services/api/start", {
    request_id: randomUUID(),
  });
  await until(
    () => fetch(base + "/health").then((r) => r.status),
    (s) => s === 200,
    60000,
  );
  record("API starts only after its own start command", started.status === 202);
} catch (e) {
  record(e instanceof Error ? e.message : String(e), false);
} finally {
  await post("/api/services/all/restore", { request_id: randomUUID() }).catch(
    () => {},
  );
  await until(
    state,
    (s) => !s.active && !s.actions.some((a: any) => a.status === "RUNNING"),
    60000,
  ).catch(() => {});
}
await mkdir("test-results/demo-controls", { recursive: true });
const result = {
  status: checks.length && checks.every((c) => c.passed) ? "PASS" : "FAIL",
  created_at: new Date().toISOString(),
  scope: "Real independent API stop/start, no jobs or AI calls",
  checks,
  actual_provider_calls: 0,
};
await writeFile(
  "test-results/demo-controls/result.json",
  JSON.stringify(result, null, 2),
);
console.log(JSON.stringify(result));
if (result.status !== "PASS") process.exitCode = 1;
