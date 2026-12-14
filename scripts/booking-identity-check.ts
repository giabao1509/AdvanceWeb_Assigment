import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import { config, type Mode } from '../shared/config.js';
import { database } from '../shared/db.js';
import { migrateBookingIdentity } from '../shared/booking-identity.js';
import { ApiDriver } from './smoke.js';

const memory=new Database(':memory:');
memory.exec(`CREATE TABLE routes(id TEXT PRIMARY KEY,origin_id TEXT,destination_id TEXT);
  CREATE TABLE bookings(id TEXT PRIMARY KEY,user_id TEXT,route_id TEXT,pickup_at INTEGER,status TEXT);
  INSERT INTO routes VALUES('r','a','b');
  INSERT INTO bookings VALUES('failed-first','alice','r',1234,'payment_failed'),('paid-later','alice','r',1234,'confirmed'),('other-user','bob','r',1234,'confirmed');`);
migrateBookingIdentity(memory);migrateBookingIdentity(memory);
assert.equal((memory.prepare('SELECT COUNT(*) n FROM bookings').get() as any).n,3);
assert.equal((memory.prepare('SELECT booking_id FROM booking_slots WHERE user_id=?').get('alice') as any).booking_id,'paid-later');
assert.equal((memory.prepare('SELECT COUNT(*) n FROM booking_slots').get() as any).n,2);memory.close();

