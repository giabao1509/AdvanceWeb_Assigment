 'use strict';
const $ = id => document.getElementById(id);
const h = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const money = value => new Intl.NumberFormat('vi-VN').format(value) + ' đ';
const when = value => value ? new Date(value * 1000).toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit', year: 'numeric' }) : 'Chưa ghi nhận';
let state, quote = null, routes = [], busy = false, activePage = 'book', epoch = 0, messages = [], selectedArrow = null, operations = [], diagnosticJobs = [], selectedOperation = '', currentTrips = [], formRevision = 0, stateSequence = 0, tripsSequence = 0, openTripId = '', ready = false, contextRefreshing = false;
const statusText = status => ({confirmed:'Đã xác nhận',pending_payment:'Chờ thanh toán',payment_failed:'Chưa thanh toán',payment_unknown:'Đang xác minh thanh toán',pending:'Đang chờ',running:'Đang xử lý',completed:'Hoàn tất',failed:'Chưa hoàn tất'})[status] || status;
function toast(message, error = false) { $('toast').hidden = false; $('toast').className = 'toast' + (error ? ' error' : ''); $('toast').textContent = message; }
function appError(code) { return ({quote_expired:'Báo giá đã hết hạn. Hãy xem giá mới và xác nhận lại.',quote_already_used:'Báo giá này đã được sử dụng. Hãy lấy báo giá mới cho chuyến khác.',quote_not_found:'Hãy lấy báo giá trước khi xác nhận chuyến.',invalid_pickup_time:'Chọn giờ đón theo mốc 30 phút, cách hiện tại ít nhất 30 phút và trong 7 ngày tới.',route_unavailable:'Tuyến giữa hai điểm này hiện chưa được phục vụ.',insufficient_funds:'Số dư ví không đủ. Chuyến chưa được thanh toán.',network_or_service_error:'Chưa xác định được kết quả thanh toán. Xem chuyến và thử lại cùng chuyến để tránh trừ tiền hai lần.','Failed to fetch':'Chưa nhận được phản hồi từ server. Hãy kiểm tra Chuyến của tôi trước khi đặt chuyến mới.'})[code] || errorMessage(code); }
async function api(path, body, label = '', record = true) {
  const generation = epoch;
  const init = body === undefined ? {} : {method:'POST',headers:{'content-type':'application/x-www-form-urlencoded'},body:new URLSearchParams({csrf:state?.csrf || '',...body})};
  const response = await fetch(path, {...init, cache:'no-store'});
  const data = await response.json();
  if (generation !== epoch) throw new Error('stale_context');
  if (record) {
    const id = `local-${Date.now()}-${operations.length}`;
    operations.unshift({id,label:label || path,request:{method:body === undefined?'GET':'POST',url:path,body:body === undefined?null:{...body,csrf:'[REDACTED]'}},status:response.status,data,trace:data.trace || data.steps || []});
    operations = operations.slice(0,40); selectedOperation = id;
    if (activePage === 'technical') renderHistory();
  }
  if (!response.ok) { const error = new Error(data.error || 'service_error'); error.data = data; throw error; }
  return data;
}
function setDefaultTime(hour) {
  const stamp = hour === undefined ? Math.ceil((Date.now()/1000+3600)/1800)*1800 : (()=>{const date=new Date(Date.now()+7*3600000); date.setUTCDate(date.getUTCDate()+1); date.setUTCHours(hour,0,0,0); return date.getTime()/1000-7*3600;})();
  const local = new Date((stamp+7*3600)*1000).toISOString(); $('pickup-date').value=local.slice(0,10); $('pickup-time').value=local.slice(11,16);
}
function saveDraft() { sessionStorage.setItem('taxi-draft',JSON.stringify({origin:$('origin').value,destination:$('destination').value,date:$('pickup-date').value,time:$('pickup-time').value,quote})); }
function invalidateQuote() { formRevision++; quote=null; $('quote-card').innerHTML='<div class="empty-state"><h3>Nhận giá cho chuyến đi</h3><p>Bấm Xem giá để cập nhật theo lựa chọn mới.</p></div>'; $('form-error').hidden=true; for(const el of $('booking-form').elements) {el.removeAttribute('aria-invalid');el.removeAttribute('aria-describedby');} saveDraft(); }
function walletConsentNote() {
  if(state?.link?.status==='linked') return `Thanh toán bằng ví ${state.link.wallet_sub} đã liên kết.`;
  if(state?.link?.status==='unavailable') return 'Chưa xác minh được quyền ví. Hãy kiểm tra kết nối trước khi thanh toán.';
  if(state?.link?.status==='revoked') return 'Quyền ví đã bị gỡ. Bạn cần cấp lại quyền tại Wallet trước khi thanh toán.';
  return 'Bạn sẽ cấp quyền sử dụng ví tại Wallet và tiếp tục thanh toán sau khi đồng ý.';
}
function renderQuote() {
  if(!quote) return;
  $('quote-card').innerHTML=`<h3 class="quote-route">${h(quote.origin)}<br>↓ ${h(quote.destination)}</h3><p>${when(quote.pickup_at)}</p><dl class="fare-breakdown"><div><dt>Giá cơ bản</dt><dd>${money(quote.base_fare)}</dd></div><div><dt>${h(quote.rule_label)}</dt><dd>+ ${money(quote.surcharge)}</dd></div></dl><div class="fare-total"><span>Tổng thanh toán</span><strong>${money(quote.total)}</strong></div><p id="quote-expiry" class="muted small"></p><p id="quote-wallet-note" class="muted small">${h(walletConsentNote())}</p><button class="button primary" id="confirm-booking">Xác nhận & thanh toán →</button>`;
  updateExpiry();
}
function updateExpiry() { if(!quote || !$('quote-expiry')) return; const left=Math.max(0,quote.expires_at-Math.floor(Date.now()/1000)); $('quote-expiry').textContent=left?`Giữ giá còn ${Math.floor(left/60)} phút ${left%60} giây`:'Báo giá đã hết hạn. Hãy bấm Xem giá để lấy giá mới.'; $('confirm-booking').disabled=busy || !left; }
function ticketDetails(b) { return `<dl class="ticket-summary"><div><dt>Mã vé / chuyến</dt><dd>${h(b.ticket_id)}</dd></div><div><dt>Điểm đón → điểm đến</dt><dd>${h(b.origin || b.from)} → ${h(b.destination || b.to)}</dd></div><div><dt>Giờ đón · Việt Nam</dt><dd>${when(b.pickup_at)}</dd></div><div><dt>Giá đã chốt</dt><dd>${money(b.amount)}</dd></div></dl>`; }
function showBooking(data) {
  const b=data.booking; if(!b) return;
  const confirmed=data.status==='completed';
  const existingTitle=confirmed?'Chuyến này đã được đặt trước đó':'Bạn đã có chuyến này — xem trạng thái thanh toán';
  $('booking-result').hidden=false;
  $('booking-result').innerHTML=`<span class="eyebrow">CHUYẾN ĐI CỦA BẠN</span><h2>${data.existing_booking?existingTitle:confirmed?'Đã đặt chuyến thành công':data.error==='network_or_service_error'?'Đang xác minh kết quả thanh toán':data.status==='failed'?'Chuyến chưa được thanh toán':'Đã lưu chuyến, đang chờ thanh toán'}</h2>${data.existing_booking?'<p>Không tạo vé mới và không trừ thêm tiền. Chọn Xem chuyến để theo dõi hoặc tiếp tục thanh toán chuyến cũ.</p>':''}${ticketDetails(b)}${data.error || data.result?.error?`<p class="field-error">${h(appError(data.error || data.result.error))}</p>`:''}<div class="actions"><button class="button secondary" data-open-trip="${h(data.job)}">Xem chuyến</button><button class="button secondary" data-new-trip>Đặt chuyến khác</button></div>`;
  quote=null;sessionStorage.removeItem('taxi-draft');$('quote-card').innerHTML='<h3>Hẹn gặp bạn ở điểm đón.</h3><p class="muted">Bạn có thể xem lại thông tin trong Chuyến của tôi.</p>';
}
async function complete(intentId) { const result=await api('/api/bookings',{intent_id:intentId},'Thanh toán chuyến'); showBooking(result); await loadState(); }
async function book(mode='immediate') {
  if(!quote) throw new Error('quote_not_found');
  if(quote.expires_at<=Date.now()/1000) throw new Error('quote_expired');
  if(!state.user) {saveDraft();location.assign('/login?next=booking');return;}
  const data=await api('/api/booking-intents',{quote_id:quote.id,payment_mode:mode},'Xác nhận báo giá');
  if(data.existing_booking){showBooking(data);await loadState();return;}
  if(data.redirect) {saveDraft();location.assign(data.redirect);return;}
  await complete(data.intent_id);
}
async function loadState() {
  const sequence=++stateSequence;
  const data=await api('/api/state',undefined,'',false);
  if(sequence!==stateSequence)return;
  if(state && state.user!==data.user) {epoch++;formRevision++;tripsSequence++;openTripId='';operations=[];selectedOperation='';currentTrips=[];diagnosticJobs=[];$('trip-list').innerHTML='';$('trip-detail').innerHTML='';$('trip-detail').hidden=true;$('booking-result').innerHTML='';$('booking-result').hidden=true;$('result').innerHTML='';$('job-list').innerHTML='';$('event-list').innerHTML='';quote=null;sessionStorage.removeItem('taxi-draft');}
  state=data;
  $('session-label').textContent=data.user?`Xin chào, ${data.user}`:'Chưa đăng nhập';$('session-button').textContent=data.user?'Đăng xuất':'Đăng nhập';
  $('reset-open').disabled=!data.user;
  const secure=data.mode==='secure'; $('mode-notice').textContent=secure?'Full security · Môi trường local':'Baseline · Cố ý thiếu kiểm tra OAuth';
  $('secure-tab').href=secure?'/':data.other;$('baseline-tab').href=secure?data.other:'/';$('secure-tab').classList.toggle('selected',secure);$('baseline-tab').classList.toggle('selected',!secure);
  $('account-link').href=`http://localhost:${Number(location.port)-2}/account`;
  $('link-status').textContent=({linked:'Đã liên kết',revoked:'Quyền đã bị gỡ — cần liên kết lại',expired:'Quyền đã hết hạn — cần liên kết lại',unavailable:'Chưa xác minh được quyền ví'})[data.link?.status] || 'Chưa liên kết';$('wallet-name').textContent=data.link?`Ví ${data.link.wallet_sub}`:'Ví thanh toán';
  $('balance').textContent=data.wallet?money(data.wallet.wallets[0].balance):'—';$('wallet-note').textContent=data.wallet?'Số dư hiện tại từ Wallet.':data.link?.status==='revoked'?'Wallet đã thu hồi quyền. Taxi không tiếp tục thanh toán bằng liên kết này.':data.link?.status==='unavailable'?'Không liên lạc được AS để kiểm tra quyền; chưa thể xác nhận ví còn liên kết.':'Chưa đọc được số dư. Bạn có thể cập nhật hoặc liên kết lại ví.';
  if($('quote-wallet-note'))$('quote-wallet-note').textContent=walletConsentNote();
  if(!$('case-grid').children.length)$('case-grid').innerHTML=data.cases.map(c=>`<article class="case-card"><h3>${h(c.title)}</h3><p>${h(c.description)}</p><span class="target">${h(c.target)}</span><button data-case="${h(c.id)}">Chạy HTTP thật →</button></article>`).join('');
}
async function loadTrips() {
  const sequence=++tripsSequence;
  if(!state.user) {$('trip-list').innerHTML='<div class="panel"><h2>Những chuyến đi đang chờ bạn</h2><p>Đăng nhập để xem chuyến của mình.</p></div>';return;}
  const trips=await api('/api/bookings',undefined,'',false);if(sequence!==tripsSequence)return;currentTrips=trips;
  $('trip-list').innerHTML=currentTrips.length?currentTrips.map(b=>`<article class="panel trip-card"><div><span class="trip-status ${h(b.status)}">${h(statusText(b.status))}</span><h3>${h(b.origin)} → ${h(b.destination)}</h3><p>${when(b.pickup_at)} · ${h(b.ticket_id)}</p></div><div><p class="price">${money(b.amount)}</p><button class="button secondary" data-open-trip="${h(b.id)}">Xem chi tiết</button></div></article>`).join(''):'<div class="panel"><h2>Chưa có chuyến đi</h2><p>Chọn điểm và giờ đón để bắt đầu chuyến đầu tiên.</p></div>';
  const selected=currentTrips.find(b=>b.id===openTripId);if(selected && !$('trip-detail').hidden)renderTripDetail(selected);
}
async function openTrip(id) {
  openTripId='';$('trip-detail').hidden=true;
  await navigate('trips'); const b=await api(`/api/bookings/${encodeURIComponent(id)}`,undefined,'Xem chuyến');
  openTripId=id;renderTripDetail(b);
}
function renderTripDetail(b) {
  $('trip-detail').hidden=false;$('trip-detail').innerHTML=`<span class="trip-status ${h(b.status)}">${h(statusText(b.status))}</span><h2>Chi tiết chuyến</h2>${ticketDetails(b)}${['payment_failed','payment_unknown'].includes(b.status)?`<button class="button primary" data-retry="${h(b.id)}">Thử thanh toán lại cùng chuyến</button><p class="muted">Nếu ví cần cấp lại quyền, hãy mở Ví của tôi rồi quay lại chuyến này.</p>`:''}<button class="button secondary" data-inspect-trip="${h(b.id)}">Xem chi tiết kỹ thuật</button>`;
}
async function navigate(name, focus=false) {
  closePayload();activePage=name;
  $('reset-tools').hidden=name!=='testing';
  for(const tab of document.querySelectorAll('[data-page]')) {const yes=tab.dataset.page===name;tab.setAttribute('aria-selected',String(yes));tab.tabIndex=yes?0:-1;$(tab.getAttribute('aria-controls')).hidden=!yes;if(yes && focus)tab.focus();}
  if(name==='trips') await loadTrips();
  if(name==='wallet' || name==='book') await loadState();
  if(name==='technical') await diagnostics();
}
async function diagnostics() {
  if(!state.user){$('result').textContent='Đăng nhập để xem lịch sử thao tác.';return;}
  const data=await api('/api/diagnostics',undefined,'',false);diagnosticJobs=data.jobs;
  for(const op of data.operations) {const index=operations.findIndex(x=>x.id===op.id);if(index<0)operations.push(op);else operations[index]={...operations[index],...op};}
  if(data.oauth_result && !operations.some(x=>x.id==='oauth')) operations.push({id:'oauth',label:'Liên kết ví',data:data.oauth_result,trace:data.oauth_result.trace || []});
  renderHistory();
  $('job-list').innerHTML=diagnosticJobs.length?`<div class="table-wrap"><table><thead><tr><th>Chuyến</th><th>Trạng thái job</th><th>Lượt xử lý</th><th>Idempotency</th></tr></thead><tbody>${diagnosticJobs.map(j=>`<tr><td>${h(j.detail.booking?.ticket_id)}</td><td>${h(statusText(j.status))}</td><td>${j.attempts}</td><td><button data-retry="${h(j.id)}" class="button secondary" ${['running','pending'].includes(j.status)?'disabled':''}>Gửi lại cùng chuyến</button></td></tr>`).join('')}</tbody></table></div>`:'<p>Chưa có job.</p>';
  $('event-list').innerHTML=diagnosticJobs.map(j=>`<details><summary>${h(j.detail.booking?.ticket_id)} · ${h(statusText(j.status))}</summary><pre>${h(JSON.stringify({correlation_id:j.id,trip_id:j.trip_id,attempts:j.attempts,active_taxi_sessions:j.detail.active_taxi_sessions,error:j.detail.error,steps:j.detail.steps},null,2))}</pre></details>`).join('');
}
function renderHistory() {
  $('operation-history').innerHTML=operations.map(op=>`<option value="${h(op.id)}">${h(op.label)} · ${h(op.status || '')}</option>`).join('');
  if(!operations.some(op=>op.id===selectedOperation)) selectedOperation=operations[0]?.id || '';
  $('operation-history').value=selectedOperation;renderOperation();
}
function renderOperation() {
  closePayload();const op=operations.find(x=>x.id===selectedOperation);
  if(!op){$('result').innerHTML='<p>Chưa có thao tác để hiển thị.</p>';return;}
  $('result').innerHTML=`<p class="muted small">Correlation: ${h(op.correlation_id || op.id)}</p><div class="technical-tabs" role="tablist" aria-label="Dữ liệu kỹ thuật"><button role="tab" id="raw-tab" aria-controls="raw-panel" aria-selected="true" data-tech-tab="raw">Request / Response</button><button role="tab" id="sequence-tab" aria-controls="sequence-panel" aria-selected="false" tabindex="-1" data-tech-tab="sequence">Sequence diagram</button></div><section id="raw-panel" role="tabpanel" aria-labelledby="raw-tab"><pre>${h(JSON.stringify(op.data || op,null,2))}</pre>${op.request?`<h3>Request</h3><pre>${h(JSON.stringify(op.request,null,2))}</pre>`:''}</section><section id="sequence-panel" role="tabpanel" aria-labelledby="sequence-tab" hidden>${op.trace?.length?sequenceDiagram(op.trace):'<p>Chưa có trace cho thao tác này.</p>'}</section><aside id="payload-detail" class="payload-popover" popover="manual" role="dialog" aria-labelledby="payload-title" tabindex="-1"></aside>`;
}
async function perform(work) {
  if(busy)return;
  busy=true;
  for(const button of document.querySelectorAll('button:not(:disabled)')) {button.dataset.busyDisabled='true';button.disabled=true;}
  updateExpiry();
  try {await work();}
  catch(error) {if(error.message!=='stale_context'){await loadState().catch(()=>{});toast(appError(error.message),true);}}
  finally {
    busy=false;
    for(const button of document.querySelectorAll('[data-busy-disabled]')) {button.disabled=false;delete button.dataset.busyDisabled;}
    $('reset-open').disabled=!state?.user;
    updateExpiry();
  }
}
function caseMessage(data) {
  if (typeof data.protected !== 'boolean') return '';
  const outcomes = {
    redirect: ['Đã chặn callback lạ. AS không gửi mã ủy quyền đến địa chỉ chưa đăng ký.', 'AS đã gửi mã ủy quyền đến callback chưa đăng ký. Mã có thể lọt vào tay bên khác.'],
    pkce: ['Đã từ chối yêu cầu thiếu PKCE. Client phải có challenge hợp lệ để bắt đầu liên kết.', 'AS chấp nhận yêu cầu thiếu PKCE và vẫn cấp mã ủy quyền.'],
    code_replay: ['Đã chặn việc dùng lại mã ủy quyền và thu hồi quyền của token cấp trước đó.', 'Mã ủy quyền đã được dùng lại nhưng luồng chưa chặn và thu hồi quyền đầy đủ.'],
    refresh_replay: ['Đã phát hiện token refresh cũ bị dùng lại. Cả nhóm token liên quan đã bị vô hiệu hóa.', 'AS chấp nhận token refresh cũ hoặc chưa vô hiệu hóa cả nhóm token sau khi bị dùng lại.'],
    wrong_secret: ['Đã chặn client dùng secret sai. Client này không nhận được token.', 'AS chấp nhận client dùng secret sai và vẫn cấp token.'],
    m2m: ['Ứng dụng đọc được bảng giá, nhưng bị chặn khi trừ tiền ví và xin thêm quyền thanh toán.', 'Quyền ứng dụng chưa được giới hạn đầy đủ. Xem các bước xin quyền và thử trừ tiền bên dưới.']
  };
  return outcomes[data.id]?.[data.protected ? 0 : 1] || '';
}
function sequenceDiagram(steps) {
  messages = [];
  function pair(step, from = step.from === 'Người dùng' ? 0 : 1, to = step.service === 'Wallet AS' ? 2 : step.service === 'Wallet API' ? 3 : 1) {
    if (from === to) {
      messages.push({ from, to, label: step.endpoint.startsWith('Tạo vé và chuyến') ? 'Đã tạo vé và chuyến' : step.endpoint,
        kind: 'Xử lý nội bộ', payload: { input: step.request, result: step.response }, explanation: step.explanation, status: step.status });
      return;
    }
    messages.push({ from, to, label: step.endpoint, kind: 'Request', payload: step.request, explanation: step.explanation });
    (step.children || []).forEach(child => pair(child));
    messages.push({ from: to, to: from, label: `${step.status} · ${step.endpoint}`, kind: 'Response', payload: step.response, explanation: step.explanation, status: step.status });
  }
  steps.forEach(step => pair(step));
  const height = 95 + messages.length * 64, x = [85, 285, 485, 685];
  return `<p class="muted small">Trình tự từ trên xuống. Mũi tên liền là request, nét đứt là response; mũi tên quay về cùng server là một bước xử lý nội bộ. Bấm để xem dữ liệu. Sơ đồ chỉ hiển thị các bước đã ghi nhận.</p><div class="sequence-scroll"><svg class="sequence" viewBox="0 0 770 ${height}" role="group" aria-label="Sequence diagram request và response"><defs><marker id="seq-arrow" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto-start-reverse"><path d="M0 0 L8 4 L0 8" fill="currentColor"/></marker></defs>${['Người dùng', 'Taxi server', 'Wallet AS', 'Wallet API'].map((name, i) => `<rect class="participant" x="${x[i] - 70}" y="8" width="140" height="36" rx="8"/><text x="${x[i]}" y="31" text-anchor="middle">${name}</text><line class="lifeline" x1="${x[i]}" x2="${x[i]}" y1="44" y2="${height - 10}"/>`).join('')}${messages.map((m, i) => {
    const y = 85 + i * 64, start = x[m.from], end = x[m.to], self = start === end;
    return `<g class="sequence-message ${m.kind === 'Response' ? 'response' : ''} ${m.status >= 400 ? 'rejected' : ''}" data-message="${i}" role="button" tabindex="0" aria-label="${h(`${i + 1}. ${m.kind}: ${m.label}`)}" aria-pressed="false"><rect class="message-hit" x="${self ? start - 5 : Math.min(start, end)}" y="${y - 24}" width="${self ? 170 : Math.abs(end - start)}" height="52" rx="5"/><text x="${self ? start + 80 : (start + end) / 2}" y="${y - 8}" text-anchor="middle">${i + 1}. ${h(m.label)}</text><path class="message-line" d="${self ? `M${start} ${y} h150 v14 h-150` : `M${start} ${y} H${end}`}" marker-end="url(#seq-arrow)"/></g>`;
  }).join('')}</svg></div>`;
}
function selectMessage(index) {
  const m = messages[index]; if (!m) return;
  const arrow = document.querySelector(`[data-message="${index}"]`), popup = $('payload-detail');
  if (selectedArrow === arrow && popup.matches(':popover-open')) { closePayload(true); return; }
  selectedArrow = arrow;
  document.querySelectorAll('[data-message]').forEach(node => node.setAttribute('aria-pressed', String(node.dataset.message === String(index))));
  popup.innerHTML = `<header class="payload-heading"><div><span class="section-kicker">${h(m.kind)}</span><h3 id="payload-title">${h(m.label)}</h3></div><button type="button" data-close-payload aria-label="Đóng payload">×</button></header><div class="payload-body"><p>${h(m.explanation)}</p><pre>${h(m.payload === undefined ? 'Không có payload được ghi nhận cho bước này.' : JSON.stringify(m.payload, null, 2))}</pre></div>`;
  const bounds = arrow.getBoundingClientRect();
  if (bounds.top < 12 || bounds.bottom > innerHeight - 12) arrow.scrollIntoView({ behavior: 'instant', block: 'center', inline: 'nearest' });
  popup.showPopover();
  positionPayload();
  popup.focus({ preventScroll: true });
}
function positionPayload() {
  const popup = $('payload-detail');
  if (!selectedArrow || !popup?.matches(':popover-open')) return;
  popup.style.maxHeight = 'min(500px, calc(100dvh - 24px))';
  const rect = selectedArrow.getBoundingClientRect(), width = popup.offsetWidth, gap = 12;
  if (rect.bottom < 0 || rect.top > innerHeight || rect.right < 0 || rect.left > innerWidth) { closePayload(); return; }
  // Prefer beside the selected arrow; keep the popup inside the viewport on narrow screens.
  let left = rect.right + gap;
  if (left + width > innerWidth - gap) left = rect.left - width - gap;
  let top;
  if (left < gap) {
    left = Math.min(Math.max(gap, rect.left), innerWidth - width - gap);
    const below = innerHeight - rect.bottom - gap * 2, above = rect.top - gap * 2, placeBelow = below >= above;
    popup.style.maxHeight = `${Math.max(100, Math.min(500, placeBelow ? below : above))}px`;
    top = placeBelow ? rect.bottom + gap : rect.top - popup.offsetHeight - gap;
  } else top = rect.top;
  top = Math.min(Math.max(gap, top), innerHeight - popup.offsetHeight - gap);
  popup.style.left = `${left}px`; popup.style.top = `${top}px`;
}
function closePayload(restoreFocus = false) {
  const popup = $('payload-detail'), arrow = selectedArrow;
  if (popup?.matches(':popover-open')) popup.hidePopover();
  document.querySelectorAll('[data-message][aria-pressed="true"]').forEach(node => node.setAttribute('aria-pressed', 'false'));
  selectedArrow = null;
  if (restoreFocus && arrow?.isConnected) arrow.focus({ preventScroll: true });
}
function errorMessage(code) {
  if(code==='duplicate_trip_exists')return 'Đã có chuyến trùng điểm đón/đến và ngày giờ trong tài khoản. Chuyến trùng cũ này không được trừ tiền thêm; hãy xem chuyến đã đặt trong lịch sử.';
  const resetErrors={reset_busy:'Đang có thanh toán hoặc case được xử lý. Hãy chờ hoàn tất rồi reset.',reset_supervisor_required:'Hãy chạy ứng dụng bằng npm.cmd run dev để dùng nút reset.',reset_in_progress:'Dữ liệu đang được khôi phục. Hãy chờ service khởi động lại.',reset_failed:'Chưa hoàn tất reset. Hãy kiểm tra terminal rồi tải lại trang.',reset_timeout:'Chưa nhận được xác nhận reset hoàn tất. Hãy kiểm tra terminal và tải lại trang; không gửi reset liên tục.'};
  if(resetErrors[code])return resetErrors[code];
  const walletErrors={wallet_revoked:'Quyền ví đã bị gỡ. Hãy liên kết lại trước khi thanh toán.',wallet_expired:'Quyền ví đã hết hạn. Hãy liên kết lại.',grant_status_unavailable:'Chưa kiểm tra được quyền ví tại AS. Không có thanh toán mới; hãy thử lại khi kết nối hoạt động.',invalid_token:'Wallet không chấp nhận token hiện tại. Hãy liên kết lại ví.'};
  if(walletErrors[code])return walletErrors[code];
  const bookingErrors = { authentication_required: 'Hãy đăng nhập tài khoản Taxi trước khi tiếp tục.', consent_required: 'Bạn cần đồng ý cấp quyền tại Wallet AS trước khi tạo vé.', access_denied: 'Bạn đã từ chối cấp quyền. Taxi không tạo vé và không trừ tiền.', booking_not_found: 'Không tìm thấy vé thuộc tài khoản Taxi của bạn.', booking_in_progress: 'Vé đang được xử lý. Hãy chờ hoàn tất rồi gửi lại.', trip_not_found: 'Chuyến đi không tồn tại. Hãy chọn lại chuyến.', oauth_callback_failed: 'Không hoàn tất được cấp quyền. Taxi chưa tạo vé; hãy bắt đầu lại.' };
  if (bookingErrors[code]) return bookingErrors[code];
  return ({ wallet_unlinked: 'Ví chưa liên kết hoặc quyền refresh đã bị thu hồi. Hãy liên kết lại qua AS.', login_or_csrf_required: 'Hãy đăng nhập Taxi mẫu rồi thử lại.', csrf_failed: 'Phiên đã thay đổi. Hãy tải lại trang.', invalid_grant: 'AS đã từ chối grant. Taxi chuyển về chưa liên kết; hãy liên kết lại.', no_completed_job_to_retry: 'Cần có một job đã hoàn tất hoặc thất bại để gửi lại.', case_running: 'Một case đang chạy. Chờ hoàn tất rồi thử lại.', offline_access_missing: 'Liên kết này không có quyền offline_access.', refresh_failed_relink_required: 'Kết quả refresh không xác định. Taxi yêu cầu liên kết lại để tránh replay token cũ.' })[code] || `Không thực hiện được (${code}). Kiểm tra nhật ký và trạng thái server.`;
}

