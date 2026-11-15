import { LabError } from "./errors.js";
import type { Mode, Options } from "./types.js";
export function mode(value: unknown, allowSync = true): Mode {
  const selected = value ?? process.env.DEFAULT_EXECUTION_MODE ?? "QUEUE";
  if (
    !["SYNC", "QUEUE"].includes(String(selected)) ||
    (!allowSync && selected === "SYNC")
  )
    throw new LabError(
      "INVALID_MODE",
      "Execution mode không hợp lệ.",
      false,
      400,
    );
  return selected as Mode;
}
export function options(value: unknown): Options {
  if (value != null && (typeof value !== "object" || Array.isArray(value)))
    throw new LabError(
      "INVALID_OPTIONS",
      "Options phải là object.",
      false,
      400,
    );
  const input = (value || {}) as Partial<Options>;
  if (
    !["vi", "en"].includes(input.language ?? "vi") ||
    !["short", "detailed"].includes(input.length ?? "short")
  )
    throw new LabError(
      "INVALID_OPTIONS",
      "Chọn ngôn ngữ vi/en và độ dài short/detailed.",
      false,
      400,
    );
  return { language: input.language ?? "vi", length: input.length ?? "short" };
}
export function youtubeUrl(input: unknown) {
  try {
    if (typeof input !== "string" || input.length > 2048) throw 0;
    const url = new URL(input);
    if (
      !["https:", "http:"].includes(url.protocol) ||
      url.username ||
      url.password ||
      url.port ||
      url.searchParams.has("list")
    )
      throw 0;
    let id: string | null = null;
    if (url.hostname === "youtu.be" && /^\/[\w-]{11}\/?$/.test(url.pathname))
      id = url.pathname.split("/")[1];
    if (
      ["youtube.com", "www.youtube.com", "m.youtube.com"].includes(url.hostname)
    ) {
      if (url.pathname === "/watch") id = url.searchParams.get("v");
      else if (/^\/shorts\/[\w-]{11}\/?$/.test(url.pathname))
        id = url.pathname.split("/")[2];
    }
    if (!id || !/^[\w-]{11}$/.test(id)) throw 0;
    return { id, canonical: `https://www.youtube.com/watch?v=${id}` };
  } catch {
    throw new LabError(
      "INVALID_YOUTUBE_URL",
      "Nhập đường dẫn YouTube watch, youtu.be hoặc shorts hợp lệ; không dùng playlist.",
      false,
      400,
    );
  }
}
