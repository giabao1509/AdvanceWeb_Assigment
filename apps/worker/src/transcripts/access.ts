import type { PoolClient } from "pg";
import { LabError } from "../../../../packages/shared/src/errors.js";

export const youtubeAccessLock = 80010;
export async function checkYoutubeAccess(client: PoolClient) {
  const row = (
    await client.query(
      "SELECT greatest(0,extract(epoch FROM (cooldown_until-now()))*1000) AS cooldown_ms,greatest(0,extract(epoch FROM (next_allowed_at-now()))*1000) AS spacing_ms FROM youtube_access WHERE id=1",
    )
  ).rows[0];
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
  await client.query(
    "UPDATE youtube_access SET rate_limit_count=rate_limit_count+1,cooldown_until=NULL WHERE id=1",
  );
}
