import { chromium, expect } from '@playwright/test';
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { config } from '../shared/config.js';
import { database } from '../shared/db.js';
import { resolve } from 'node:path';

const out = resolve(process.env.UI_EVIDENCE_DIR || 'evidence/ui-product'); mkdirSync(out, { recursive: true });
const offset = Number(process.env.LAB_PORT_OFFSET || 0);
const taxiUrl = (port: number) => `http://localhost:${port + offset}`;
const browser = await chromium.launch({ channel: 'msedge', headless: true });
const context = await browser.newContext({ viewport: { width: 1440, height: 1100 } });
const page = await context.newPage(), errors: string[] = [], leaks: string[] = [], responses: unknown[] = [];
page.on('pageerror', error => errors.push(error.message));
page.on('console', message => { if (message.type() === 'error' && /Content Security Policy|Refused to/.test(message.text())) errors.push(message.text()); });
page.on('request', request => { if (new URL(request.url()).pathname === '/token') leaks.push('Browser called token endpoint'); });
page.on('response', async response => {
  responses.push({ path: new URL(response.url()).pathname, status: response.status(), method: response.request().method(), origin: response.request().headers().origin });
  if (response.headers()['content-type']?.includes('json')) {
    const text = await response.text().catch(() => '');
    if (/"(?:access_token|refresh_token)"\s*:\s*"(?!\[REDACTED\])/.test(text)) leaks.push('Token value exposed to browser response');
  }
});
try {
  for (const [mode,port] of [['baseline',4103],['secure',5103]] as const) {
    await context.clearCookies();
    const start=responses.length;
    await page.goto(taxiUrl(port));
    await expect(page.locator('#mode-notice')).toContainText(mode==='secure'?'Full security':'Baseline');
    await expect(page.locator('#page-book')).toBeVisible();await expect(page.locator('#page-technical')).toBeHidden();
    await expect(page.locator('#origin option')).toHaveCount(4);
    expect(responses.slice(start).some((r:any)=>r.path==='/api/diagnostics')).toBe(false);
    await page.screenshot({path:resolve(out,`${mode}-booking.png`),fullPage:true});
    await page.getByRole('tab',{name:'Kiểm thử',exact:true}).click();
    await page.locator('#preset').selectOption('normal');
    const beforePreset=responses.filter((r:any)=>r.path==='/api/booking-intents').length;
    await page.locator('#apply-preset').click();
    await expect(page.locator('#page-book')).toBeVisible();
    expect(responses.filter((r:any)=>r.path==='/api/booking-intents').length).toBe(beforePreset);
    // Keep the real quote response in flight while the user edits the destination.
    let quoteHeld=false,releaseQuote!:()=>void,quoteFulfilled!:()=>void;
    const quoteGate=new Promise<void>(resolve=>{releaseQuote=resolve;}),quoteDone=new Promise<void>(resolve=>{quoteFulfilled=resolve;});
    await page.route('**/api/fare-quotes',async route=>{const response=await route.fetch();quoteHeld=true;await quoteGate;await route.fulfill({response});quoteFulfilled();});
    await page.locator('#quote-button').click();await expect.poll(()=>quoteHeld).toBe(true);
    await page.locator('#destination').selectOption('landmark');releaseQuote();await quoteDone;await page.unroute('**/api/fare-quotes');
    await expect(page.locator('#toast')).toContainText('Thông tin chuyến đã thay đổi');await expect(page.locator('#confirm-booking')).toHaveCount(0);
    await page.locator('#quote-button').click();await expect(page.locator('#quote-card')).toContainText('40.000 đ');
    await page.locator('#destination').selectOption('airport');
    await page.locator('#quote-button').click();await expect(page.locator('#quote-card')).toContainText('45.000 đ');
    await page.locator('#confirm-booking').click();
    await expect(page.getByRole('heading',{name:'Đăng nhập Taxi',exact:true})).toBeVisible();
    await page.getByLabel('Mật khẩu Taxi',{exact:true}).fill('Taxi-alice-2026!');
    await page.getByRole('button',{name:'Đăng nhập Taxi',exact:true}).click();
    await expect(page.locator('#toast')).toContainText('Kiểm tra báo giá');
    await expect(page.locator('#quote-card')).toContainText('45.000 đ');
    await expect(page.locator('#booking-result')).toBeHidden();
    await page.locator('#confirm-booking').click();
    await expect(page.getByRole('heading',{name:'Đăng nhập ví'})).toBeVisible();
    await page.getByLabel('Mật khẩu',{exact:true}).fill('Alice-demo-2026!');
    await page.getByRole('button',{name:'Đăng nhập Wallet'}).click();
    await expect(page.getByRole('heading',{name:'Cho Taxi dùng ví?'})).toBeVisible();
    await page.screenshot({path:resolve(out,`${mode}-consent.png`),fullPage:true});
    await page.getByRole('button',{name:'Đồng ý liên kết'}).click();
    await expect(page.locator('#booking-result')).toContainText('Đã đặt chuyến thành công');
    await expect(page.locator('#booking-result')).toContainText('45.000 đ');
    await expect(page.locator('#page-technical')).toBeHidden();
    await page.screenshot({path:resolve(out,`${mode}-confirmed.png`),fullPage:true});
    // A second trip reuses the grant, with a different server-side price.
    await page.getByRole('tab',{name:'Kiểm thử',exact:true}).click();await page.locator('#preset').selectOption('peak');await page.locator('#apply-preset').click();
    await page.locator('#quote-button').click();await expect(page.locator('#quote-card')).toContainText('60.000 đ');
    const asBefore=responses.filter((r:any)=>r.path==='/authorize').length;
    await page.locator('#confirm-booking').click();await expect(page.locator('#booking-result')).toContainText('Đã đặt chuyến thành công');await expect(page.locator('#booking-result')).toContainText('60.000 đ');
    expect(responses.filter((r:any)=>r.path==='/authorize').length).toBe(asBefore);
    const paidTicket=await page.locator('#booking-result .ticket-summary').textContent();
    await page.getByRole('tab',{name:'Kiểm thử',exact:true}).click();await page.locator('#preset').selectOption('peak');await page.locator('#apply-preset').click();await page.locator('#quote-button').click();await expect(page.locator('#quote-card')).toContainText('60.000 đ');await page.locator('#confirm-booking').click();
    await expect(page.locator('#booking-result')).toContainText('Chuyến này đã được đặt trước đó');await expect(page.locator('#booking-result')).toContainText('không trừ thêm tiền');await expect(page.locator('#booking-result .ticket-summary')).toHaveText(paidTicket!);
    const checkWallet=await (await page.request.get(taxiUrl(port)+'/api/state')).json();expect(checkWallet.wallet.wallets[0].balance).toBe(895000);
    await page.getByRole('tab',{name:'Chuyến của tôi',exact:true}).click();await expect(page.locator('.trip-card')).toHaveCount(2);
    await page.locator('.trip-card [data-open-trip]').first().click();await expect(page.locator('#trip-detail')).toContainText('60.000 đ');
    await page.getByRole('tab',{name:'Chi tiết kỹ thuật',exact:true}).click();await expect(page.locator('#job-list')).toContainText('Hoàn tất');
    const history=await page.locator('#operation-history option').evaluateAll(nodes=>nodes.map(n=>({value:(n as HTMLOptionElement).value,text:n.textContent})));
    const firstJob=history.filter(o=>o.text?.includes('VE-')).at(-1)!;await page.locator('#operation-history').selectOption(firstJob.value);
    await page.getByRole('tab',{name:'Sequence diagram',exact:true}).click();
    const labels=await page.locator('[data-message]').allTextContents();expect(labels.findIndex(x=>x.includes('POST /consent'))).toBeGreaterThanOrEqual(0);expect(labels.findIndex(x=>x.includes('Đã tạo vé và chuyến'))).toBeGreaterThan(labels.findIndex(x=>x.includes('POST /consent')));
    await page.locator('[data-message]').filter({hasText:'POST /consent'}).first().click();await expect(page.locator('#payload-detail')).toContainText('"decision": "allow"');await page.keyboard.press('Escape');await expect(page.locator('#payload-detail')).toBeHidden();
    await page.locator('#job-list [data-retry]').last().click();await expect(page.locator('#toast')).toContainText('Không trừ thêm tiền');
    await page.getByRole('tab',{name:'Ví của tôi',exact:true}).click();await expect(page.locator('#link-status')).toHaveText('Đã liên kết');
    const walletPage=await context.newPage();
    await walletPage.goto(taxiUrl(port-2)+'/account');await walletPage.getByRole('button',{name:'Gỡ toàn bộ quyền của Taxi'}).click();await walletPage.close();await page.bringToFront();
    await expect(page.locator('#link-status')).toContainText('Quyền đã bị gỡ',{timeout:10000});await expect(page.locator('#balance')).toHaveText('—');
    await page.locator('[data-action="balance"]').click();await expect(page.locator('#toast')).toContainText('Quyền ví đã bị gỡ');await expect(page.locator('#link-status')).toContainText('Quyền đã bị gỡ');
    await page.screenshot({path:resolve(out,`${mode}-revoked-wallet.png`),fullPage:true});
    await page.locator('[data-action="link"]').click();await expect(page.getByRole('heading',{name:'Cho Taxi dùng ví?'})).toBeVisible();await page.getByRole('button',{name:'Đồng ý liên kết'}).click();
    await expect(page.locator('#link-status')).toHaveText('Đã liên kết');
    await page.getByRole('tab',{name:'Kiểm thử',exact:true}).click();
    for(const id of ['pkce','redirect','code_replay','refresh_replay','wrong_secret','m2m']) {
      const countBefore=responses.filter((r:any)=>r.path===`/testing/cases/${id}/runs`).length;
      await page.locator(`[data-case="${id}"]`).click();await expect(page.locator('#case-result')).not.toBeEmpty();
      // Wait for the API operation, rather than treating an old banner as completion.
      await expect.poll(()=>responses.filter((r:any)=>r.path===`/testing/cases/${id}/runs`).length).toBeGreaterThan(countBefore);
    }
    await page.setViewportSize({width:390,height:844});
    await page.getByRole('tab',{name:'Đặt chuyến',exact:true}).click();await page.screenshot({path:resolve(out,`${mode}-mobile.png`),fullPage:true});
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
    await page.getByRole('tab',{name:'Chi tiết kỹ thuật',exact:true}).click();await page.locator('#operation-history').selectOption(firstJob.value);await page.getByRole('tab',{name:'Sequence diagram',exact:true}).click();await page.locator('[data-message]').first().click();
    const bounds=await page.locator('#payload-detail').boundingBox();expect(bounds!.x).toBeGreaterThanOrEqual(0);expect(bounds!.x+bounds!.width).toBeLessThanOrEqual(390);
    await page.screenshot({path:resolve(out,`${mode}-mobile-trace.png`)});await page.keyboard.press('Escape');
    // Hold a real polling response, log out, then release it. Old data must not render.
    await page.getByRole('tab',{name:'Chuyến của tôi',exact:true}).click();
    let held=false,release!:()=>void,fulfilled!:()=>void;const gate=new Promise<void>(resolve=>{release=resolve;}),done=new Promise<void>(resolve=>{fulfilled=resolve;});
    await page.route('**/api/bookings',async route=>{const response=await route.fetch();held=true;await gate;await route.fulfill({response});fulfilled();});
    await expect.poll(()=>held,{timeout:8000}).toBe(true);
    await page.locator('#session-button').click();await expect(page.locator('#session-label')).toContainText('Chưa đăng nhập');await expect(page.locator('#page-book')).toBeVisible();
    release();await done;await page.unroute('**/api/bookings');
    await page.getByRole('tab',{name:'Chuyến của tôi',exact:true}).click();await expect(page.locator('.trip-card')).toHaveCount(0);
    await page.setViewportSize({width:1440,height:1100});
    // Reset is a managed restart of one mode, not an in-process SQLite deletion.
    await page.locator('#session-button').click();await page.getByLabel('Mật khẩu Taxi',{exact:true}).fill('Taxi-alice-2026!');await page.getByRole('button',{name:'Đăng nhập Taxi',exact:true}).click();
    await page.getByRole('tab',{name:'Kiểm thử',exact:true}).click();
    const beforeReset=await (await page.request.get(taxiUrl(port)+'/api/bookings')).json();expect(beforeReset).toHaveLength(2);
    const csrf=(await (await page.request.get(taxiUrl(port)+'/api/state')).json()).csrf;
    expect((await page.request.post(taxiUrl(port)+'/testing/reset',{form:{csrf:'wrong',confirmation:`RESET ${mode}`}})).status()).toBe(403);
    expect((await page.request.post(taxiUrl(port)+'/testing/reset',{form:{csrf}})).status()).toBe(400);
    const anonymous=await browser.newContext();expect((await anonymous.request.post(taxiUrl(port)+'/testing/reset',{form:{confirmation:`RESET ${mode}`}})).status()).toBe(401);await anonymous.close();
    await page.locator('#reset-open').click();await expect(page.locator('#reset-dialog')).toBeVisible();await expect(page.locator('#reset-mode-name')).toHaveText(mode==='secure'?'Full security':'Baseline');
    await page.locator('#reset-cancel').click();await expect(page.locator('#reset-dialog')).toBeHidden();expect(await (await page.request.get(taxiUrl(port)+'/api/bookings')).json()).toHaveLength(2);
    const c=config(mode),other=config(mode==='secure'?'baseline':'secure');
    const fingerprint=()=>createHash('sha256').update(readFileSync(resolve(c.dir,'config.json'))).digest('hex');const keyHash=fingerprint();
    const countOther=()=>{const db=database(other,'taxi',true);try{return (db.prepare('SELECT COUNT(*) n FROM bookings').get() as any).n;}finally{db.close();}};const otherCount=countOther();
    await page.setViewportSize({width:390,height:844});await page.locator('#reset-open').click();await page.screenshot({path:resolve(out,`${mode}-reset-confirm.png`)});
    await page.locator('#reset-confirm').click();await expect(page.locator('#toast')).toContainText('Đã khôi phục dữ liệu ban đầu',{timeout:45000});await expect(page.locator('#session-label')).toContainText('Chưa đăng nhập');
    expect(fingerprint()).toBe(keyHash);expect(countOther()).toBe(otherCount);
    expect((await page.request.get(taxiUrl(port)+'/api/bookings')).status()).toBe(401);
    const taxi=database(c,'taxi',true),wallet=database(c,'wallet',true),as=database(c,'as',true);
    try{for(const table of ['bookings','jobs','links','booking_intents','fare_quotes','booking_slots'])expect((taxi.prepare(`SELECT COUNT(*) n FROM ${table}`).get() as any).n).toBe(0);expect((wallet.prepare('SELECT COUNT(*) n FROM charges').get() as any).n).toBe(0);expect(wallet.prepare('SELECT balance FROM wallets').all()).toEqual([{balance:1000000},{balance:1000000}]);expect((as.prepare('SELECT COUNT(*) n FROM consents').get() as any).n).toBe(0);}finally{taxi.close();wallet.close();as.close();}
    await page.setViewportSize({width:1440,height:1100});
  }
  expect(errors).toEqual([]);expect(leaks).toEqual([]);
  writeFileSync(resolve(out,'result.json'),JSON.stringify({status:'PASS',at:new Date().toISOString(),browser:await browser.version(),checks:['two modes','product default and lazy diagnostics','preset does not book','quote preserved across password login with explicit reconfirmation','actual consent before first trip','grant reuse without second consent','time-dependent server fare','trip list/detail from API','idempotent retry','same account endpoints date and time returns existing paid ticket without new charge','six real HTTP protocol cases','desktop/mobile and payload focus','logout clears private state','quote edit during real in-flight response','revoke in Wallet tab synchronizes without refresh','failed wallet request keeps revoked status','relink through real consent','reset cancel preserves data','reset auth and CSRF guards','managed mode-only reset restores seed and logs out','reset preserves keys and other mode','no JS/CSP errors or token leaks'],errors,leaks},null,2));
  console.log(`UI PASS: product booking, real APIs, grant reuse, six protocol cases, desktop/mobile. ${out}`);
} catch(error) {
  await page.screenshot({path:resolve(out,'failure.png'),fullPage:true});
  console.error(JSON.stringify({errors,responses:responses.slice(-12),path:new URL(page.url()).pathname,visible:(await page.locator('body').innerText()).slice(0,700)},null,2));throw error;
} finally {await context.close();await browser.close();}
