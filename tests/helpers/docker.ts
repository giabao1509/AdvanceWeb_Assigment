import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { Evidence } from "./lab.js";
const execute = promisify(execFile);
const args = [
  "compose",
  "--env-file",
  ".env",
  "-f",
  "infra/docker-compose.yml",
];
export async function docker(
  e: Evidence,
  operation: string[],
  allowFailure = false,
) {
  const started_at = new Date().toISOString();
  let result;
  try {
    const r = await execute("docker", [...args, ...operation], {
      timeout: 60000,
      maxBuffer: 2_000_000,
      windowsHide: true,
    });
    result = {
      operation,
      started_at,
      finished_at: new Date().toISOString(),
      exit_code: 0,
      stdout: r.stdout,
      stderr: r.stderr,
    };
  } catch (error) {
    const err = error as any;
    result = {
      operation,
      started_at,
      finished_at: new Date().toISOString(),
      exit_code: err.code,
      stdout: err.stdout,
      stderr: err.stderr,
    };
    if (!allowFailure) {
      e.process_events.push(result);
      throw new Error(`Docker ${operation.join(" ")} failed`);
    }
  }
  e.process_events.push(result);
  return result;
}
export async function inspect(e: Evidence, service: string) {
  const result = await docker(e, ["ps", "-a", "-q", service]);
  const id = result.stdout.trim();
  if (!id) throw new Error("Container missing");
  const r = await execute(
    "docker",
    [
      "inspect",
      "--format",
      "{{.Id}}|{{.State.Pid}}|{{.State.Status}}|{{.State.ExitCode}}|{{.State.StartedAt}}|{{.State.FinishedAt}}",
      id,
    ],
    { windowsHide: true },
  );
  const value = {
    service,
    captured_at: new Date().toISOString(),
    state: r.stdout.trim(),
  };
  e.process_events.push(value);
  return value;
}
