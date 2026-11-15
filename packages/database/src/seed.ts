import { pool } from "./db.js";
export async function seed() {
  await pool.query(
    "INSERT INTO videos(id,source,external_video_id,title,has_audio,has_transcript,duration_sec) VALUES('V_NO_TRANSCRIPT','fixture','V_NO_TRANSCRIPT','Fixture without transcript',true,false,60) ON CONFLICT(id) DO NOTHING",
  );
  for (const id of ["QUEUE", "V7", "V9"])
    await pool.query(
      `INSERT INTO videos(id,source,external_video_id,title,has_audio,duration_sec) VALUES($1,'fixture',$1,$2,$3,60) ON CONFLICT(id) DO NOTHING`,
      [id, `Fixture ${id}`, id !== "V9"],
    );
  await pool.query(
    "UPDATE videos SET canonical_url=$1 WHERE id IN ('QUEUE','V7','V9','V_NO_TRANSCRIPT') AND canonical_url IS NULL",
    [
      process.env.LAB_VIDEO_URL ||
        "https://www.youtube.com/watch?v=JnfBXjWm7hc",
    ],
  );
}
if (process.argv[1]?.replaceAll("\\", "/").endsWith("/seed.ts"))
  seed()
    .then(() => pool.end())
    .catch(() => {
      process.exitCode = 1;
      void pool.end();
    });
