import { spawn } from "node:child_process";
import { readdir, stat } from "node:fs/promises";
import { join } from "node:path";
import { LabError } from "../../../../packages/shared/src/errors.js";
export async function run(
  command: string,
  args: string[],
  cwd: string,
  timeoutMs = 120000,
  maxBytes = 8_000_000,
): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd,
      shell: false,
      stdio: ["ignore", "pipe", "pipe"],
      detached: process.platform !== "win32",
    });
    let output = "",
      bytes = 0,
      error: LabError | undefined;
    const kill = () => {
      try {
        if (process.platform !== "win32" && child.pid)
          process.kill(-child.pid, "SIGKILL");
        else child.kill("SIGKILL");
      } catch {}
    };
    const timer = setTimeout(() => {
      error = new LabError(
        "YTDLP_TIMEOUT",
        "Quá thời gian lấy transcript/audio.",
        true,
        503,
      );
      kill();
    }, timeoutMs);
    const disk = setInterval(() => {
      void readdir(cwd)
        .then(async (names) => {
          const sizes = await Promise.all(
            names.map((n) =>
              stat(join(cwd, n))
                .then((s) => s.size)
                .catch(() => 0),
            ),
          );
          if (
            sizes.reduce((a, b) => a + b, 0) >
            Number(process.env.MAX_AUDIO_TOTAL_MB || 200) * 1_000_000 +
              10_000_000
          ) {
            error = new LabError(
              "TEMP_DISK_LIMIT",
              "Audio vượt giới hạn dung lượng.",
            );
            kill();
          }
        })
        .catch(() => {});
    }, 500);
    const done = () => {
      clearTimeout(timer);
      clearInterval(disk);
    };
    child.stdout.on("data", (chunk: Buffer) => {
      bytes += chunk.length;
      if (bytes > maxBytes) {
        error = new LabError("OUTPUT_LIMIT", "Đầu ra công cụ vượt giới hạn.");
        kill();
      } else output += chunk.toString();
    });
    child.stderr.on("data", (chunk: Buffer) => {
      bytes += chunk.length;
      if (bytes > maxBytes) {
        error = new LabError("OUTPUT_LIMIT", "Đầu ra công cụ vượt giới hạn.");
        kill();
      }
    });
    child.on("error", () => {
      done();
      reject(
        new LabError(
          "TOOL_UNAVAILABLE",
          `Công cụ ${command} chưa sẵn sàng trên server.`,
          false,
          502,
        ),
      );
    });
    child.on("close", (code) => {
      done();
      if (error) reject(error);
      else if (code !== 0)
        reject(
          new LabError(
            "UNKNOWN_EXTERNAL_ERROR",
            "Không thể lấy nội dung YouTube: có thể do quyền truy cập hoặc lỗi mạng. Không vượt hạn chế của nền tảng.",
            false,
            502,
          ),
        );
      else resolve(output);
    });
  });
}
