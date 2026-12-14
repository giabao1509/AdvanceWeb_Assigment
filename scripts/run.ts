import { spawn, type ChildProcess } from 'node:child_process';
import { resolve } from 'node:path';
import { readFileSync } from 'node:fs';
import { config, type Mode } from '../shared/config.js';
import { writeResetStatus } from '../shared/reset-status.js';
import { setup } from './setup.js';
import { resetData } from './reset-data.js';
import { ready } from './runtime.js';

await setup();
const selected=process.argv[2] || 'both';
if(!['both','baseline','secure'].includes(selected))throw new Error('Use both | baseline | secure');
const modes:Mode[]=selected==='both'?['baseline','secure']:[selected as Mode];
type Managed={child:ChildProcess;mode:Mode;service:string;planned:boolean};
const children=new Map<string,Managed>(),resetting=new Set<Mode>();let closing=false;
function finish() {if(!children.size && !resetting.size && process.connected)process.disconnect();}
function startMode(mode:Mode) {
  for(const service of ['wallet-as','wallet-api','taxi']) {
    const c=config(mode),key=`${mode}:${service}`;
    const child=spawn(process.execPath,['--import','tsx',`apps/${service}.ts`],{cwd:process.cwd(),stdio:['inherit','inherit','inherit','ipc'],windowsHide:true,
      env:{...process.env,LAB_MODE:mode,LAB_CONFIG:readFileSync(resolve(c.dir,'config.json'),'utf8'),LAB_MANAGED_RESET:'1'}});
    const record:Managed={child,mode,service,planned:false};children.set(key,record);
    child.on('message',(message:any)=>{
      if(service==='taxi' && message?.type==='reset_mode' && message.mode===mode && /^[A-Za-z0-9_-]{43}$/.test(message.operation_id || ''))void resetMode(mode,message.operation_id);
    });
    child.on('exit',code=>{
      if(children.get(key)===record)children.delete(key);
      if(!record.planned && !closing){console.error(`A server exited (${code}); stopping the lab.`);process.exitCode=1;stop();}
      finish();
    });
  }
}
async function stopChild(record:Managed) {
  if(record.child.exitCode!==null || record.child.signalCode!==null)return;
  record.planned=true;
  const exited=new Promise<void>(resolve=>record.child.once('exit',()=>resolve()));
  if(record.child.connected)record.child.send('shutdown');else record.child.kill('SIGTERM');
  await exited;
}
async function resetMode(mode:Mode,id:string) {
  if(closing || resetting.has(mode))return;
  resetting.add(mode);const c=config(mode);
  writeResetStatus(c,{operation_id:id,mode,status:'running'});
  try {
    await Promise.all([...children.values()].filter(record=>record.mode===mode).map(stopChild));
    if(closing)return;
    await resetData([mode]);
    if(closing)return;
    startMode(mode);await ready([c]);
    writeResetStatus(c,{operation_id:id,mode,status:'complete'});
  } catch(error:any) {
    writeResetStatus(c,{operation_id:id,mode,status:'failed'});console.error(`Reset ${mode} failed: ${error.message}`);
    if(!closing && ![...children.values()].some(record=>record.mode===mode)){await setup([mode]).then(()=>startMode(mode)).catch(()=>{});}
  } finally {resetting.delete(mode);finish();}
}
function stop() {if(closing)return;closing=true;for(const record of children.values())void stopChild(record);}
for(const mode of modes)startMode(mode);
for(const signal of ['SIGINT','SIGTERM'] as const)process.on(signal,stop);
process.on('message',message=>{if(message==='shutdown')stop();});
process.on('disconnect',stop);
