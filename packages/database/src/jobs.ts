import { randomUUID } from 'node:crypto';
import { pool, transaction } from './db.js';
import type { Job, Mode, Options } from '../../shared/src/types.js';
import { LabError } from '../../shared/src/errors.js';
export async function createJob(videoId: string, executionMode: Mode, provider: 'mock'|'real', options: Options, runId?: string, testConfig = {}) {
  return transaction(async c => {
    const video = (await c.query('UPDATE videos SET latest_version=latest_version+1 WHERE id=$1 RETURNING latest_version', [videoId])).rows[0];
    if (!video) throw new LabError('VIDEO_NOT_FOUND', 'Không tìm thấy video.', false, 404);
    return (await c.query<Job>(`INSERT INTO jobs(id,message_id,video_id,version,execution_mode,provider_mode,options,correlation_id,test_run_id,test_config)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`,
      [randomUUID(), executionMode === 'V0' ? null : randomUUID(),videoId,video.latest_version,executionMode,provider,options,randomUUID(),runId || null,testConfig])).rows[0];
  });
}
export async function getJob(id: string) {
  const row = (await pool.query(`SELECT j.*, j.id AS job_id, j.version AS summary_version, row_to_json(s) AS summary
    FROM jobs j LEFT JOIN summaries s ON s.job_id=j.id WHERE j.id=$1`, [id])).rows[0];
  if (!row) throw new LabError('JOB_NOT_FOUND', 'Không tìm thấy Job ID.', false, 404);
  const { test_config, lease_owner, lease_until, ...publicRow } = row;
  return publicRow;
}
export async function event(jobId: string | null, worker: string, name: string, detail = {}) {
  await pool.query('INSERT INTO process_events(job_id,worker_id,event,detail) VALUES($1,$2,$3,$4)', [jobId,worker,name,detail]);
  console.log(JSON.stringify({ event: name, job_id: jobId, worker_id: worker, pid: process.pid, ...detail }));
}
