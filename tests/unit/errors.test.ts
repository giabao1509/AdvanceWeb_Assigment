import { it, expect } from "vitest";
import { APIConnectionError, APIConnectionTimeoutError } from "openai";
import { LabError, typedError } from "../../packages/shared/src/errors.js";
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
