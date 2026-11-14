import { pool } from './db.js';
export async function seed() {
  for (const id of ['V1','V7','V9']) await pool.query(
    `INSERT INTO videos(id,source,external_video_id,title,has_audio,duration_sec) VALUES($1,'fixture',$1,$2,$3,60) ON CONFLICT(id) DO NOTHING`,
    [id, `Fixture ${id}`, id !== 'V9']);
}
if (process.argv[1]?.replaceAll('\\','/').endsWith('/seed.ts')) seed().then(() => pool.end()).catch(() => { process.exitCode=1; void pool.end(); });
