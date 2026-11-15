import { afterEach, expect, it, vi } from "vitest";
import { config } from "../../packages/shared/src/config.js";
import { pool } from "../../packages/database/src/db.js";
import { labInputCheck } from "../../apps/worker/src/lab-controls.js";
import { processJob } from "../../apps/worker/src/processor.js";
import type { Job } from "../../packages/shared/src/types.js";
const enabled = config.testEnabled;
afterEach(() => {
  config.testEnabled = enabled;
  vi.restoreAllMocks();
});
const job = (overrides: Partial<Job> = {}) =>
  ({
    id: "offline-guard",
    provider_mode: "real",
    test_run_id: null,
    test_config: {},
    ...overrides,
  }) as Job;
it("disabled lab rejects queued controlled jobs before any database or provider operation", async () => {
  config.testEnabled = false;
  const query = vi.spyOn(pool, "query");
  await expect(
    labInputCheck(
      job({ test_run_id: "old-run", test_config: { lab_run: true } }),
    ),
  ).rejects.toMatchObject({ code: "LAB_DISABLED", transient: false });
  expect(query).not.toHaveBeenCalled();
});
it("ordinary real jobs bypass lab fault controls", async () => {
  config.testEnabled = true;
  const query = vi.spyOn(pool, "query");
  await labInputCheck(job());
  expect(query).not.toHaveBeenCalled();
});
it("legacy mock jobs never fall through into real generation", async () => {
  const query = vi
    .spyOn(pool, "query")
    .mockResolvedValue({ rows: [], rowCount: 1 } as never);
  const fetch = vi.spyOn(globalThis, "fetch");
  const result = await processJob(
    job({ provider_mode: "mock" }),
    { id: 1 },
    "offline-owner",
    "offline-worker",
  );
  expect(result).toMatchObject({
    ok: false,
    error: { code: "LEGACY_MOCK_JOB", transient: false },
  });
  expect(fetch).not.toHaveBeenCalled();
  expect(
    query.mock.calls.every((args) =>
      String(args[0]).startsWith("INSERT INTO process_events"),
    ),
  ).toBe(true);
});
