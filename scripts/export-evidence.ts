import {
  mkdir,
  readFile,
  writeFile,
  copyFile,
  readdir,
} from "node:fs/promises";
import { join } from "node:path";
const latest = JSON.parse(await readFile("test-results/latest.json", "utf8"));
const root = "docs/evidence/real-provider-suite";
const cases = [
  "MODE_POLICY",
  "H0",
  "H1",
  "F1",
  "F2",
  "F2_MIXED",
  "F3",
  "F4",
  "F5",
  "F6",
  "F7",
  "F8",
  "NO_TRANSCRIPT",
];
for (const name of cases) {
  if (latest[name]?.provider_mode !== "real")
    throw new Error(
      `Missing real-provider evidence for ${name}. Historical mock results are not exported as real results.`,
    );
}
await mkdir(root, { recursive: true });
const manifest: Record<string, unknown> = {
  captured_at: new Date().toISOString(),
  source: "Executed test-runner artifacts; not inferred from live job state",
  cases: [],
};
for (const name of cases) {
  const result = latest[name];
  if (!result) throw new Error(`Missing evidence ${name}`);
  const dir = join(root, name);
  await mkdir(dir, { recursive: true });
  for (const file of ["result.json", "snapshots.json"])
    await copyFile(
      join("test-results/runs", result.run_id, file),
      join(dir, file),
    );
  (manifest.cases as unknown[]).push({
    case_id: name,
    run_id: result.run_id,
    status: result.status,
    assertions: result.assertions.length,
  });
}
await copyFile("test-results/ui/result.json", join(root, "ui-result.json"));
await copyFile(
  "test-results/dashboard/result.json",
  join(root, "dashboard-result.json"),
);
await copyFile(
  "test-results/contracts.json",
  join(root, "contract-result.json"),
);
const baselines = await Promise.all(
  (await readdir("test-results/runs"))
    .filter((n) => n.startsWith("B0-"))
    .map(async (n) =>
      JSON.parse(
        await readFile(join("test-results/runs", n, "result.json"), "utf8"),
      ),
    ),
);
const baseline = baselines
  .filter((b) => b.provider_mode === "real")
  .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))[0];
if (baseline) {
  await mkdir(join(root, "B0"), { recursive: true });
  await copyFile(
    join("test-results/runs", baseline.run_id, "result.json"),
    join(root, "B0", "result.json"),
  );
  manifest.baseline = {
    run_id: baseline.run_id,
    status: baseline.status,
    mean_ms: baseline.mean_ms,
  };
}
for (const file of [
  "summarizer-desktop.png",
  "summarizer-mobile.png",
  "dashboard-desktop.png",
  "dashboard-mobile.png",
])
  await copyFile(join("test-results/ui", file), join(root, file));
await writeFile(join(root, "manifest.json"), JSON.stringify(manifest, null, 2));
console.log(JSON.stringify(manifest));
