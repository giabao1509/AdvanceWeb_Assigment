import type {
  Transcript,
  Segment,
} from "../../../../packages/shared/src/types.js";
import { LabError } from "../../../../packages/shared/src/errors.js";
function milliseconds(value: string) {
  const parts = value.replace(",", ".").split(":").map(Number);
  if (parts.length < 2 || parts.some((x) => !Number.isFinite(x) || x < 0))
    return NaN;
  return Math.round(parts.reduce((n, v) => n * 60 + v, 0) * 1000);
}
function clean(text: string) {
  return text
    .replace(/<[^>]*>/g, "")
    .replace(
      /&(?:amp|lt|gt|quot|apos|nbsp);/g,
      (m) =>
        ({
          "&amp;": "&",
          "&lt;": "<",
          "&gt;": ">",
          "&quot;": '"',
          "&apos;": "'",
          "&nbsp;": " ",
        })[m]!,
    )
    .replace(/\s+/g, " ")
    .trim();
}
export function parseSubtitles(
  input: string,
  source = "youtube_manual",
  language = "en",
): Transcript {
  const segments: Segment[] = [];
  for (const block of input.replaceAll("\r", "").split(/\n\s*\n/)) {
    const lines = block.split("\n");
    if (/^(NOTE|STYLE|REGION)(\s|$)/.test(lines[0])) continue;
    const index = lines.findIndex((l) => l.includes("-->"));
    if (index < 0) continue;
    const match = lines[index].match(/([\d:.,]+)\s+-->\s+([\d:.,]+)/);
    if (!match) continue;
    const start = milliseconds(match[1]),
      end = milliseconds(match[2]);
    let text = clean(lines.slice(index + 1).join(" "));
    if (
      !Number.isFinite(start) ||
      !Number.isFinite(end) ||
      end <= start ||
      !text
    )
      continue;
    const previous = segments.at(-1);
    if (previous && start <= previous.end_ms + 1000) {
      if (previous.text === text) {
        previous.end_ms = Math.max(previous.end_ms, end);
        continue;
      }
      const prev = previous.text.split(" "),
        next = text.split(" ");
      for (let n = Math.min(prev.length, next.length); n > 0; n--)
        if (prev.slice(-n).join(" ") === next.slice(0, n).join(" ")) {
          text = next.slice(n).join(" ");
          break;
        }
    }
    if (text) segments.push({ start_ms: start, end_ms: end, text });
  }
  if (!segments.length)
    throw new LabError(
      "TRANSCRIPT_UNUSABLE",
      "Phụ đề không có nội dung sử dụng được.",
    );
  return {
    segments,
    text: segments.map((s) => s.text).join("\n"),
    source,
    language,
  };
}
