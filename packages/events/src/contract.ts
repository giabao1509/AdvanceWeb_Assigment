import { createHash, createHmac, timingSafeEqual } from "node:crypto";
export type SummaryEvent = {
  event_id: string;
  type: "summary.completed";
  schema_version: 1;
  occurred_at: string;
  data: {
    job_id: string;
    video_id: string;
    version: number;
    summary: string;
    language: string;
    title?: string;
    video_url?: string | null;
    thumbnail_url?: string | null;
  };
};
export const hashBody = (body: Buffer) =>
  createHash("sha256").update(body).digest("hex");
export function sign(body: Buffer, timestamp: string, secret: string) {
  return createHmac("sha256", secret)
    .update(timestamp + ".")
    .update(body)
    .digest("hex");
}
export function verify(
  body: Buffer,
  timestamp: unknown,
  signature: unknown,
  secret: string,
  now = Date.now(),
) {
  if (
    typeof timestamp !== "string" ||
    !/^\d{1,12}$/.test(timestamp) ||
    Math.abs(now / 1000 - Number(timestamp)) > 300 ||
    typeof signature !== "string" ||
    !/^[a-fA-F0-9]{64}$/.test(signature)
  )
    return false;
  return timingSafeEqual(
    Buffer.from(signature, "hex"),
    Buffer.from(sign(body, timestamp, secret), "hex"),
  );
}
export function parseEvent(body: Buffer): SummaryEvent {
  const e = JSON.parse(body.toString("utf8"));
  const d = e?.data;
  if (
    !e ||
    typeof e !== "object" ||
    e.type !== "summary.completed" ||
    e.schema_version !== 1 ||
    typeof e.event_id !== "string" ||
    !e.event_id ||
    e.event_id.length > 200 ||
    typeof e.occurred_at !== "string" ||
    !Number.isFinite(Date.parse(e.occurred_at)) ||
    !d ||
    typeof d.job_id !== "string" ||
    !d.job_id ||
    d.job_id.length > 200 ||
    typeof d.video_id !== "string" ||
    !d.video_id ||
    d.video_id.length > 200 ||
    !Number.isSafeInteger(d.version) ||
    d.version <= 0 ||
    typeof d.summary !== "string" ||
    !d.summary.trim() ||
    d.summary.length > 500000 ||
    typeof d.language !== "string" ||
    !["vi", "en"].includes(d.language) ||
    (d.title !== undefined &&
      (typeof d.title !== "string" || d.title.length > 1000)) ||
    (d.video_url != null &&
      (typeof d.video_url !== "string" ||
        !/^https:\/\/www\.youtube\.com\/watch\?v=[\w-]{11}$/.test(
          d.video_url,
        ))) ||
    (d.thumbnail_url != null &&
      (typeof d.thumbnail_url !== "string" ||
        !/^https:\/\/i\.ytimg\.com\/vi\/[\w-]{11}\/hqdefault\.jpg$/.test(
          d.thumbnail_url,
        )))
  )
    throw new Error("INVALID_EVENT");
  return e;
}
export const backoff = [1000, 3000, 9000];
export function retryAfter(value: string | null, now = Date.now()) {
  if (!value) return 0;
  if (/^\d+$/.test(value))
    return Number.isFinite(Number(value) * 1000) ? Number(value) * 1000 : 0;
  const time = Date.parse(value);
  return Number.isFinite(time) ? Math.max(0, time - now) : 0;
}
export function classify(status: number) {
  return status >= 200 && status < 300
    ? "ACKNOWLEDGED"
    : status === 429 || status >= 500
      ? "RETRYABLE"
      : "REJECTED";
}
