import { it, expect } from "vitest";
import { parseSubtitles } from "../../apps/worker/src/transcripts/subtitle-parser.js";
import { chunkText } from "../../apps/worker/src/summarizers/openai.js";
it("deduplicates rolling captions while retaining source times", () => {
  const t = parseSubtitles(
    "WEBVTT\n\n00:00:01.000 --> 00:00:03.000\nHello <c>world</c>\n\n00:00:02.000 --> 00:00:04.000\nHello world again &amp; again\n\n00:00:03.000 --> 00:00:05.000\nagain &amp; again\n",
  );
  expect(t.text).toBe("Hello world\nagain & again");
  expect(t.segments[0].start_ms).toBe(1000);
});
it("reads SRT and rejects unusable captions", () => {
  expect(
    parseSubtitles("1\n00:00:01,000 --> 00:00:02,500\nText").segments[0].end_ms,
  ).toBe(2500);
  expect(() => parseSubtitles("WEBVTT\n\nNOTE no speech")).toThrow();
});
it("bounds transcript chunks without dropping text", () => {
  const input = "word ".repeat(10000).trim();
  const chunks = chunkText(input);
  expect(chunks.every((c) => c.length <= 24000)).toBe(true);
  expect(chunks.join(" ")).toBe(input);
});
