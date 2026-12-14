import assert from 'node:assert/strict';
import { config, type Config, type Mode } from '../shared/config.js';
import { BrowserSession, field, rawToken } from '../shared/fixtures.js';
import { decrypt } from '../shared/crypto.js';
import { runCase } from '../shared/cases.js';
import { database } from '../shared/db.js';

// Actions exercise public application endpoints. Read-only SQLite observations verify persisted effects independently.
export class ApiDriver {
  browser = new BrowserSession();
  lastIntent = ''; lastJob = '';
  constructor(public c: Config, public user = 'alice') {}
  async state(): Promise<any> { return (await this.browser.fetch(`${this.c.taxi}/api/state`)).json(); }
  async observe(): Promise<any> {
    const state = await this.state(), taxi = database(this.c, 'taxi', true), wallet = database(this.c, 'wallet', true);
    try { return { ...state, jobs: (taxi.prepare('SELECT * FROM jobs WHERE user_id=? ORDER BY rowid DESC').all(this.user) as any[]).map(j => ({ ...j, detail: JSON.parse(j.detail) })),
      wallet: { wallets: wallet.prepare('SELECT user_id,balance FROM wallets').all(), charge_count: (wallet.prepare('SELECT COUNT(*) n FROM charges').get() as any).n }, booking_count: (taxi.prepare('SELECT COUNT(*) n FROM bookings WHERE user_id=?').get(this.user) as any).n }; }
    finally { taxi.close(); wallet.close(); }
  }
  async post(path: string, body: Record<string, string> = {}) {
    const state = await this.state();
    return this.browser.fetch(`${this.c.taxi}${path}`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', origin: this.c.taxi }, body: new URLSearchParams({ csrf: state.csrf, ...body }) });
  }
  async login(password = `Taxi-${this.user}-2026!`) {
    await this.browser.fetch(`${this.c.taxi}/login`);
    return this.post('/login', { username: this.user, password });
  }
  async authorize(url: string, decision = 'allow') {
    let response = await this.browser.fetch(url);
    if (response.status === 200) {
      const html = await response.text();
      response = await this.browser.fetch(`${this.c.as}/login`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', origin: this.c.as }, body: new URLSearchParams({ username: this.user, password: this.user === 'alice' ? this.c.alicePassword : this.c.bobPassword, csrf: field(html, 'csrf'), request: field(html, 'request') }) });
    }
    assert.equal(response.status, 302);
    response = await this.browser.fetch(new URL(response.headers.get('location')!, this.c.as).href);
    const html = await response.text();
    response = await this.browser.fetch(`${this.c.as}/consent`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', origin: this.c.as }, body: new URLSearchParams({ csrf: field(html, 'csrf'), request: field(html, 'request'), decision }) });
    const callback = response.headers.get('location')!;
    response = await this.browser.fetch(callback); assert.equal(response.status, 302);
    return { response, callback };
  }
  async link() {
    assert.equal((await this.login()).status, 302);
    const start = await (await this.post('/oauth/start')).json() as any;
    const result = await this.authorize(start.redirect);
    assert.equal(result.response.headers.get('location'), '/?notice=linked');
    return (await (await this.browser.fetch(`${this.c.taxi}/api/diagnostics`)).json() as any).oauth_result;
  }
  async action(action: string, extra: Record<string, string> = {}) {
    if (action === 'login') { const r = await this.login(); return { status: r.status, body: { ok: r.status === 302 } }; }
    if (['charge', 'book', 'schedule'].includes(action)) {
      const quote = await this.quote(extra.route_id);
      const startResponse = await this.post('/api/booking-intents', { quote_id: quote.id, payment_mode: action === 'schedule' ? 'offline' : 'immediate' });
      const start = await startResponse.json() as any;
      if(start.existing_booking){this.lastJob=start.job;return {status:startResponse.status,body:start};}
      assert.equal(startResponse.status, 200); this.lastIntent = start.intent_id;
      if (start.redirect) {
        const authorized = await this.authorize(start.redirect);
        assert.equal(new URL(authorized.response.headers.get('location')!, this.c.taxi).searchParams.get('intent'), start.intent_id);
      }
      const response = await this.post('/api/bookings', { intent_id: start.intent_id });
      const body = await response.json() as any; this.lastJob = body.job;
      return { status: response.status, body };
    }
    const path = action === 'logout' ? '/session/logout' : action === 'start' ? '/oauth/start' : action === 'retry' ? `/api/bookings/${extra.id || this.lastJob}/retry` : `/api/wallet/${action}`;
    const response = await this.post(path, extra);
    return { status: response.status, body: await response.json() as any };
  }
  async quote(route_id = 'ben-thanh-airport', hour?: number, days = 1) {
    let pickup = Math.ceil((Date.now()/1000 + 3600)/1800)*1800;
    if (hour !== undefined) { const day = new Date(Date.now()+7*3600000); day.setUTCDate(day.getUTCDate()+days); day.setUTCHours(Math.floor(hour),Math.round((hour%1)*60),0,0); pickup = day.getTime()/1000 - 7*3600; }
    const pickup_at = new Date((pickup+7*3600)*1000).toISOString().slice(0,19)+'+07:00';
    const response = await this.post('/api/fare-quotes', { route_id, pickup_at });
    assert.equal(response.status,201);return response.json() as Promise<any>;
  }
  async revoke() {
    const db=database(this.c,'taxi',true);
    const link=db.prepare('SELECT vault FROM links WHERE user_id=?').get(this.user) as any;db.close();
    // Observe the resource-token policy independently from Taxi's link-status policy.
    const tokens=link?.vault?decrypt<any>(link.vault,this.c.vaultKey,`${this.c.mode}:${this.user}:taxi-web`):null;
    const html = await (await this.browser.fetch(`${this.c.as}/account`)).text();
    const response = await this.browser.fetch(`${this.c.as}/account/revoke`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', origin: this.c.as }, body: new URLSearchParams({ csrf: field(html, 'csrf') }) });
    assert.equal(response.status, 302);
    if (!tokens) return null;
    const resource=await fetch(`${this.c.api}/wallet/balance`,{headers:{authorization:`Bearer ${tokens.access_token}`}});
    const refresh=await rawToken(this.c,{grant_type:'refresh_token',refresh_token:tokens.refresh_token});
    return { resource_status:resource.status,resource_body:await resource.json(),as_refresh_status:refresh.status,as_refresh_error:refresh.body.error || null };
  }
}
export async function smoke(c: Config) {
  const driver = new ApiDriver(c);
  assert.equal((await driver.post('/api/bookings')).status,401);
  assert.equal((await driver.login('incorrect-password')).status,401);
  await driver.login();
  const before = await driver.observe();
  const normal = await driver.quote('ben-thanh-airport',12), peak = await driver.quote('ben-thanh-airport',8), night = await driver.quote('ben-thanh-airport',23);
  assert.equal(peak.total-normal.total,15000); assert.equal(night.total-normal.total,20000);
  assert.equal((await driver.post('/api/fare-quotes',{route_id:'missing',pickup_at:new Date((normal.pickup_at+7*3600)*1000).toISOString().slice(0,19)+'+07:00'})).status,400);
  assert.equal((await driver.post('/api/fare-quotes',{route_id:normal.route_id,pickup_at:'2020-01-01T12:00:00+07:00'})).status,400);
  assert.equal((await driver.post('/api/booking-intents')).status,409);
  assert.equal((await driver.post('/api/bookings')).status,403);
  // Explicitly unlink through real revocation/refresh if a previous evidence scenario left a grant.
  if ((await driver.state()).link?.status==='linked') { await driver.link();await driver.revoke();await driver.action('refresh'); }
  // Both modes use a new Taxi account's state on an isolated harness at first entry.
  const pending=await (await driver.post('/api/booking-intents',{quote_id:normal.id})).json() as any;
  assert(pending.redirect,'first booking needs consent');
  const secondSession=new ApiDriver(c);await secondSession.login();
  assert.equal((await secondSession.post('/api/bookings',{intent_id:pending.intent_id})).status,403);
  assert.equal((await driver.post('/api/bookings',{intent_id:pending.intent_id})).status,403);
  const denied=await driver.authorize(pending.redirect,'deny');assert.equal(denied.response.headers.get('location'),'/?notice=link_failed');
  assert.equal((await driver.post('/api/bookings',{intent_id:pending.intent_id})).status,403);
  assert.equal((await driver.observe()).booking_count,before.booking_count);
  assert.equal((await driver.observe()).wallet.charge_count,before.wallet.charge_count);
  // First actual booking captures login/consent/token before creating the trip.
  const first=await driver.action('book');assert.equal(first.status,201);assert.equal(first.body.status,'completed');
  assert(JSON.stringify(first.body.trace).includes('POST /consent'));
  const firstIntent=driver.lastIntent, firstJob=driver.lastJob;
  const trace=first.body.trace;
  const balance=await driver.action('balance');assert.equal(balance.body.steps.at(-1).status,200);
  const secondQuote=await driver.quote('ben-thanh-landmark',12);
  const start=await (await driver.post('/api/booking-intents',{quote_id:secondQuote.id,amount:'1'})).json() as any;
  assert.equal(start.next,'booking');assert.equal(start.redirect,undefined,'reuse grant without consent');
  const [a,b]=await Promise.all([driver.post('/api/bookings',{intent_id:start.intent_id,amount:'1'}),driver.post('/api/bookings',{intent_id:start.intent_id})]);
  const [aa,bb]=await Promise.all([a.json(),b.json()]) as any[];assert.equal(aa.job,bb.job);
  assert.equal(aa.booking.amount,secondQuote.total);
  const original = await driver.browser.fetch(`${c.taxi}/api/bookings/${firstJob}`);assert.equal((await original.json() as any).status,'confirmed');
  const replay=await driver.post('/api/bookings',{intent_id:firstIntent});assert.equal(replay.status,200);assert.equal((await replay.json() as any).job,firstJob);
  const retry=await driver.action('retry',{id:firstJob});assert.equal(retry.body.status,'completed');assert.equal(retry.body.steps.at(-1).response.duplicate,true);
  assert.equal(retry.body.booking.ticket_id,first.body.booking.ticket_id);
  assert.equal((await driver.observe()).booking_count,before.booking_count+2);assert.equal((await driver.observe()).wallet.charge_count,before.wallet.charge_count+2);
  const other=new ApiDriver(c,'bob');await other.login();assert.equal((await other.post(`/api/bookings/${firstJob}/retry`)).status,404);assert.equal((await other.browser.fetch(`${c.taxi}/api/bookings/${firstJob}`)).status,404);
  assert.equal((await other.post('/api/booking-intents',{quote_id:secondQuote.id})).status,409);
  const otherDiagnostics=await (await other.browser.fetch(`${c.taxi}/api/diagnostics`)).json() as any;assert(!otherDiagnostics.jobs.some((j:any)=>j.id===firstJob));
  const bootstrap=await driver.state();assert(!('events' in bootstrap));assert(!('jobs' in bootstrap));assert(!('vault' in bootstrap.link));
  assert.equal((await driver.browser.fetch(`${c.as}/internal/grant-status`,{method:'POST',headers:{'content-type':'application/x-www-form-urlencoded'},body:new URLSearchParams({refresh_token:'not-a-token',wallet_sub:'alice'})})).status,401);
  const callbackStart=await (await driver.post('/oauth/start')).json() as any;const callback=await driver.authorize(callbackStart.redirect);assert.equal((await driver.browser.fetch(callback.callback)).headers.get('location'),'/?notice=callback_rejected');
  const csrf=await driver.browser.fetch(`${c.taxi}/api/bookings`,{method:'POST',headers:{'content-type':'application/x-www-form-urlencoded',origin:c.taxi},body:new URLSearchParams({csrf:'invalid',intent_id:firstIntent})});assert.equal(csrf.status,403);
  const m2m=await runCase(c,'m2m');assert.equal(m2m.protected,c.mode==='secure');
  {
    const unusedQuote=await driver.quote('landmark-airport',15);const unusedIntent=await (await driver.post('/api/booking-intents',{quote_id:unusedQuote.id})).json() as any;
    assert.equal(unusedIntent.next,'booking');
    const probe=await driver.revoke();assert.equal(probe?.resource_status,200);assert.equal(probe?.as_refresh_status,c.mode==='secure'?400:200);
    const afterRevoke=await driver.state();assert.equal(afterRevoke.link.status,'revoked');assert.equal(afterRevoke.wallet,null);
    const snapshot=await driver.observe();
    const blocked=await driver.post('/api/bookings',{intent_id:unusedIntent.intent_id});assert.equal(blocked.status,409);assert.equal((await blocked.json() as any).error,'wallet_revoked');
    assert.equal((await driver.observe()).booking_count,snapshot.booking_count);assert.equal((await driver.observe()).wallet.charge_count,snapshot.wallet.charge_count);
    const resumed=await (await driver.post('/api/booking-intents',{quote_id:unusedQuote.id})).json() as any;assert(resumed.redirect);assert.equal(resumed.intent_id,unusedIntent.intent_id);
    assert.equal((await driver.action('refresh')).status,409);
    const failed=await driver.action('retry',{id:firstJob});assert.equal(failed.body.status,'failed');assert.equal((await (await driver.browser.fetch(`${c.taxi}/api/bookings/${firstJob}`)).json() as any).status,'confirmed');
    const newQuote=await driver.quote('airport-ben-thanh',15);const newIntent=await (await driver.post('/api/booking-intents',{quote_id:newQuote.id})).json() as any;assert(newIntent.redirect);
  }
  for(const path of ['/demo/login','/demo/book','/demo/case'])assert.equal((await driver.post(path)).status,404);
  await secondSession.action('logout');await other.action('logout');await driver.action('logout');
  return {mode:c.mode,trace,balance:balance.body,charge:first.body,retry:retry.body,m2m,passed:true,checks:['real password authentication','deny creates no trip/charge','server pricing and time validation','first consent then reuse grant','server ignores client amount','concurrent same intent creates once','same trip retry debits once','owner/session/CSRF guards','diagnostics isolated and lazy','callback replay denied','revoke preserves confirmed trip','demo routes absent']};
}
if (process.argv[1]?.endsWith('smoke.ts')) for (const mode of ['baseline', 'secure'] as Mode[]) {
  const result = await smoke(config(mode)); console.log(`${mode}: PASS real login, OAuth consent, booking API, deny/guards, same-ticket retry, ownership, no demo routes (${result.checks.length} checks)`);
}
