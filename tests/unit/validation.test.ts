import { describe, it, expect } from "vitest";
import {
  youtubeUrl,
  mode,
  options,
} from "../../packages/shared/src/validation.js";
describe("request boundary", () => {
  it("canonicalizes supported single-video URLs", () => {
    for (const url of [
      "https://youtu.be/dQw4w9WgXcQ?t=42",
      "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
      "https://youtube.com/shorts/dQw4w9WgXcQ",
    ])
      expect(youtubeUrl(url).canonical).toBe(
        "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
      );
  });
  it.each([
    "https://youtube.com.evil.org/watch?v=dQw4w9WgXcQ",
    "https://youtube.com@localhost/watch?v=dQw4w9WgXcQ",
    "file:///etc/passwd",
    "http://127.0.0.1",
    "https://youtube.com/watch?v=dQw4w9WgXcQ&list=abc",
    "https://www.youtube.com:8443/watch?v=dQw4w9WgXcQ",
  ])("rejects %s", (url) => expect(() => youtubeUrl(url)).toThrow());
  it("keeps SYNC out of broker contract and rejects unsupported options", () => {
    expect(() => mode("SYNC", false)).toThrow();
    expect(() => mode("V4")).toThrow();
    expect(mode("QUEUE")).toBe("QUEUE");
    expect(() => options({ language: "fr" })).toThrow();
    expect(options(undefined)).toEqual({ language: "vi", length: "short" });
  });
});
