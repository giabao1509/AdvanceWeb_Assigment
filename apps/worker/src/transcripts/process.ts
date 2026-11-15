import { spawn } from "node:child_process";
import { readdir, stat } from "node:fs/promises";
import { join } from "node:path";
import { LabError } from "../../../../packages/shared/src/errors.js";
export function youtubeToolError(diagnostics: string) {
  if (/HTTP Error 429|Too Many Requests/i.test(diagnostics))
    return new LabError(
      "YOUTUBE_RATE_LIMITED",
      "YouTube trả lỗi 429: đang giới hạn truy cập phụ đề. Hệ thống sẽ chờ trước khi thử lại nếu dùng V2/V3. Không cần gửi lại liên tục; đây không phải lỗi thiếu transcript.",
      true,
      503,
      Math.max(
        60000,
        Number(diagnostics.match(/RETRY_AFTER_SECONDS=(\d+)/)?.[1] || 0) * 1000,
      ),
    );
  if (/CAPTION_SIZE_LIMIT/.test(diagnostics))
    return new LabError("TRANSCRIPT_LIMIT", "Bản phụ đề vượt giới hạn 8 MB.");
  if (/YOUTUBE_NETWORK_TEMPORARY/.test(diagnostics))
    return new LabError(
      "YOUTUBE_NETWORK_TEMPORARY",
      "Kết nối tới YouTube tạm thời bị gián đoạn.",
      true,
      503,
    );
  if (/Private video|This video is private/i.test(diagnostics))
    return new LabError(
      "VIDEO_PRIVATE",
      "Video ở chế độ riêng tư nên không đọc được phụ đề.",
      false,
      422,
    );
  if (/not available in your country|geo.restricted/i.test(diagnostics))
    return new LabError(
      "VIDEO_REGION_RESTRICTED",
      "Video bị giới hạn khu vực nên không đọc được phụ đề.",
      false,
      422,
    );
  if (/age.restricted|confirm your age/i.test(diagnostics))
    return new LabError(
      "VIDEO_AGE_RESTRICTED",
      "Video yêu cầu xác minh độ tuổi nên không đọc được phụ đề.",
      false,
      422,
    );
  if (/not a bot|confirm you.re not|sign in to confirm/i.test(diagnostics))
    return new LabError(
      "YOUTUBE_VERIFICATION_REQUIRED",
      "YouTube yêu cầu xác minh truy cập. Chưa thể đọc phụ đề của video này; không kết luận video thiếu transcript.",
      false,
      502,
    );
  if (
    /Video unavailable|has been removed|video is not available/i.test(
      diagnostics,
    )
  )
    return new LabError(
      "VIDEO_UNAVAILABLE",
      "Video không còn khả dụng hoặc đã bị gỡ, nên không đọc được phụ đề.",
      false,
      422,
    );
  if (/HTTP Error 403|Forbidden/i.test(diagnostics))
    return new LabError(
      "YOUTUBE_ACCESS_DENIED",
      "YouTube từ chối truy cập (403). Chưa thể đọc phụ đề; không kết luận video thiếu transcript.",
      false,
      502,
    );
  return new LabError(
    "UNKNOWN_EXTERNAL_ERROR",
    "Không đọc được dữ liệu YouTube. Chưa xác định được nguyên nhân; không kết luận video thiếu transcript hoặc âm thanh.",
    false,
    502,
  );
}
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
      diagnostics = "",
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
        "Quá thời gian lấy transcript/phụ đề từ YouTube.",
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
          if (sizes.reduce((a, b) => a + b, 0) > 16_000_000) {
            error = new LabError(
              "TEMP_DISK_LIMIT",
              "Dữ liệu tạm khi lấy phụ đề vượt giới hạn dung lượng.",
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
      diagnostics = (diagnostics + chunk.toString()).slice(-8192);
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
      else if (code !== 0) reject(youtubeToolError(diagnostics));
      else resolve(output);
    });
  });
}
