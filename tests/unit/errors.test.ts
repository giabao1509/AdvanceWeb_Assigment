import { it, expect } from "vitest";
import { APIConnectionError, APIConnectionTimeoutError } from "openai";
import { LabError, typedError } from "../../packages/shared/src/errors.js";
import { youtubeToolError } from "../../apps/worker/src/transcripts/process.js";
it.each(["EAI_AGAIN", "ETIMEDOUT", "UND_ERR_CONNECT_TIMEOUT"])(
  "classifies transport failure %s as transient",
  (code) => {
    expect(
      typedError(Object.assign(new Error("offline"), { code })),
    ).toMatchObject({
      code: "EXTERNAL_TEMPORARY",
      transient: true,
      status: 503,
    });
  },
);
it.each([
  new APIConnectionError({ cause: new Error("offline") }),
  new APIConnectionTimeoutError(),
])("classifies actual SDK connection error classes as transient", (error) => {
  expect(typedError(error)).toMatchObject({
    code: "EXTERNAL_TEMPORARY",
    transient: true,
    status: 503,
  });
});
it("keeps missing transcript permanent even when transport errors are retryable", () => {
  const error = new LabError("NO_TRANSCRIPT", "No captions");
  expect(typedError(error)).toBe(error);
  expect(error.transient).toBe(false);
});
it("keeps authentication rejection permanent", () => {
  expect(typedError({ status: 401 })).toMatchObject({
    code: "LLM_AUTHENTICATION_FAILED",
    transient: false,
  });
});
it.each([429, 503])(
  "describes actual provider HTTP %s without inventing a transcript/audio failure",
  (status) => {
    const e = typedError({ status });
    expect(e.transient).toBe(true);
    expect(e.message).toContain(String(status));
    expect(e.code).toBe(
      status === 429 ? "LLM_RATE_LIMITED" : "LLM_SERVICE_UNAVAILABLE",
    );
  },
);
it.each([
  ["ERROR: HTTP Error 403: Forbidden", "YOUTUBE_ACCESS_DENIED"],
  ["Sign in to confirm you are not a bot", "YOUTUBE_VERIFICATION_REQUIRED"],
  ["ERROR: Private video", "VIDEO_PRIVATE"],
  ["ERROR: Video unavailable", "VIDEO_UNAVAILABLE"],
  ["ERROR: HTTP Error 429: Too Many Requests", "YOUTUBE_RATE_LIMITED"],
])(
  "keeps actual YouTube tool failure separate from missing transcript: %s",
  (message, code) => {
    const e = youtubeToolError(message);
    expect(e.code).toBe(code);
    expect(e.code).not.toBe("NO_AUDIO");
    expect(e.code).not.toBe("NO_TRANSCRIPT");
  },
);
