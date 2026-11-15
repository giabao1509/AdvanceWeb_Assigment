import type { PoolClient } from "pg";
import { LabError } from "../../../../packages/shared/src/errors.js";

export const youtubeAccessLock = 80010;
export function youtubeBackoff(count: number, retryAfterMs = 0) {
  return Math.max(
    60_000 * 2 ** Math.min(Math.max(count - 1, 0), 4),
    retryAfterMs,
  );
}
export async function checkYoutubeAccess(client: PoolClient) {
  const row = (
    await client.query(
      "SELECT greatest(0,extract(epoch FROM (cooldown_until-now()))*1000) AS cooldown_ms,greatest(0,extract(epoch FROM (next_allowed_at-now()))*1000) AS spacing_ms FROM youtube_access WHERE id=1",
    )
  ).rows[0];
  if (Number(row.cooldown_ms) > 0) {
    const delay = Math.ceil(Number(row.cooldown_ms));
    throw new LabError(
      "YOUTUBE_RATE_LIMITED",
      `YouTube đang trong thời gian chờ sau lỗi 429. Chưa gửi thêm yêu cầu tới YouTube; có thể thử lại sau ${Math.ceil(delay / 1000)} giây. Đây không phải lỗi thiếu transcript.`,
      true,
      503,
      delay,
    );
  }
  if (Number(row.spacing_ms) > 0)
    await new Promise((resolve) =>
      setTimeout(resolve, Math.min(3000, Number(row.spacing_ms))),
    );
}
export async function recordYoutubeFailure(
  client: PoolClient,
  error: LabError,
) {
  if (error.code !== "YOUTUBE_RATE_LIMITED") return;
  const count = Number(
    (
      await client.query(
        "UPDATE youtube_access SET rate_limit_count=least(rate_limit_count+1,5) WHERE id=1 RETURNING rate_limit_count",
      )
    ).rows[0].rate_limit_count,
  );
  error.retryAfterMs = youtubeBackoff(count, error.retryAfterMs);
  await client.query(
    "UPDATE youtube_access SET cooldown_until=now()+$1*interval '1 millisecond' WHERE id=1",
    [error.retryAfterMs],
  );
}
