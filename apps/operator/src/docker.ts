import { request } from "node:http";
import { LabError } from "../../../packages/shared/src/errors.js";
const allowed = new Set([
  "api",
  "rabbitmq",
  "worker-1",
  "worker-2",
  "job-dispatcher",
  "webhook-relay",
  "library-api",
  "library-worker",
]);
export async function engine(method: string, path: string) {
  return new Promise<any>((resolve, reject) => {
    const r = request(
      { socketPath: "/var/run/docker.sock", method, path, timeout: 90000 },
      (res) => {
        let text = "";
        res.on("data", (c) => {
          text += c;
          if (text.length > 2_000_000) r.destroy();
        });
        res.on("end", () => {
          if ((res.statusCode || 500) >= 400)
            return reject(
              new LabError(
                "DEMO_ENGINE_FAILED",
                "Chưa thể điều khiển thành phần Docker của lab.",
                false,
                503,
              ),
            );
          try {
            resolve(text ? JSON.parse(text) : null);
          } catch {
            reject(new Error("Invalid engine response"));
          }
        });
      },
    );
    r.on("error", () =>
      reject(
        new LabError(
          "DEMO_ENGINE_UNAVAILABLE",
          "Bộ điều khiển chưa kết nối được Docker.",
          false,
          503,
        ),
      ),
    );
    r.on("timeout", () => r.destroy());
    r.end();
  });
}
async function container(service: string) {
  if (!allowed.has(service))
    throw new LabError(
      "DEMO_SERVICE_INVALID",
      "Thành phần không được phép điều khiển.",
      false,
      400,
    );
  const filters = encodeURIComponent(
    JSON.stringify({
      label: [
        "com.docker.compose.project=block8-broker",
        `com.docker.compose.service=${service}`,
      ],
    }),
  );
  const rows = await engine("GET", `/containers/json?all=1&filters=${filters}`);
  if (rows.length !== 1)
    throw new LabError(
      "DEMO_CONTAINER_MISSING",
      "Chưa xác định được đúng container của lab.",
      false,
      503,
    );
  return rows[0].Id as string;
}
export async function inspect(service: string) {
  const row = await engine(
    "GET",
    `/containers/${await container(service)}/json`,
  );
  return {
    service,
    id: row.Id,
    running: row.State.Running,
    exit_code: row.State.ExitCode,
    started_at: row.State.StartedAt,
    finished_at: row.State.FinishedAt,
  };
}
export async function control(
  service: string,
  operation: "start" | "stop" | "kill",
) {
  if (!["start", "stop", "kill"].includes(operation))
    throw new Error("Invalid operation");
  const id = await container(service);
  const current = await inspect(service);
  if (
    (operation === "start" && !current.running) ||
    (operation !== "start" && current.running)
  )
    await engine(
      "POST",
      `/containers/${id}/${operation}${operation === "kill" ? "?signal=SIGKILL" : operation === "stop" ? "?t=2" : ""}`,
    );
  return inspect(service);
}
