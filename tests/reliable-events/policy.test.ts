import { describe, it, expect } from "vitest";
import {
  sign,
  verify,
  parseEvent,
  classify,
  retryAfter,
} from "../../packages/events/src/contract.js";
describe("Webhook wire contract", () => {
  it("signs original bytes and timestamp, rejects old/future and tampered bodies", () => {
    const raw = Buffer.from('{ "a": 1 }'),
      ts = String(Math.floor(Date.now() / 1000)),
      sig = sign(raw, ts, "test-secret");
    expect(verify(raw, ts, sig, "test-secret")).toBe(true);
    expect(verify(Buffer.from('{"a":1}'), ts, sig, "test-secret")).toBe(false);
    expect(verify(raw, ts, sig, "wrong-secret")).toBe(false);
    for (const n of [-601, 601]) {
      const t = String(Number(ts) + n);
      expect(verify(raw, t, sign(raw, t, "test-secret"), "test-secret")).toBe(
        false,
      );
    }
    expect(verify(raw, ts, "f", "test-secret")).toBe(false);
  });
  it("validates schema before storing, including positive integer versions", () => {
    const e = {
      event_id: "e",
      type: "summary.completed",
      schema_version: 1,
      occurred_at: new Date().toISOString(),
      data: {
        job_id: "j",
        video_id: "v",
        version: 1,
        summary: "ok",
        language: "vi",
      },
    };
    expect(parseEvent(Buffer.from(JSON.stringify(e))).event_id).toBe("e");
    for (const version of [0, -1, 1.5, "1", null])
      expect(() =>
        parseEvent(
          Buffer.from(JSON.stringify({ ...e, data: { ...e.data, version } })),
        ),
      ).toThrow();
    expect(() =>
      parseEvent(Buffer.from(JSON.stringify({ ...e, type: "other" }))),
    ).toThrow();
  });
  it("separates success, retryable and terminal HTTP responses", () => {
    for (const s of [200, 202, 204]) expect(classify(s)).toBe("ACKNOWLEDGED");
    for (const s of [429, 500, 503]) expect(classify(s)).toBe("RETRYABLE");
    for (const s of [301, 302, 400, 401, 409])
      expect(classify(s)).toBe("REJECTED");
    expect(retryAfter("20")).toBe(20000);
    expect(retryAfter("invalid")).toBe(0);
    expect(retryAfter(new Date(100000).toUTCString(), 90000)).toBe(10000);
  });
});
