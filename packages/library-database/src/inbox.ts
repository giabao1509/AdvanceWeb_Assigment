import { libraryPool, libraryTransaction } from "./db.js";
import { hashBody, parseEvent } from "../../events/src/contract.js";
import { marker } from "../../events/src/runtime.js";
export const source = process.env.WEBHOOK_SOURCE || "briefly";
export async function receive(
  body: Buffer,
  timestamp: string,
  attempt: string | null,
) {
  const payload = parseEvent(body),
    hash = hashBody(body);
  return libraryTransaction(async (c) => {
    const inserted = await c.query(
      "INSERT INTO inbox(source,event_id,raw_body,body_hash,payload,request_timestamp,delivery_attempt) VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT DO NOTHING RETURNING event_id",
      [source, payload.event_id, body, hash, payload, timestamp, attempt],
    );
    if (!inserted.rowCount) {
      const existing = (
        await c.query(
          "SELECT raw_body FROM inbox WHERE source=$1 AND event_id=$2 FOR UPDATE",
          [source, payload.event_id],
        )
      ).rows[0];
      if (!existing.raw_body.equals(body))
        return { status: 409, event_id: payload.event_id };
      await c.query(
        "UPDATE inbox SET duplicate_count=duplicate_count+1 WHERE source=$1 AND event_id=$2",
        [source, payload.event_id],
      );
    }
    return { status: 202, event_id: payload.event_id };
  });
}
export async function applyOne() {
  return libraryTransaction(async (c) => {
    const row = (
      await c.query(
        "SELECT * FROM inbox WHERE status='RECEIVED' ORDER BY received_at,event_id LIMIT 1 FOR UPDATE SKIP LOCKED",
      )
    ).rows[0];
    if (!row) return false;
    const d = row.payload.data;
    const applied = await c.query(
      `INSERT INTO video_summaries(video_id,job_id,version,summary,title,video_url,language,thumbnail_url) VALUES($1,$2,$3,$4,$5,$6,$7,$8)
   ON CONFLICT(video_id) DO UPDATE SET job_id=excluded.job_id,version=excluded.version,summary=excluded.summary,title=excluded.title,video_url=excluded.video_url,language=excluded.language,thumbnail_url=excluded.thumbnail_url,applied_count=video_summaries.applied_count+1,updated_at=now() WHERE excluded.version>video_summaries.version RETURNING version`,
      [
        d.video_id,
        d.job_id,
        d.version,
        d.summary,
        d.title || "",
        d.video_url || null,
        d.language,
        d.thumbnail_url || null,
      ],
    );
    await marker(libraryPool, "after_projection_write_before_commit", {
      event_id: row.event_id,
      job_id: d.job_id,
      transaction: {
        state: "uncommitted",
        writes: applied.rowCount ? ["library_updated"] : [],
        inbox_processed_written: false,
        version: d.version,
      },
    });
    await c.query(
      "UPDATE inbox SET status='PROCESSED',processed_at=now(),applied=$3 WHERE source=$1 AND event_id=$2",
      [row.source, row.event_id, !!applied.rowCount],
    );
    return true;
  });
}