async function submit(driver:ApiDriver,quote:any,payment_mode='immediate') {
  const startResponse=await driver.post('/api/booking-intents',{quote_id:quote.id,payment_mode});const start=await startResponse.json() as any;
  assert.equal(startResponse.status,200);
  if(start.existing_booking)return {status:200,body:start};
  if(start.redirect)await driver.authorize(start.redirect);
  const response=await driver.post('/api/bookings',{intent_id:start.intent_id});return {status:response.status,body:await response.json() as any};
}
export async function bookingIdentityCheck(mode:Mode) {
  const c=config(mode),alice=new ApiDriver(c);await alice.link();
  const before=await alice.observe(),q1=await alice.quote('ben-thanh-airport',14),q2=await alice.quote('ben-thanh-airport',14);
  const starts=await Promise.all([alice.post('/api/booking-intents',{quote_id:q1.id}),alice.post('/api/booking-intents',{quote_id:q2.id})]);
  const intents=await Promise.all(starts.map(r=>r.json())) as any[];assert(intents.every(i=>i.next==='booking'));
  const responses=await Promise.all(intents.map(i=>alice.post('/api/bookings',{intent_id:i.intent_id})));
  const results=await Promise.all(responses.map(r=>r.json())) as any[];
  assert.deepEqual(responses.map(r=>r.status).sort(),[200,201]);assert.equal(results[0].job,results[1].job);
  const original=results.find(r=>!r.existing_booking),duplicate=results.find(r=>r.existing_booking);
  assert(!JSON.stringify(duplicate.trace).includes('/wallet/charges'));
  const after=await alice.observe();assert.equal(after.booking_count,before.booking_count+1);assert.equal(after.jobs.length,before.jobs.length+1);assert.equal(after.wallet.charge_count,before.wallet.charge_count+1);
  const repeat=await submit(alice,await alice.quote('ben-thanh-airport',14));assert.equal(repeat.body.job,original.job);assert.equal(repeat.body.existing_booking,true);assert.equal(repeat.body.status,'completed');
  assert.equal((await alice.observe()).wallet.charge_count,after.wallet.charge_count);
  const tariff=database(c,'taxi');const base=(tariff.prepare('SELECT base_fare FROM routes WHERE id=?').get('ben-thanh-airport') as any).base_fare;tariff.prepare('UPDATE routes SET base_fare=base_fare+12000 WHERE id=?').run('ben-thanh-airport');tariff.close();
  try {const repriced=await alice.quote('ben-thanh-airport',14);assert.equal(repriced.total,q1.total+12000);const unchanged=await submit(alice,repriced);assert.equal(unchanged.body.booking.amount,original.booking.amount);assert.equal((await alice.observe()).wallet.charge_count,after.wallet.charge_count);}
  finally {const db=database(c,'taxi');db.prepare('UPDATE routes SET base_fare=? WHERE id=?').run(base,'ben-thanh-airport');db.close();}
  for(const quote of [await alice.quote('ben-thanh-airport',14.5),await alice.quote('ben-thanh-airport',14,2),await alice.quote('ben-thanh-mien-dong',14),await alice.quote('airport-ben-thanh',14)]) {
    const result=await submit(alice,quote);assert.equal(result.status,201);assert.notEqual(result.body.job,original.job);
  }
  const pending=await submit(alice,await alice.quote('ben-thanh-mien-dong',16),'offline');assert.equal(pending.status,201);assert.equal(pending.body.status,'pending');
  const beforePendingDuplicate=await alice.observe();const pendingDuplicate=await submit(alice,await alice.quote('ben-thanh-mien-dong',16));assert.equal(pendingDuplicate.body.job,pending.body.job);assert.equal(pendingDuplicate.body.status,'pending');assert.equal((await alice.observe()).wallet.charge_count,beforePendingDuplicate.wallet.charge_count);
  const bob=new ApiDriver(c,'bob');await bob.link();const own=await submit(bob,await bob.quote('ben-thanh-airport',14));assert.equal(own.status,201);assert.notEqual(own.body.job,original.job);
  const wallet=database(c,'wallet');const balance=(wallet.prepare('SELECT balance FROM wallets WHERE user_id=?').get('bob') as any).balance;wallet.prepare('UPDATE wallets SET balance=0 WHERE user_id=?').run('bob');wallet.close();
  const failed=await submit(bob,await bob.quote('ben-thanh-landmark',14));assert.equal(failed.body.status,'failed');const failedBefore=await bob.observe();
  const failedDuplicate=await submit(bob,await bob.quote('ben-thanh-landmark',14));assert.equal(failedDuplicate.body.job,failed.body.job);assert.equal(failedDuplicate.body.status,'failed');assert.equal((await bob.observe()).wallet.charge_count,failedBefore.wallet.charge_count);
  const restored=database(c,'wallet');restored.prepare('UPDATE wallets SET balance=? WHERE user_id=?').run(balance,'bob');restored.close();
  const retry=await bob.action('retry',{id:failed.body.job});assert.equal(retry.body.status,'completed');assert.equal((await submit(bob,await bob.quote('ben-thanh-landmark',14))).body.status,'completed');
  // Preserve an old duplicate row but block its payment/retry through the actual API.
  const legacyId='legacy-duplicate',legacyTrip='legacy-duplicate-trip',legacyTicket='VE-LEGACY-DUP';
  const legacy=database(c,'taxi'),b=original.booking;
  legacy.transaction(()=>{
    legacy.prepare("INSERT INTO booking_intents(id,user_id,session_hash,payment_mode,status,job_id,trace,expires_at,trip_id) VALUES(?,'alice','historical','immediate','completed',?,'[]',?,?)").run(legacyId,legacyId,Math.floor(Date.now()/1000)+600,legacyTrip);
    legacy.prepare("INSERT INTO jobs VALUES(?,'alice',?,0,'failed',?,0)").run(legacyId,legacyTrip,JSON.stringify({booking:{...b,ticket_id:legacyTicket,trip_id:legacyTrip},steps:[]}));
    legacy.prepare("INSERT INTO bookings(id,ticket_id,trip_id,user_id,origin,destination,amount,status,job_id,intent_id,route_id,pickup_at,base_fare,surcharge) VALUES(?,?,?,'alice',?,?,?,'payment_failed',?,?,?,?,?,?)").run(legacyId,legacyTicket,legacyTrip,b.from,b.to,b.amount,legacyId,legacyId,b.route_id,b.pickup_at,b.base_fare,b.surcharge);
  }).immediate();migrateBookingIdentity(legacy);legacy.close();
  const legacyBefore=await alice.observe();const rejected=await alice.action('retry',{id:legacyId});assert.equal(rejected.body.error,'duplicate_trip_exists');assert.equal((await alice.observe()).wallet.charge_count,legacyBefore.wallet.charge_count);
  await alice.action('logout');await bob.action('logout');
  console.log(`${mode}: booking identity PASS (different intents concurrently, paid/pending/failed duplicate, explicit retry, distinct time/date/endpoints/account, historical migration)`);
}
