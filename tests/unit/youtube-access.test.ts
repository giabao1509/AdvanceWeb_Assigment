import { expect, it } from "vitest";
import { youtubeBackoff } from "../../apps/worker/src/transcripts/access.js";
import { youtubeToolError } from "../../apps/worker/src/transcripts/process.js";
it("waits minutes for YouTube 429 and respects Retry-After instead of demo backoff", () => {
  expect([1, 2, 3, 4, 5, 6].map((n) => youtubeBackoff(n))).toEqual([
    60000, 120000, 240000, 480000, 960000, 960000,
  ]);
  const error = youtubeToolError("HTTP Error 429\nRETRY_AFTER_SECONDS=180");
  expect(error).toMatchObject({
    code: "YOUTUBE_RATE_LIMITED",
    transient: true,
    retryAfterMs: 180000,
  });
  expect(youtubeBackoff(1, error.retryAfterMs)).toBe(180000);
});
