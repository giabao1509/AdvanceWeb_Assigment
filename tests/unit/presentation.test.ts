import { it, expect } from "vitest";
import {
  activityStatus,
  comparison,
  humanError,
  timeline,
  verdict,
} from "../../apps/api/src/presentation.js";
it("does not infer a passing case from job completion or absent assertions", () => {
  expect(verdict(null).status).toBe("PENDING");
  expect(
    verdict({
      case_id: "H0",
      provider_mode: "real",
      status: "PASS",
      assertions: [],
    }).status,
  ).toBe("FAIL");
  expect(comparison("F2", null).every((s) => s.state === "pending")).toBe(true);
  expect(
    verdict({
      case_id: "H0",
      provider_mode: "real",
      status: "PASS",
      assertions: [{ passed: true }],
    }).status,
  ).toBe("FAIL");
});
it("keeps historical mock reports separate from current provider verification", () => {
  expect(
    verdict({
      provider_mode: "mock",
      status: "PASS",
      assertions: [{ passed: true }],
    }).status,
  ).toBe("HISTORICAL");
});
it("a permanent-error case can pass while its business job failed", () => {
  const result = {
    case_id: "F3",
    provider_mode: "real",
    status: "PASS",
    assertions: [{ passed: true }, { passed: true }],
  };
  expect(verdict(result).status).toBe("PASS");
  expect(comparison("F3", result).every((s) => s.state === "confirmed")).toBe(
    true,
  );
  expect(activityStatus({ status: "DEAD_LETTERED" })).toBe("attention");
});
it("marks the failed expectation using the recorded assertion", () => {
  const result = {
    provider_mode: "real",
    status: "FAIL",
    assertions: [
      { passed: true },
      { passed: false },
      { passed: true },
      { passed: true },
    ],
  };
  expect(comparison("F2", result)[1].state).toBe("mismatch");
  expect(comparison("F2", result)[0].state).toBe("confirmed");
});
it("validates the direct-processing baseline rather than trusting its status label", () => {
  const result = {
    case_id: "B0",
    provider_mode: "real",
    status: "PASS",
    samples: Array.from({ length: 5 }, () => ({
      http_status: 200,
      job: { status: "DONE", message_id: null },
    })),
  };
  expect(verdict(result).status).toBe("PASS");
  result.samples[0].http_status = 500;
  expect(verdict(result).status).toBe("FAIL");
});
it("treats only a live processing lease as active work", () => {
  expect(
    activityStatus({
      status: "QUEUED",
      published_at: "now",
      attempt_count: 1,
      is_processing: false,
    }),
  ).toBe("waiting");
  expect(activityStatus({ status: "QUEUED", is_processing: true })).toBe(
    "processing",
  );
  expect(activityStatus({ status: "QUEUED", attempt_count: 0 })).toBe(
    "unconfirmed",
  );
  expect(
    activityStatus({
      status: "DONE",
      stage: "RETRY_WAIT",
      is_processing: true,
    }),
  ).toBe("done");
});
it("describes injected errors and actual calls separately in chronological order", () => {
  const items = timeline(
    [],
    [],
    [
      {
        id: 1,
        event: "LAB_FAULT_INJECTED",
        created_at: "2026-01-01T00:00:00Z",
        detail: { http_status: 429 },
      },
    ],
    [
      {
        id: 2,
        request_started_at: "2026-01-01T00:00:01Z",
        request_finished_at: "2026-01-01T00:00:02Z",
        outcome: "SUCCEEDED",
      },
    ],
    [],
  );
  expect(items).toHaveLength(3);
  expect(items[0].description).toContain("chưa gửi yêu cầu");
  expect(items[1].text).toContain("AI thật");
});
it("makes missing captions a clear permanent outcome", () => {
  expect(humanError("NO_TRANSCRIPT")).toContain("không được tự thử lại");
});
it("preserves millisecond ordering of actual database Date values", () => {
  const items = timeline(
    [],
    [],
    [
      {
        id: 1,
        event: "SUMMARY_COMMITTED",
        created_at: new Date("2026-01-01T00:00:00.900Z"),
      },
    ],
    [
      {
        id: 2,
        request_started_at: new Date("2026-01-01T00:00:00.100Z"),
        request_finished_at: new Date("2026-01-01T00:00:00.800Z"),
        outcome: "SUCCEEDED",
      },
    ],
    [],
  );
  expect(items.map((i) => i.id)).toEqual(["call-2", "response-2", "event-1"]);
});
