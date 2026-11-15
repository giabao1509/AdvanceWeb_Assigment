import { expect, it } from "vitest";
import { retryStep } from "../../packages/shared/src/retry-policy.js";
import { youtubeToolError } from "../../apps/worker/src/transcripts/process.js";
it("records Retry-After while retry remains the common 1/3/9-second policy", () => {
  expect([1, 2, 3].map((n) => retryStep(n)?.delayMs)).toEqual([
    1000, 3000, 9000,
  ]);
  const error = youtubeToolError("HTTP Error 429\nRETRY_AFTER_SECONDS=180");
  expect(error).toMatchObject({
    code: "YOUTUBE_RATE_LIMITED",
    transient: true,
    retryAfterMs: 180000,
  });
  expect(retryStep(1)?.delayMs).toBe(1000);
});
