import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import { fareAt, migratePricing, validPickup } from '../shared/pricing.js';
import { database } from '../shared/db.js';
import { config, now } from '../shared/config.js';
import { ApiDriver } from './smoke.js';

const memory = new Database(':memory:');
memory.exec(`CREATE TABLE booking_intents(id TEXT PRIMARY KEY); CREATE TABLE bookings(id TEXT PRIMARY KEY,amount INTEGER); INSERT INTO bookings VALUES('historical',12345)`);
migratePricing(memory); migratePricing(memory);
assert.deepEqual(memory.prepare('SELECT amount,pickup_at FROM bookings WHERE id=?').get('historical'), { amount:12345,pickup_at:null });
for (const [time,extra] of [['06:00',0],['07:00',15000],['08:30',15000],['09:00',0],['17:00',15000],['19:00',0],['22:00',20000],['00:00',20000],['05:30',20000]] as const) {
  assert.equal(fareAt(memory,45000,Date.parse(`2026-10-30T${time}:00+07:00`)/1000).total,45000+extra,time);
}
assert.equal(validPickup(1800,0),true);assert.equal(validPickup(1799,0),false);assert.equal(validPickup(1800,1),false);assert.equal(validPickup(7*86400,0),true);assert.equal(validPickup(7*86400+1800,0),false);
memory.close();
// An isolated fixture changes only the quote's expiry to exercise a ten-minute boundary
// without shortening production TTL or bypassing login/consent/business APIs.
for (const mode of ['baseline','secure'] as const) {
  const c=config(mode),driver=new ApiDriver(c,'bob');await driver.login();
  const quote=await driver.quote();
  const start=await (await driver.post('/api/booking-intents',{quote_id:quote.id})).json() as any;
  const callback=await driver.authorize(start.redirect);
  assert.equal(new URL(callback.response.headers.get('location')!,c.taxi).searchParams.get('intent'),start.intent_id);
  const db=database(c,'taxi');db.prepare('UPDATE fare_quotes SET expires_at=? WHERE id=?').run(now(),quote.id);db.close();
  const before=await driver.observe();const result=await driver.post('/api/bookings',{intent_id:start.intent_id});assert.equal(result.status,409);assert.equal((await result.json() as any).error,'quote_expired');
  const after=await driver.observe();assert.equal(after.booking_count,before.booking_count);assert.equal(after.wallet.charge_count,before.wallet.charge_count);
  assert.equal((await driver.browser.fetch(`${c.taxi}/api/fare-quotes/${quote.id}`)).status,409);
  // Only this harness's Wallet fixture is changed; the API still decides the outcome.
  const wallet=database(c,'wallet');wallet.prepare('UPDATE wallets SET balance=0 WHERE user_id=?').run('bob');wallet.close();
  const insufficient=await driver.action('book');assert.equal(insufficient.body.status,'failed');assert.equal(insufficient.body.result.error,'insufficient_funds');
  assert.equal((await driver.observe()).wallet.charge_count,before.wallet.charge_count);
  const persisted=await (await driver.browser.fetch(`${c.taxi}/api/bookings/${insufficient.body.job}`)).json() as any;assert.equal(persisted.status,'payment_failed');
  // Restore this account fixture so subsequent independent ownership tests start clean.
  const restore=database(c,'wallet');restore.prepare('UPDATE wallets SET balance=1000000 WHERE user_id=?').run('bob');restore.close();
  await driver.action('logout');
}
console.log('Pricing PASS: tariff boundaries, pickup limits, idempotent migration, expired quote after real consent causes no charge.');
