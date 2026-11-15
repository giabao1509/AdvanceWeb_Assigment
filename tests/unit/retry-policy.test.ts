import { it, expect } from "vitest";
import { typedError } from "../../packages/shared/src/errors.js";
import { retryStep } from "../../packages/shared/src/retry-policy.js";
it.each([{ status: 429 }, { status: 503 }, { code: "40P01" }])(
  "routes transient errors through the bounded policy: %o",
  (e) => {
    expect(typedError(e).transient).toBe(true);
    expect([1, 2, 3].map((n) => retryStep(n)?.delayMs)).toEqual([
      1000, 3000, 9000,
    ]);
    expect(retryStep(4)).toBeNull();
  },
);
it("deadlock has an exact error code instead of an unknown provider failure", () =>
  expect(typedError({ code: "40P01" })).toMatchObject({
    code: "DB_DEADLOCK",
    transient: true,
  }));
it("retains provider Retry-After only as diagnostic metadata", () => {
  const error = typedError({
    status: 429,
    headers: new Headers({ "retry-after": "120" }),
  });
  expect(error.retryAfterMs).toBe(120000);
  expect(retryStep(1)?.delayMs).toBe(1000);
});
