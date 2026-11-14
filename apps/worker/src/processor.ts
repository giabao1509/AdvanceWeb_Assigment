import { randomUUID } from 'node:crypto';
import { pool,transaction } from '../../../packages/database/src/db.js';
import { event } from '../../../packages/database/src/jobs.js';
import type { Job } from '../../../packages/shared/src/types.js';
import { typedError,errorRecord } from '../../../packages/shared/src/errors.js';
import { mockGenerate } from '../../api/src/baseline.js';
import { getTranscript,stage } from './transcripts/youtube.js';
import { realGenerate } from './summarizers/openai.js';
export async function claim(jobId:string,worker:string,redelivered:boolean){return transaction(async c=>{
  const job=(await c.query<Job>('SELECT * FROM jobs WHERE id=$1 FOR UPDATE',[jobId])).rows[0];if(!job)return {kind:'missing' as const};
  if(job.lease_until&&new Date(job.lease_until).getTime()>Date.now()&&job.status==='QUEUED')return {kind:'busy' as const};
  await c.query("UPDATE processing_attempts SET result='CRASHED',finished_at=now(),error_type='ProcessCrash',error_code='LEASE_EXPIRED' WHERE job_id=$1 AND finished_at IS NULL",[jobId]);
  const n=Number((await c.query('SELECT coalesce(max(attempt_no),0)+1 AS n FROM processing_attempts WHERE job_id=$1',[jobId])).rows[0].n);const terminal=job.status!=='QUEUED';
  const attempt=(await c.query(`INSERT INTO processing_attempts(job_id,message_id,attempt_no,replay_generation,worker_id,redelivered,result,finished_at) VALUES($1,$2,$3,$4,$5,$6,$7,CASE WHEN $7::text IS NULL THEN NULL ELSE now() END) RETURNING *`,[jobId,job.message_id,n,job.replay_generation,worker,redelivered,terminal?'DUPLICATE':null])).rows[0];
  if(terminal)return {kind:'duplicate' as const,job,attempt};
  const owner=`${worker}:${randomUUID()}`;await c.query("UPDATE jobs SET lease_owner=$2,lease_until=now()+interval '8 seconds',updated_at=now() WHERE id=$1",[jobId,owner]);
  return {kind:'claimed' as const,job,attempt,owner};
});}
export async function processJob(job:Job,attempt:{id:number},owner:string,worker:string){
  const heartbeat=setInterval(()=>{void pool.query("UPDATE jobs SET lease_until=now()+interval '8 seconds' WHERE id=$1 AND lease_owner=$2",[job.id,owner]).catch(()=>{});},1000);
  try{
    let result:{content:string;provider:string;model:string};let source='fixture';
    try{await stage(job,'SUMMARIZING');if(job.provider_mode==='mock')result=await mockGenerate(job);else{const transcript=await getTranscript(job);source=transcript.source;await stage(job,'SUMMARIZING');result=await realGenerate(job,transcript,attempt.id);}}
    catch(e){return {ok:false as const,error:typedError(e)};}
    await transaction(async c=>{
      const lock=(await c.query('SELECT lease_owner FROM jobs WHERE id=$1 FOR UPDATE',[job.id])).rows[0];if(lock.lease_owner!==owner)throw new Error('Lease lost');
      await c.query(`INSERT INTO summaries(id,job_id,video_id,version,content,language,provider,model,transcript_source) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT(job_id) DO NOTHING`,[randomUUID(),job.id,job.video_id,job.version,result.content,job.options.language,result.provider,result.model,source]);
      await c.query("UPDATE jobs SET status='DONE',stage='DONE',lease_owner=NULL,lease_until=NULL,last_error=NULL,updated_at=now() WHERE id=$1",[job.id]);
      await c.query("UPDATE processing_attempts SET result='SUCCEEDED',finished_at=now() WHERE id=$1",[attempt.id]);
    });
    await event(job.id,worker,'SUMMARY_COMMITTED',{attempt_id:attempt.id});return {ok:true as const};
  }finally{clearInterval(heartbeat);}
}
export async function terminalFailure(job:Job,attempt:{id:number},error:ReturnType<typeof typedError>){await transaction(async c=>{
  await c.query('UPDATE processing_attempts SET result=$2,error_type=$3,error_code=$4,finished_at=now() WHERE id=$1',[attempt.id,error.transient?'TRANSIENT_ERROR':'PERMANENT_ERROR',error.name,error.code]);
  await c.query("UPDATE jobs SET status='DEAD_LETTERED',stage='DEAD_LETTERED',last_error=$2,lease_owner=NULL,lease_until=NULL,updated_at=now() WHERE id=$1",[job.id,errorRecord(error)]);
});}
