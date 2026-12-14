import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { resolve } from 'node:path';
import { readFileSync } from 'node:fs';
import { ready } from './runtime.js';
import { chromium, expect } from '@playwright/test';

// Independent real processes let this check interrupt AS without a special app endpoint.
process.env.LAB_DATA_ROOT=resolve('.local','checks',`availability-${Date.now()}`);
process.env.LAB_PORT_OFFSET='6000';
const { setup }=await import('./setup.js');
const { config }=await import('../shared/config.js');
const { ApiDriver }=await import('./smoke.js');
const { database }=await import('../shared/db.js');
await setup();const c=config('secure');
function start(service:string) {
  return spawn(process.execPath,['--import','tsx',`apps/${service}.ts`],{stdio:['ignore','ignore','inherit','ipc'],windowsHide:true,
    env:{...process.env,LAB_MODE:'secure',LAB_CONFIG:readFileSync(resolve(c.dir,'config.json'),'utf8')}});
}
async function stop(child:ChildProcess) {
  if(child.exitCode!==null || child.signalCode!==null)return;
  const exited=new Promise<void>(resolve=>child.once('exit',()=>resolve()));
  if(child.connected)child.send('shutdown');else child.kill('SIGTERM');
  await exited;
}
let as=start('wallet-as');const api=start('wallet-api'),taxi=start('taxi');
const browser=await chromium.launch({channel:'msedge',headless:true});
try {
  await ready([c]);const driver=new ApiDriver(c);await driver.link();
  const page=await browser.newPage();const errors:string[]=[];page.on('pageerror',error=>errors.push(error.message));
  await page.goto(c.taxi);await page.locator('#session-button').click();await page.getByLabel('Mật khẩu Taxi',{exact:true}).fill('Taxi-alice-2026!');await page.getByRole('button',{name:'Đăng nhập Taxi',exact:true}).click();
  await page.getByRole('tab',{name:'Ví của tôi',exact:true}).click();await expect(page.locator('#link-status')).toHaveText('Đã liên kết');
  const db=database(c,'taxi',true),vault=(db.prepare('SELECT vault FROM links WHERE user_id=?').get('alice') as any).vault;db.close();
  await driver.state();await driver.state();
  const unchanged=database(c,'taxi',true);assert.equal((unchanged.prepare('SELECT vault FROM links WHERE user_id=?').get('alice') as any).vault,vault,'state polling must not rotate a token');unchanged.close();
  const quote=await driver.quote();const before=await driver.observe();
  await stop(as);
  assert.equal((await driver.state()).link.status,'unavailable');
  await expect(page.locator('#link-status')).toContainText('Chưa xác minh',{timeout:10000});await expect(page.locator('#balance')).toHaveText('—');
  const denied=await driver.post('/api/booking-intents',{quote_id:quote.id});assert.equal(denied.status,503);assert.equal((await denied.json() as any).error,'grant_status_unavailable');
  const after=await driver.observe();assert.equal(after.booking_count,before.booking_count);assert.equal(after.wallet.charge_count,before.wallet.charge_count);
  as=start('wallet-as');await ready([c]);
  assert.equal((await driver.state()).link.status,'linked');
  await expect(page.locator('#link-status')).toHaveText('Đã liên kết',{timeout:10000});
  const restored=database(c,'taxi',true);assert.equal((restored.prepare('SELECT vault FROM links WHERE user_id=?').get('alice') as any).vault,vault,'AS outage must not delete or refresh the grant');restored.close();
  assert.deepEqual(errors,[]);
  console.log('Availability PASS: real AS shutdown/restart, UI unknown/recovery, no token rotation, no false unlink or new payment during outage.');
} finally {await browser.close();await Promise.all([stop(as),stop(api),stop(taxi)]);}