$('booking-form').addEventListener('submit',event=>{event.preventDefault();void perform(async()=>{
  const revision=formRevision;
  $('form-error').hidden=true;const route=routes.find(r=>r.origin_id===$('origin').value && r.destination_id===$('destination').value);
  try {if(!route)throw new Error('route_unavailable');const result=await api('/api/fare-quotes',{route_id:route.id,pickup_at:`${$('pickup-date').value}T${$('pickup-time').value}:00+07:00`},'Báo giá chuyến đi');if(revision!==formRevision){toast('Thông tin chuyến đã thay đổi. Hãy xem giá cho lựa chọn mới.');return;}quote=result;renderQuote();saveDraft();$('booking-result').hidden=true;}
  catch(error){if(error.message==='stale_context' || revision!==formRevision)return;quote=null;invalidateQuote();if(!['route_unavailable','invalid_pickup_time'].includes(error.message))throw error;$('form-error').hidden=false;$('form-error').textContent=appError(error.message);const field=error.message==='invalid_pickup_time'?'pickup-time':'destination';$(field).setAttribute('aria-invalid','true');$(field).setAttribute('aria-describedby','form-error');}
});});
for(const id of ['origin','destination','pickup-date','pickup-time']) $(id).addEventListener('input',invalidateQuote);
$('session-button').addEventListener('click',()=>void perform(async()=>{if(!state.user){location.assign('/login');return;}await api('/session/logout',{},'Đăng xuất',false);epoch++;operations=[];selectedOperation='';quote=null;sessionStorage.removeItem('taxi-draft');$('result').innerHTML='';$('job-list').innerHTML='';$('event-list').innerHTML='';$('trip-detail').hidden=true;$('booking-result').hidden=true;invalidateQuote();await loadState();await navigate('book');toast('Đã đăng xuất. Job đã được cấp quyền vẫn tiếp tục phía server.');}));
$('apply-preset').addEventListener('click',()=>{const value=$('preset').value;if(!value)return;$('origin').value='ben-thanh';$('destination').value=value==='other'?'landmark':'airport';setDefaultTime(value==='peak'?8:value==='night'?23:12);invalidateQuote();void navigate('book');toast('Đã điền chuyến đi. Hãy xem giá rồi kiểm tra trước khi xác nhận.');});
$('reload-diagnostics').addEventListener('click',()=>void perform(diagnostics));
$('operation-history').addEventListener('change',()=>{selectedOperation=$('operation-history').value;renderOperation();});
$('reset-open').addEventListener('click',()=>{if(!state?.user || busy)return;$('reset-mode-name').textContent=state.mode==='secure'?'Full security':'Baseline';$('reset-dialog').showModal();$('reset-cancel').focus();});
$('reset-cancel').addEventListener('click',()=>$('reset-dialog').close());
$('reset-confirm').addEventListener('click',()=>{$('reset-dialog').close();void perform(async()=>{
  const result=await api('/testing/reset',{confirmation:`RESET ${state.mode}`},'Reset dữ liệu',false);
  epoch++;stateSequence++;tripsSequence++;operations=[];quote=null;sessionStorage.removeItem('taxi-draft');
  for(const id of ['trip-list','trip-detail','booking-result','result','job-list','event-list'])$(id).innerHTML='';
  $('balance').textContent='—';$('link-status').textContent='Đang reset';toast('Đang khôi phục dữ liệu và khởi động lại service…');
  const deadline=Date.now()+45000;
  while(Date.now()<deadline){
    let status;
    try {const response=await fetch(`/api/reset-status/${encodeURIComponent(result.operation_id)}`,{cache:'no-store'});if(response.ok)status=await response.json();}catch{/* Service is restarting. */}
    if(status?.status==='complete'){location.replace('/?notice=data_reset');return;}
    if(status?.status==='failed')throw new Error('reset_failed');
    await new Promise(resolve=>setTimeout(resolve,500));
  }
  throw new Error('reset_timeout');
});});
document.addEventListener('click',event=>{
 const page=event.target.closest('[data-page]');if(page){void perform(()=>navigate(page.dataset.page));return;}
 const technical=event.target.closest('[data-tech-tab]');if(technical){closePayload();for(const tab of document.querySelectorAll('[data-tech-tab]')){const yes=tab===technical;tab.setAttribute('aria-selected',String(yes));tab.tabIndex=yes?0:-1;$(tab.getAttribute('aria-controls')).hidden=!yes;}return;}
 if(event.target.closest('[data-close-payload]'))closePayload(true);else if(!event.target.closest('[data-message],#payload-detail'))closePayload();
 const arrow=event.target.closest('[data-message]');if(arrow)selectMessage(Number(arrow.dataset.message));
 if(event.target.closest('#confirm-booking'))void perform(()=>book());
 const open=event.target.closest('[data-open-trip]');if(open)void perform(()=>openTrip(open.dataset.openTrip));
 if(event.target.closest('[data-new-trip]')){$('booking-result').hidden=true;invalidateQuote();void navigate('book');}
 const inspect=event.target.closest('[data-inspect-trip]');if(inspect){selectedOperation=inspect.dataset.inspectTrip;void perform(()=>navigate('technical'));}
 const retry=event.target.closest('[data-retry]');if(retry)void perform(async()=>{const result=await api(`/api/bookings/${encodeURIComponent(retry.dataset.retry)}/retry`,{},'Thử lại cùng chuyến');await loadState();toast(result.status==='completed'?'Chuyến đã thanh toán. Không trừ thêm tiền khi gửi lại cùng key.':appError(result.error || result.result?.error || 'network_or_service_error'),result.status!=='completed');if(activePage==='technical')await diagnostics();else await openTrip(retry.dataset.retry);});
 const c=event.target.closest('[data-case]');if(c)void perform(async()=>{const result=await api(`/testing/cases/${encodeURIComponent(c.dataset.case)}/runs`,{},`Case ${c.dataset.case}`);$('case-result').textContent=caseMessage(result) || result.conclusion;});
 const action=event.target.closest('[data-action]');if(action)void perform(async()=>{const name=action.dataset.action;if(name==='schedule'){await book('offline');return;}if(!state.user){location.assign('/login');return;}if(name==='link'){const data=await api('/oauth/start',{},'Liên kết ví');location.assign(data.redirect);return;}const result=await api(`/api/wallet/${name}`,{},name==='balance'?'Đọc số dư':'Refresh quyền ví');if(result.steps?.some(s=>s.status>=400))throw new Error(result.steps.at(-1).response?.error || 'service_error');await loadState();toast('Đã cập nhật ví.');});
});
document.addEventListener('keydown',event=>{
 if(event.key==='Escape')closePayload(true);
 const arrow=event.target.closest('[data-message]');if(arrow && ['Enter',' '].includes(event.key)){event.preventDefault();selectMessage(Number(arrow.dataset.message));}
 const tab=event.target.closest('[role=tab]');if(tab && ['ArrowLeft','ArrowRight','Home','End'].includes(event.key)){event.preventDefault();const tabs=[...tab.parentElement.querySelectorAll('[role=tab]')];const index=event.key==='Home'?0:event.key==='End'?tabs.length-1:(tabs.indexOf(tab)+(event.key==='ArrowRight'?1:tabs.length-1))%tabs.length;tabs[index].click();tabs[index].focus();}
});
window.addEventListener('resize',()=>closePayload());window.addEventListener('scroll',event=>{if(!$('payload-detail')?.contains(event.target))positionPayload();},true);
async function start() {
 await loadState();
 const locations=await api('/api/locations',undefined,'',false);routes=await api('/api/routes',undefined,'',false);
 for(const id of ['origin','destination'])$(id).innerHTML=locations.map(l=>`<option value="${h(l.id)}">${h(l.name)}</option>`).join('');
 $('destination').value='airport';setDefaultTime();
 const query=new URLSearchParams(location.search), notice=query.get('notice'), intent=query.get('intent');
 if(notice==='taxi_logged_in' || notice==='booking_authorized') {
   try {
     const draft=JSON.parse(sessionStorage.getItem('taxi-draft'));
     if(draft){$('origin').value=draft.origin;$('destination').value=draft.destination;$('pickup-date').value=draft.date;$('pickup-time').value=draft.time;
       if(draft.quote){quote=await api(`/api/fare-quotes/${encodeURIComponent(draft.quote.id)}`,undefined,'',false);renderQuote();}
     }
   } catch(error) {sessionStorage.removeItem('taxi-draft');toast(appError(error.message),true);}
 }
 if(notice)history.replaceState(null,'','/');
 if(notice==='booking_authorized' && intent)await perform(()=>complete(intent));
 else if(notice==='taxi_logged_in' && quote)toast('Đã đăng nhập. Kiểm tra báo giá rồi xác nhận để thanh toán.');
 else if(notice==='linked'){await navigate('wallet');toast('Đã liên kết ví. Bạn có thể thanh toán các chuyến tiếp theo bằng quyền đã cấp.');}
 else if(notice==='data_reset')toast('Đã khôi phục dữ liệu ban đầu cho mode này. Hãy đăng nhập lại để bắt đầu.');
 else if(['link_failed','callback_rejected'].includes(notice))toast('Chưa hoàn tất cấp quyền. Không có chuyến mới hoặc khoản trừ tiền. Hãy xem giá và thử lại.',true);
}
async function refreshContext() {
  if(!ready || busy || contextRefreshing || document.visibilityState!=='visible')return;
  contextRefreshing=true;
  try {await loadState();} catch(error) {if(error.message!=='stale_context'){$('link-status').textContent='Chưa cập nhật được trạng thái ví';$('balance').textContent='—';}}
  finally {contextRefreshing=false;}
}
window.addEventListener('focus',()=>void refreshContext());
document.addEventListener('visibilitychange',()=>void refreshContext());
void start().then(()=>{ready=true;}).catch(error=>toast(appError(error.message),true));
setInterval(updateExpiry,1000);
setInterval(()=>{if(!busy && state?.user && activePage==='trips')void loadTrips().catch(()=>{});},4000);
setInterval(()=>void refreshContext(),5000);
