import {pool} from '../packages/database/src/db.js';
import {publish} from '../packages/messaging/src/broker.js';
import {Evidence,request,faults,submit,done,until,video,dbSnapshot,mockSnapshot} from './helpers/lab.js';
const cases:Record<string,{mode:string;run:(e:Evidence)=>Promise<void>}>= {
  H0:{mode:'V1',run:async e=>{
    await faults(e.run_id);const response=await submit(e.run_id);e.ids.push(response.body.job_id);const at202=await dbSnapshot(e.ids);await done(e.ids[0]);
    await until(()=>dbSnapshot(e.ids),s=>s.events.some(x=>x.event==='ACK_SENT'));
    const db=await dbSnapshot(e.ids),calls=await mockSnapshot(e.ids);e.actual={http_status:response.status,response_latency_ms:response.latency_ms,status_at_response:at202.jobs[0].status,job_status:db.jobs[0].status,attempt_count:db.attempts.length,llm_call_count:calls.length};e.expected={http_status:202,attempt_count:1,llm_call_count:1,summary_count:1};
    e.assert('202 before work completes',response.status===202&&at202.jobs[0].status==='QUEUED','202 / QUEUED',[response.status,at202.jobs[0].status]);
    e.assert('publisher confirmed',db.events.some(x=>x.event==='PUBLISH_CONFIRMED'),true,db.events.map(x=>x.event));
    e.assert('one successful attempt / summary / call',db.attempts.length===1&&db.attempts[0].result==='SUCCEEDED'&&db.summaries.length===1&&calls.length===1,[1,1,1],[db.attempts.length,db.summaries.length,calls.length]);
    const commit=db.events.find(x=>x.event==='SUMMARY_COMMITTED'),ack=db.events.find(x=>x.event==='ACK_SENT');e.assert('ACK after commit',Boolean(commit&&ack&&ack.id>commit.id),true,[commit?.id,ack?.id]);
  }},
  H1:{mode:'V1',run:async e=>{
    await faults(e.run_id);const responses=await Promise.all(Array.from({length:20},()=>submit(e.run_id)));e.ids=responses.map(r=>r.body.job_id);await Promise.all(e.ids.map(done));
    await until(()=>dbSnapshot(e.ids),s=>s.events.filter(x=>x.event==='ACK_SENT').length===20);
    const before=await mockSnapshot(e.ids),raw=(await pool.query('SELECT * FROM jobs WHERE id=$1',[e.ids[0]])).rows[0];await publish(raw);
    await until(()=>dbSnapshot(e.ids),s=>s.attempts.some(x=>x.result==='DUPLICATE'));
    const db=await dbSnapshot(e.ids),calls=await mockSnapshot(e.ids),workers=[...new Set(db.attempts.filter(x=>x.result==='SUCCEEDED').map(x=>x.worker_id))];
    e.expected={done_jobs:20,summary_count:20,llm_call_count:20,worker_count:2};e.actual={done_jobs:db.jobs.filter(j=>j.status==='DONE').length,summary_count:db.summaries.length,llm_call_count:calls.length,workers};
    e.assert('20 jobs accepted and done',responses.every(r=>r.status===202)&&db.jobs.every(j=>j.status==='DONE'),20,e.actual.done_jobs);
    e.assert('both workers process jobs',workers.includes('worker-1')&&workers.includes('worker-2'),2,workers);
    e.assert('one summary and success per job',db.summaries.length===20&&e.ids.every(id=>db.attempts.filter(a=>a.job_id===id&&a.result==='SUCCEEDED').length===1),20,db.summaries.length);
    e.assert('duplicate delivery does not call LLM again',before.length===20&&calls.length===20,20,calls.length);
  }},
  F7:{mode:'V1',run:async e=>{
    const id=await video(`V7-${e.run_id}`);await faults(e.run_id,{version_delays:{'1':2500,'2':200}});
    const first=await submit(e.run_id,'V1',id),second=await submit(e.run_id,'V1',id);e.ids=[first.body.job_id,second.body.job_id];
    await done(e.ids[1]);const interim=await request(`/videos/${id}/summary`);await e.snapshot('version2_done_first');await done(e.ids[0]);const current=await request(`/videos/${id}/summary`);const db=await dbSnapshot(e.ids);
    e.expected={current_version:2,completion_order:[2,1]};e.actual={current_version:current.body.version,completion_order:db.summaries.slice().sort((a,b)=>new Date(a.created_at).getTime()-new Date(b.created_at).getTime()).map(x=>x.version)};
    e.assert('newer version finishes first',db.summaries.length===2&&new Date(db.summaries[1].created_at)<new Date(db.summaries[0].created_at),[2,1],e.actual.completion_order);
    e.assert('current summary remains highest DONE',interim.body.version===2&&current.body.version===2,2,current.body.version);
  }}
};
const selected=process.argv.slice(2).length?process.argv.slice(2):['H0','F7'];let passed=true;
try{for(const name of selected){if(!cases[name])throw new Error(`Unknown case ${name}`);const spec=cases[name],e=new Evidence(name,spec.mode);let error;try{await spec.run(e);}catch(err){error=err;}passed=(await e.save(error))&&passed;}}
finally{await pool.end();}
if(!passed)process.exitCode=1;
