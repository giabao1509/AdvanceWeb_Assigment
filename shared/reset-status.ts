import { readFileSync, writeFileSync, renameSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Config } from './config.js';

export type ResetStatus={operation_id:string;mode:string;status:'running'|'complete'|'failed'};
export function writeResetStatus(c:Config,status:ResetStatus) {
  const path=resolve(c.dir,'reset-status.json');
  writeFileSync(`${path}.tmp`,JSON.stringify(status));renameSync(`${path}.tmp`,path);
}
export function readResetStatus(c:Config,id:string):ResetStatus|null {
  if(!/^[A-Za-z0-9_-]{43}$/.test(id))return null;
  try {const status=JSON.parse(readFileSync(resolve(c.dir,'reset-status.json'),'utf8'));return status.operation_id===id?status:null;} catch {return null;}
}
