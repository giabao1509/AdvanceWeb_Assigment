import { it, expect } from "vitest";
import { inspect, control } from "../../apps/operator/src/docker.js";
import { demoView } from "../../packages/shared/src/demos.js";
it("rejects infrastructure outside the fixed lab service allowlist before contacting Docker", async () => {
  await expect(inspect("postgres")).rejects.toMatchObject({
    code: "DEMO_SERVICE_INVALID",
  });
  await expect(inspect("../../containers/other")).rejects.toMatchObject({
    code: "DEMO_SERVICE_INVALID",
  });
  await expect(control("api", "rm" as any)).rejects.toThrow(
    "Invalid operation",
  );
});
it("does not expose internal control data or credentials in the session view", () => {
  const view = demoView({
    id: "session",
    case_id: "F1",
    data: { token: "private", operations: [] },
    api_key: "private",
    status: "WAITING_OPERATOR",
    step: 0,
  });
  expect(JSON.stringify(view)).not.toContain("private");
  expect(view?.steps).toHaveLength(4);
});
