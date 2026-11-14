import { pool } from '../../../packages/database/src/db.js';
import { event } from '../../../packages/database/src/jobs.js';
import { openBroker } from '../../../packages/messaging/src/broker.js';
import { claim,processJob,terminalFailure } from './processor.js';
const worker=process.env.WORKER_ID||'worker-local';const sleep=(ms:number)=>new Promise(r=>setTimeout(r,ms));
setInterval(()=>{void pool.query('INSERT INTO worker_heartbeats(worker_id,pid) VALUES($1,$2) ON CONFLICT(worker_id) DO UPDATE SET updated_at=now(),pid=$2',[worker,process.pid]).catch(()=>{});},1000);
for(;;){try{
  const {connection,channel}=await openBroker();await channel.prefetch(1);await event(null,worker,'WORKER_CONNECTED',{pid:process.pid});
  const closed=new Promise<void>(resolve=>connection.once('close',()=>resolve()));
  await channel.consume('summaries',delivery=>{if(!delivery)return;void(async()=>{
    const body=JSON.parse(delivery.content.toString());const stored=(await pool.query('SELECT * FROM jobs WHERE id=$1',[body.job_id])).rows[0];
    if(!stored||stored.message_id!==body.message_id||stored.execution_mode!==body.execution_mode||stored.video_id!==body.video_id||stored.version!==body.version){await event(null,worker,'INVALID_MESSAGE');channel.nack(delivery,false,false);return;}
    let state=await claim(body.job_id,worker,delivery.fields.redelivered);while(state.kind==='busy'){await sleep(250);state=await claim(body.job_id,worker,delivery.fields.redelivered);}
    if(state.kind==='missing'){channel.nack(delivery,false,false);return;}
    if(state.kind==='duplicate'){await event(body.job_id,worker,'DUPLICATE_COMMITTED');channel.ack(delivery);await event(body.job_id,worker,'ACK_SENT');return;}
    const result=await processJob(state.job,state.attempt,state.owner,worker);if(!result.ok)await terminalFailure(state.job,state.attempt,result.error);
    channel.ack(delivery);await event(body.job_id,worker,'ACK_SENT');
  })().catch(async()=>{console.error(JSON.stringify({event:'DELIVERY_INFRA_ERROR',worker_id:worker}));await connection.close().catch(()=>{});});},{noAck:false});await closed;
}catch{console.error(JSON.stringify({event:'WORKER_RECONNECTING',worker_id:worker}));}await sleep(1000);}
