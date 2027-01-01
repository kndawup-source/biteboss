// Regression tests for 1.0.1: benefit redemption retry, receipt void/correct UI,
// member-only metrics, ad session keys vs SQL, /discover slugs and CSS version,
// bootstrap parallel loading, version markers and removed files.
// Versions are read from index.html; nothing is hard-coded.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';

const read = p => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const BUILD = read('index.html').match(/<meta name="biteboss-build" content="([^"]+)"/)?.[1] || '';
const escapeRe = value => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const SQL = read('sql/biteboss-1.0.1-stabilization.sql');

function blockBetween(source, start, end){
  const from = source.indexOf(start);
  const to = source.indexOf(end, from + start.length);
  assert.ok(from >= 0, `missing block start: ${start}`);
  assert.ok(to > from, `missing block end: ${end}`);
  return source.slice(from, to);
}
const tick = () => new Promise(resolve => setImmediate(resolve));

// Minimal DOM used by the extracted UI code -------------------------------
class FakeElement{
  constructor(tag){ this.tagName = String(tag).toUpperCase(); this.children = []; this.dataset = {}; this.attributes = {}; this._text = ''; this.hidden = false; this.disabled = false; this.listeners = {}; }
  append(...nodes){ for(const n of nodes) this.children.push(typeof n === 'string' ? Object.assign(new FakeElement('#text'), { _text:n }) : n); }
  appendChild(n){ this.append(n); return n; }
  replaceChildren(){ this.children = []; }
  set textContent(v){ this._text = String(v); this.children = []; }
  get textContent(){ return this._text + this.children.map(c => c.textContent).join(''); }
  set innerHTML(v){ this._html = String(v); this._text = String(v).replace(/<[^>]+>/g, ' '); this.children = []; }
  get innerHTML(){ return this._html || ''; }
  setAttribute(k, v){ this.attributes[k] = String(v); }
  addEventListener(type, fn){ (this.listeners[type] ||= []).push(fn); }
  remove(){ this.removed = true; }
  all(){ return [this, ...this.children.flatMap(c => c.all())]; }
}
const fakeDocument = { createElement: tag => new FakeElement(tag) };

// =========================================================================
// 1. Benefit redemption: lost response, same-request retry, recent vs past
// =========================================================================
function loadRedeem(rpcImpl){
  const storeAdmin = read('store-admin.js');
  const block = blockBetween(storeAdmin, '  const REDEEM_REQUEST_PREFIX', '  async function loadStoreCommentAdmin(');
  const missing = blockBetween(storeAdmin, '  function isMissingRpcError(error){', '  function rpcErrorMessage(');
  const els = { '#benefitPassToken': { value:'' }, '#benefitPassResult': new FakeElement('div') };
  const storage = new Map();
  const sessionStorage = { getItem:k => storage.has(k) ? storage.get(k) : null, setItem:(k, v) => storage.set(k, String(v)), removeItem:k => storage.delete(k) };
  const calls = [];
  let perf = 0;
  const env = { currentStore:{ id:'55555555-5555-5555-5555-555555555555' } };
  const factory = new Function('env', '$', 'storeSb', 'escapeHtml', 'loadStorePerformance', 'sessionStorage', 'crypto',
    `let currentStore = env.currentStore;\nconst isStaff = () => false;\n${missing}\n${block}\nreturn { redeem: redeemBenefitPassOnce, setStore: s => { currentStore = s; } };`);
  let n = 0;
  const crypto = { randomUUID: () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}` };
  const api = factory(env, sel => els[sel], { rpc: async (name, args) => { calls.push({ name, args }); return rpcImpl(name, args, calls.length); } },
    v => String(v), () => { perf += 1; }, sessionStorage, crypto);
  return { api, els, calls, storage, perf: () => perf };
}

test('redeem: lost response keeps the request id; retry returns the original result without recounting', async () => {
  let attempt = 0;
  const { api, els, calls, perf } = loadRedeem(async () => {
    attempt += 1;
    if(attempt === 1) throw new Error('network lost');
    return { data:{ ok:true, recorded:true, replayed:true, recorded_at:'2026-11-29T03:00:00Z', offer_title:'Free coffee', player_role:'boss' }, error:null };
  });
  els['#benefitPassToken'].value = 'aaaa0001';
  await api.redeem();
  assert.match(els['#benefitPassResult'].textContent, /처리 결과 미확인/);
  assert.match(els['#benefitPassResult'].textContent, /이전 처리 결과를 그대로/);
  assert.equal(els['#benefitPassToken'].value, 'aaaa0001', 'code stays for the retry');
  await api.redeem();
  assert.equal(calls.length, 2);
  assert.equal(calls[0].name, 'biteboss_store_redeem_offer_pass_v101');
  assert.equal(calls[0].args.p_token, 'AAAA0001');
  assert.match(calls[0].args.p_request_id, /^[0-9a-f-]{36}$/);
  assert.equal(calls[1].args.p_request_id, calls[0].args.p_request_id, 'same request id on retry');
  assert.match(els['#benefitPassResult'].textContent, /사용 완료 \(이전 요청 확인\)/);
  assert.match(els['#benefitPassResult'].textContent, /새로 집계하지 않았습니다/);
  assert.equal(els['#benefitPassToken'].value, '', 'cleared after a definite answer');
  assert.equal(perf(), 1);
});

test('redeem: an RPC error (not a throw) also keeps the request id', async () => {
  let attempt = 0;
  const { api, els, calls } = loadRedeem(async () => (++attempt === 1)
    ? { data:null, error:{ message:'Failed to fetch' } }
    : { data:{ ok:true, recorded:true, replayed:false, recorded_at:'2026-11-29T03:00:00Z', offer_title:'Free coffee', player_name:'P', player_role:'crew' }, error:null });
  els['#benefitPassToken'].value = 'AAAA0002';
  await api.redeem();
  await api.redeem();
  assert.equal(calls[1].args.p_request_id, calls[0].args.p_request_id);
  assert.match(els['#benefitPassResult'].textContent, /^ ?사용 완료 /);
});

test('redeem: after a definite answer the next redemption uses a new request id', async () => {
  const { api, els, calls, storage } = loadRedeem(async () => ({ data:{ ok:true, recorded:true, replayed:false, recorded_at:'2026-11-29T03:00:00Z' }, error:null }));
  els['#benefitPassToken'].value = 'AAAA0003';
  await api.redeem();
  assert.equal(storage.size, 0, 'request id removed after success');
  els['#benefitPassToken'].value = 'AAAA0003';
  await api.redeem();
  assert.notEqual(calls[1].args.p_request_id, calls[0].args.p_request_id);
});

test('redeem: recent use here, past use here and use elsewhere are shown differently', async () => {
  const cases = [
    [{ ok:false, error:'ALREADY_REDEEMED', redeemed_here:true, recent:true, redeemed_at:'2026-11-29T03:00:00Z' }, /방금 사용 처리된 코드/],
    [{ ok:false, error:'ALREADY_REDEEMED', redeemed_here:true, recent:false, redeemed_at:'2026-11-20T03:00:00Z' }, /이전에 사용된 코드/],
    [{ ok:false, error:'ALREADY_REDEEMED', redeemed_here:false, recent:false, redeemed_at:null }, /사용 불가.*이미 사용 처리된 코드/]
  ];
  for(const [data, expected] of cases){
    const { api, els, storage } = loadRedeem(async () => ({ data, error:null }));
    els['#benefitPassToken'].value = 'AAAA0004';
    await api.redeem();
    assert.match(els['#benefitPassResult'].textContent, expected);
    assert.equal(storage.size, 0, 'final answer clears the request id');
  }
  const recent = loadRedeem(async () => ({ data:cases[0][0], error:null }));
  recent.els['#benefitPassToken'].value = 'AAAA0004';
  await recent.api.redeem();
  assert.match(recent.els['#benefitPassResult'].textContent, /11월 29일/, 'shows the stored redemption time');
});

test('redeem: REDEEM_FAILED is final and never reported as success; RATE_LIMITED keeps the id', async () => {
  const failed = loadRedeem(async () => ({ data:{ ok:false, error:'REDEEM_FAILED' }, error:null }));
  failed.els['#benefitPassToken'].value = 'AAAA0005';
  await failed.api.redeem();
  assert.match(failed.els['#benefitPassResult'].textContent, /사용 처리되지 않았으니/);
  assert.equal(failed.storage.size, 0);
  assert.equal(failed.perf(), 0);
  const limited = loadRedeem(async () => ({ data:{ ok:false, error:'RATE_LIMITED' }, error:null }));
  limited.els['#benefitPassToken'].value = 'AAAA0005';
  await limited.api.redeem();
  assert.equal(limited.storage.size, 1);
});

test('redeem: falls back to v850 only when the v101 function is missing', async () => {
  const { api, els, calls } = loadRedeem(async name => name.endsWith('_v101')
    ? { data:null, error:{ code:'PGRST202', message:'Could not find the function' } }
    : { data:{ ok:true, recorded:true, recorded_at:'2026-11-29T03:00:00Z' }, error:null });
  els['#benefitPassToken'].value = 'AAAA0006';
  await api.redeem();
  assert.deepEqual(calls.map(c => c.name), ['biteboss_store_redeem_offer_pass_v101', 'biteboss_store_redeem_offer_pass_v850']);
  assert.deepEqual(Object.keys(calls[1].args).sort(), ['p_store_id', 'p_token']);
  const other = loadRedeem(async () => ({ data:null, error:{ code:'42501', message:'permission denied' } }));
  other.els['#benefitPassToken'].value = 'AAAA0006';
  await other.api.redeem();
  assert.equal(other.calls.length, 1, 'other errors do not switch RPC');
});

test('redeem: a store switch during the request discards the answer', async () => {
  let release;
  const { api, els } = loadRedeem(() => new Promise(resolve => { release = () => resolve({ data:{ ok:true, recorded:true }, error:null }); }));
  els['#benefitPassToken'].value = 'AAAA0007';
  const pending = api.redeem();
  await tick();
  api.setStore({ id:'66666666-6666-6666-6666-666666666666' });
  release();
  await pending;
  assert.doesNotMatch(els['#benefitPassResult'].textContent, /사용 완료/);
});

test('SQL: v850 delegates to v101 and the legacy RPC is revoked only when safe', () => {
  assert.match(SQL, /function public\.biteboss_store_redeem_offer_pass_v850\(p_store_id uuid, p_token text\)[\s\S]*?return public\.biteboss_store_redeem_offer_pass_v101\(p_store_id, p_token, null\);/);
  assert.match(SQL, /revoke execute on function public\.biteboss_store_redeem_offer_pass\(uuid,text\) from public, anon, authenticated;/);
  const v101 = blockBetween(SQL, 'create or replace function public.biteboss_store_redeem_offer_pass_v101(', '$$;');
  assert.ok(v101.indexOf('insert into public.biteboss_benefit_attempts_v850') < v101.indexOf('public.biteboss_store_redeem_offer_pass(p_store_id, v_token)'), 'attempt counted before the legacy call');
  assert.match(v101, /exception when others then\s+v_failed := true;/, 'legacy errors are contained');
});

// =========================================================================
// 2. Admin receipt void / correct
// =========================================================================
function loadAdjust(rpcImpl){
  const adminJs = read('admin.js');
  const block = blockBetween(adminJs, '  function billingButtons(){', '  function resetBilling(){');
  const forms = {};
  const makeForm = fields => {
    const form = new FakeElement('form');
    form.hidden = true;
    form.submit = new FakeElement('button');
    form.elements = Object.fromEntries(fields.map(f => [f, Object.assign(new FakeElement('input'), { value:'' })]));
    form.querySelector = () => form.submit;
    form.reset = () => { for(const f of fields) form.elements[f].value = f === 'action' ? 'correct' : ''; };
    return form;
  };
  forms.adjust = makeForm(['action', 'amount', 'reason']);
  const list = new FakeElement('ul');
  const texts = {};
  const calls = [];
  let reloads = 0, dashboards = 0;
  const state = { billingSeq:1, billingContext:{ id:'s5', month:'2026-11', revision:1, hasBill:true }, editingStoreId:'s5', monthValue:'2026-11' };
  const $ = sel => ({ '#adminReceiptAdjustForm':forms.adjust, '#adminBillingReceipts':list, '#adminBillingMonth':{ value:state.monthValue } })[sel] || null;
  const $$ = sel => sel === '#adminBillingReceipts [data-receipt-adjust]' ? list.all().filter(e => e.dataset.receiptAdjust) : [];
  const FormDataShim = class { constructor(form){ this.form = form; } get(k){ return form_value(this.form, k); } };
  const form_value = (form, k) => form.elements[k]?.disabled ? null : form.elements[k]?.value ?? null;
  const factory = new Function('state', '$', '$$', 'setText', 'adminRpc', 'loadBillingImpl', 'loadBusinessDashboard', 'document', 'FormData', 'confirm',
    `let billingSeq = state.billingSeq, billingContext = state.billingContext, billingBusy = false, receiptAdjustTarget = null, admin = { id:'a' };
     let editingStoreId = state.editingStoreId;
     const normalizedAdminRole = () => 'super_admin';
     const billingWon = n => Number(n).toLocaleString('ko-KR') + '원';
     async function loadBilling(){ billingSeq += 1; closeReceiptAdjust(); return loadBillingImpl(); }
     ${block}
     return { receiptItem, openReceiptAdjust, adjustReceipt, closeReceiptAdjust, target: () => receiptAdjustTarget, busy: () => billingBusy };`);
  const api = factory(state, $, $$, (sel, v) => { texts[sel] = v; }, async (name, args) => { calls.push({ name, args }); return rpcImpl(args, calls.length); },
    async () => { reloads += 1; return true; }, () => { dashboards += 1; }, fakeDocument, FormDataShim, () => true);
  const render = rows => { list.replaceChildren(); for(const row of rows) list.append(api.receiptItem(row)); };
  const submit = () => api.adjustReceipt({ preventDefault(){}, currentTarget:forms.adjust });
  return { api, forms, list, texts, calls, render, submit, reloads: () => reloads, dashboards: () => dashboards };
}
const receiptRows = [
  { reference:'TX-1', amount_krw:60000, effective_amount_krw:60000, status:'active', adjustment_count:0, received_on:'2026-11-03' },
  { reference:'TX-2', amount_krw:10000, effective_amount_krw:7000, status:'corrected', adjustment_count:1, last_reason:'오입력', last_processed_at:'2026-11-10T01:00:00Z', received_on:'2026-11-04' },
  { reference:'TX-3', amount_krw:5000, effective_amount_krw:0, status:'voided', adjustment_count:1, last_reason:'중복 등록', received_on:'2026-11-05' }
];

test('receipts: list shows status, original and effective amounts; voided rows have no actions', () => {
  const t = loadAdjust(async () => ({ data:{ ok:true } }));
  t.render(receiptRows);
  const [active, corrected, voided] = t.list.children;
  assert.match(active.textContent, /60,000원 · TX-1/);
  assert.match(corrected.textContent, /7,000원 \(원 기록 10,000원\) · TX-2 · 정정됨/);
  assert.match(corrected.textContent, /사유: 오입력/);
  assert.match(voided.textContent, /취소 \(원 기록 5,000원\) · TX-3 · 취소됨/);
  assert.equal(active.children.filter(c => c.dataset.receiptAdjust).length, 2);
  assert.equal(voided.children.filter(c => c.dataset.receiptAdjust).length, 0);
  assert.equal(corrected.children.find(c => c.dataset.receiptAdjust === 'void').dataset.expected, '1');
});

test('receipts: void sends expected state; lost response keeps it so the retry is the same request', async () => {
  let n = 0;
  const t = loadAdjust(async () => (++n === 1) ? { data:null, error:{ message:'Failed to fetch' } } : { data:{ ok:true, duplicate:true, status:'voided' }, error:null });
  t.render(receiptRows);
  t.api.openReceiptAdjust('void', 'TX-2');
  assert.equal(t.forms.adjust.hidden, false);
  assert.equal(t.forms.adjust.elements.amount.disabled, true, 'void needs no amount');
  t.forms.adjust.elements.reason.value = '입금 취소';
  await t.submit();
  assert.match(t.texts['#adminBillingStatus'], /처리 결과 미확인/);
  assert.equal(t.api.target()?.reference, 'TX-2', 'target kept after a lost response');
  await t.submit();
  assert.deepEqual(t.calls.map(c => c.args), [0, 1].map(() => ({ p_store_id:'s5', p_month:'2026-11-01', p_reference:'TX-2', p_action:'void', p_amount:null, p_reason:'입금 취소', p_expected_count:1 })));
  assert.equal(t.calls[0].name, 'biteboss_admin_billing_receipt_adjust_v101');
  assert.match(t.texts['#adminBillingStatus'], /이미 반영된 처리입니다/);
  assert.equal(t.api.target(), null);
  assert.equal(t.reloads(), 1);
  assert.equal(t.dashboards(), 1, 'dashboard totals are reloaded');
});

test('receipts: correction validates amount and reason before calling the server', async () => {
  const t = loadAdjust(async () => ({ data:{ ok:true, duplicate:false, status:'corrected' }, error:null }));
  t.render(receiptRows);
  t.api.openReceiptAdjust('correct', 'TX-1');
  t.forms.adjust.elements.reason.value = 'x';
  t.forms.adjust.elements.amount.value = '50000';
  await t.submit();
  assert.equal(t.calls.length, 0);
  t.forms.adjust.elements.reason.value = '금액 오입력';
  t.forms.adjust.elements.amount.value = '0';
  await t.submit();
  assert.equal(t.calls.length, 0);
  t.forms.adjust.elements.amount.value = '50000';
  await t.submit();
  assert.equal(t.calls.length, 1);
  assert.equal(t.calls[0].args.p_amount, 50000);
  assert.equal(t.calls[0].args.p_expected_count, 0);
  assert.match(t.texts['#adminBillingStatus'], /수납 정정 완료 · 집계 재계산됨/);
});

test('receipts: a concurrent change is reported and the list reloaded', async () => {
  const t = loadAdjust(async () => ({ data:{ ok:false, error:'ADJUSTMENT_CONFLICT', adjustment_count:2 }, error:null }));
  t.render(receiptRows);
  t.api.openReceiptAdjust('correct', 'TX-1');
  t.forms.adjust.elements.reason.value = '금액 오입력';
  t.forms.adjust.elements.amount.value = '1000';
  await t.submit();
  assert.equal(t.reloads(), 1);
  assert.match(t.texts['#adminBillingStatus'], /다른 관리자가 먼저 처리했습니다/);
  assert.equal(t.api.target(), null);
  assert.equal(t.api.busy(), false);
});

test('admin: adjust RPC is called directly and the old "not supported" note is gone', () => {
  const adminJs = read('admin.js'), adminHtml = read('admin.html');
  assert.match(blockBetween(adminJs, 'const DIRECT_ADMIN_RPCS = new Set([', ']);'), /"biteboss_admin_billing_receipt_adjust_v101"/);
  assert.doesNotMatch(adminHtml, /환불·정정 기능은 아직 제공하지 않습니다/);
  assert.match(adminHtml, /id="adminReceiptAdjustForm"[^>]*hidden/);
  assert.match(adminHtml, /id="businessRetention"/);
  assert.match(adminJs, /마지막 정상 실행/);
});

// =========================================================================
// 3. Member-only metrics; guests never shown as visitors or people
// =========================================================================
test('store admin: detail metrics are labelled member-only with guests separate', () => {
  const html = read('store-admin.html'), js = read('store-admin.js');
  assert.doesNotMatch(html, /게스트 포함/);
  assert.match(html, /본 회원/);
  assert.match(js, /d\?\.metric_scope==="members"/);
  assert.match(js, /방문객·고유 인원이 아닙니다/);
  assert.match(read('store-report.js'), /방문객·고유 인원으로 집계하지 않습니다/);
  for(const fn of ['biteboss_store_performance_v840', 'biteboss_store_performance_v841', 'biteboss_store_month_report_v900']){
    const body = blockBetween(SQL, `create or replace function public.${fn}(`, '$$;');
    assert.match(body, /'metric_scope','members'/, fn);
    assert.doesNotMatch(body, /'unique_accounts',[^\n]*is_anonymous is not true/, `${fn} counts guests as people`);
  }
});

test('privacy policy matches the SQL retention rules', () => {
  const policy = read('privacy-policy.html');
  const days = Number(SQL.match(/biteboss_store_detail_retention_days_v101\(\)\s*returns integer language sql immutable as \$\$ select (\d+) \$\$/)?.[1]);
  assert.ok(days > 0);
  assert.match(policy, new RegExp(`조회일로부터 ${days}일 동안 보관한 뒤 매일 자동으로 삭제`));
  assert.match(SQL, /used_at <= v_now - interval '7 days'/);
  assert.match(policy, /이 기록은 7일 후 자동 삭제됩니다/);
  assert.match(policy, /게스트\(익명\) 계정 조회는 회원과 구분해 별도 건수로만 집계하며 방문객 수나 고유 인원으로 표시하지 않습니다/);
  assert.match(policy, /계정 식별자가 없는 매장별 집계 수치는 통계 목적으로 유지됩니다/);
  assert.match(read('store-report.js'), new RegExp(`원본 조회 기록은 ${days}일 보관 후 집계만 남습니다`));
});

// =========================================================================
// 4. Ad session keys: every key the client builds is accepted by the SQL rule
// =========================================================================
function sqlKeyRegex(event){
  const fn = blockBetween(SQL, 'create or replace function public.biteboss_ad_session_key_valid_v101(', '$$;');
  const max = Number(fn.match(/length\(p_key\) <= (\d+)/)[1]);
  const branch = event === 'impression' || event === 'click'
    ? fn.match(/when p_event in \('impression','click'\) then\s+p_key ~ '([^']+)'/)[1]
    : fn.match(/when p_event in \('visit','capture'\) then\s+p_key ~ '([^']+)'/)[1];
  return { re:new RegExp(branch), max };
}
function clientBases(){
  const app = read('app.js');
  const fn = blockBetween(app, '  function getAdSessionKey(){', '\n  }\n') + '\n  }';
  const make = (storage, crypto) => new Function('sessionStorage', 'window', `${fn}\nreturn getAdSessionKey();`)(storage, { crypto });
  const empty = () => { const m = new Map(); return { getItem:k => m.get(k) ?? null, setItem:(k, v) => m.set(k, v) }; };
  const out = [make(empty(), { randomUUID:() => '3f1c2b9a-8d7e-4c6b-9a5f-1e2d3c4b5a69' })];
  for(let i = 0; i < 200; i += 1) out.push(make(empty(), undefined));
  out.push(make({ getItem(){ throw new Error('blocked'); } }, undefined));
  return out;
}
test('ad session keys: client formats match the server rule (takeover, store-list, conversion)', () => {
  const ads = read('ads.js');
  assert.match(ads, /`\$\{bridge\.adSessionKey\}:store-list:\$\{bridge\.storePage\}`/);
  assert.match(ads, /`\$\{bridge\.adSessionKey\}:takeover:\$\{storeId\}`/);
  assert.match(ads, /`\$\{bridge\.adSessionKey\}:conversion:\$\{id\}`/);
  const contact = sqlKeyRegex('impression'), conversion = sqlKeyRegex('visit');
  const store = '55555555-5555-5555-5555-555555555555';
  for(const base of clientBases()){
    for(const key of [base, `${base}:store-list:1`, `${base}:store-list:999`, `${base}:takeover:${store}`]){
      assert.ok(key.length <= contact.max && contact.re.test(key), `contact key rejected: ${key}`);
    }
    const conv = `${base}:conversion:${store}`;
    assert.ok(conv.length <= conversion.max && conversion.re.test(conv), `conversion key rejected: ${conv}`);
    assert.ok(!conversion.re.test(base), 'conversion needs a store');
    assert.ok(!contact.re.test(conv), 'contact events cannot carry a conversion key');
  }
  assert.ok(!contact.re.test('x'.repeat(8) + ':takeover:not-a-store'));
  assert.ok(!contact.re.test("abc' or 1=1"));
});

test('SQL: conversions require prior contact for the same campaign and store', () => {
  const fn = blockBetween(SQL, 'create or replace function public.biteboss_ad_prior_contact_v101(', '$$;');
  assert.match(fn, /event_type in \('impression','click'\)/);
  assert.match(fn, /interval '7 days'/);
  assert.match(SQL, /if not public\.biteboss_ad_prior_contact_v101\(v_uid, v_actor, new\.campaign_id::text, new\.store_id::text\) then\s+return null;/);
  assert.match(SQL, /if not public\.biteboss_ad_prior_contact_v101\(v_uid, null, new\.campaign_id, new\.store_id\) then\s+return null;/);
});

test('SQL: conversion source events are event types the game actually logs', () => {
  const block = blockBetween(SQL, 'insert into public.biteboss_ad_conversion_rules_v101 (conversion_type, source_event_type)', 'on conflict do nothing;');
  const rules = [...block.matchAll(/\('(visit|capture)','([a-z_]+)'\)/g)].map(m => [m[1], m[2]]);
  assert.ok(rules.some(([t]) => t === 'visit') && rules.some(([t]) => t === 'capture'));
  const labels = blockBetween(read('admin.js'), '  function logLabel(type){', ')[type]').replace(/^[\s\S]*?return \(/, '');
  const logged = Object.keys(new Function(`return ${labels};`)());
  assert.ok(logged.length > 5);
  for(const [, event] of rules) assert.ok(logged.includes(event), `${event} is not a biteboss_event_logs type`);
  assert.ok(!rules.some(([t, e]) => t === 'capture' && e === 'store_visit'), 'a plain visit never proves a capture');
});

// =========================================================================
// 5. /discover: canonical slug links and CSS version from index.html
// =========================================================================
process.env.SUPABASE_ANON_KEY ||= 'test-anon-key';
const discover = await import(new URL('../api/discover.js?t=101', import.meta.url).href);
function mockRes(){
  return { statusCode:200, headers:{}, body:undefined,
    setHeader(k, v){ this.headers[k.toLowerCase()] = v; }, status(c){ this.statusCode = c; return this; }, send(v){ this.body = v; return this; } };
}
const S5 = '55555555-5555-5555-5555-555555555555', S6 = '66666666-6666-6666-6666-666666666666';
const rows = [
  { id:S5, name:'카페 다섯', city:'서울', district:'마포구', category:'cafe', address:'서울 마포구 1', status:'active', partnership_status:'partnered' },
  { id:S6, name:'식당 여섯', city:'서울', district:'마포구', category:'restaurant', address:'', status:'active', partnership_status:'partnered' }
];
async function runDiscover(query, slugImpl){
  const original = globalThis.fetch;
  const requests = [];
  globalThis.fetch = async (url, init = {}) => {
    requests.push({ url:String(url), init });
    if(String(url).includes('/rest/v1/rpc/biteboss_store_slugs_v101')) return slugImpl(JSON.parse(init.body));
    return new Response(JSON.stringify(rows), { status:200, headers:{ 'content-type':'application/json' } });
  };
  try{ const res = mockRes(); await discover.default({ method:'GET', query }, res); return { res, requests }; }
  finally{ globalThis.fetch = original; }
}

test('discover: store links use canonical slugs from one RPC; CSS carries the build version', async () => {
  discover.resetBuildVersionCache();
  const { res, requests } = await runDiscover({}, async body => {
    assert.deepEqual(body, { p_ids:[S5, S6] });
    return new Response(JSON.stringify([{ id:S5, slug:'cafe-five' }, { id:S6, slug:'BAD SLUG<script>' }]), { status:200 });
  });
  assert.equal(res.statusCode, 200);
  assert.equal(requests.filter(r => r.url.includes('biteboss_store_slugs_v101')).length, 1, 'one slug lookup per page');
  assert.match(res.body, /<a href="\/store\/cafe-five">카페 다섯<\/a>/);
  assert.match(res.body, /<a href="\/store\/cafe-five">매장 상세 보기<\/a>/);
  assert.match(res.body, new RegExp(`<a href="/store/${S6}">식당 여섯</a>`), 'invalid slug falls back to the uuid address');
  assert.doesNotMatch(res.body, /<script>/);
  assert.match(res.body, new RegExp(`href="/discover\\.css\\?v=${escapeRe(BUILD)}"`));
});

test('discover: slug RPC missing or failing still renders usable links', async () => {
  for(const impl of [async () => new Response('{}', { status:404 }), async () => { throw new Error('down'); }, async () => new Response('"nope"', { status:200 })]){
    const { res } = await runDiscover({ city:'서울' }, impl);
    assert.equal(res.statusCode, 200);
    assert.match(res.body, new RegExp(`<a href="/store/${S5}">카페 다섯</a>`));
  }
});

test('discover: filters, version parsing and hard failures', async () => {
  assert.equal(discover.parseFilters({ district:'마포구' }), null, 'district needs a city');
  assert.equal(discover.parseFilters({ category:'casino' }), null);
  assert.equal(discover.parseFilters({ page:'1001' }), null);
  assert.deepEqual(discover.parseFilters({ city:'서울', page:'2' }), { city:'서울', district:'', category:'', page:2 });
  assert.equal(discover.buildVersionFrom(read('index.html')), BUILD);
  assert.equal(discover.buildVersionFrom('<meta name="biteboss-build" content="x"/>'), '');
  assert.equal(discover.cssHref(''), '/discover.css');
  discover.resetBuildVersionCache();
  assert.equal(await discover.loadBuildVersion(async () => { throw new Error('missing'); }), '');
  discover.resetBuildVersionCache();
  assert.equal(discover.storePath(S5.toUpperCase(), new Map([[S5, 'cafe-five']])), '/store/cafe-five');
  const res = mockRes();
  await discover.default({ method:'POST', query:{} }, res);
  assert.equal(res.statusCode, 405);
  const bad = mockRes();
  await discover.default({ method:'GET', query:{ category:'nope' } }, bad);
  assert.equal(bad.statusCode, 404);
  const original = globalThis.fetch;
  globalThis.fetch = async () => new Response('x', { status:500 });
  try{ const down = mockRes(); await discover.default({ method:'GET', query:{} }, down); assert.equal(down.statusCode, 503); assert.equal(down.headers['cache-control'], 'no-store'); }
  finally{ globalThis.fetch = original; }
});

test('discover: vercel bundles index.html for the version and no CSS version is hard-coded', () => {
  const vercel = JSON.parse(read('vercel.json'));
  assert.equal(vercel.functions['api/discover.js']?.includeFiles, 'index.html');
  assert.doesNotMatch(read('api/discover.js'), /discover\.css\?v=\d/);
  assert.match(SQL, /create or replace function public\.biteboss_store_slugs_v101\(p_ids uuid\[\]\)/);
  assert.match(SQL, /grant execute on function public\.biteboss_store_slugs_v101\(uuid\[\]\) to anon/);
});

// =========================================================================
// 6. bootstrap.js: parallel download, ordered execution, stop on failure
// =========================================================================
function runBootstrap({ native = false, failOn = null } = {}){
  const head = { appended:[], appendChild(el){ this.appended.push(el); if(el.tagName === 'SCRIPT') pendingScripts.push(el); if(el.tagName === 'LINK' && el.rel === 'stylesheet') pendingCss.push(el); return el; } };
  const pendingScripts = [], pendingCss = [];
  const banner = { textContent:'', classList:{ removed:[], remove(c){ this.removed.push(c); } } };
  const document = {
    head,
    createElement: tag => ({ tagName:tag.toUpperCase(), remove(){ this.removed = true; } }),
    querySelector: sel => sel === 'meta[name="biteboss-build"]' ? { content:BUILD } : null,
    getElementById: id => id === 'offlineBanner' ? banner : null
  };
  const window = native ? { Capacitor:{ isNativePlatform:() => true } } : {};
  const errors = [];
  const consoleShim = { error:(...a) => errors.push(a) };
  new Function('window', 'document', 'console', read('bootstrap.js'))(window, document, consoleShim);
  const settle = async () => {
    for(let guard = 0; guard < 200; guard += 1){
      await tick();
      const css = pendingCss.shift();
      if(css){ css.onload(); continue; }
      const next = pendingScripts.shift();
      if(!next) { await tick(); if(!pendingScripts.length && !pendingCss.length) return; continue; }
      if(failOn && next.src.includes(failOn)) next.onerror(); else next.onload();
    }
  };
  return { head, banner, errors, settle };
}
const EXPECTED_ORDER = ['app-config.js', '/vendor/supabase.js', '/vendor/html5-qrcode.min.js', '/vendor/qrcode.min.js', '/vendor/leaflet.js', '/supabase.js', 'core-utils.js', 'runtime-api.js', 'auth-session.js', 'store-discovery.js', 'store-maps.js', 'game-capture.js', 'ranking.js', 'ads.js', 'app.js'];

test('bootstrap: every script is preloaded at once, then executed one by one in dependency order', async () => {
  const boot = runBootstrap();
  await tick();
  const preloads = boot.head.appended.filter(e => e.tagName === 'LINK' && e.rel === 'preload');
  assert.equal(preloads.length, EXPECTED_ORDER.length, 'all downloads start immediately');
  assert.ok(preloads.every(p => p.as === 'script'));
  const scriptsBeforeLoad = boot.head.appended.filter(e => e.tagName === 'SCRIPT');
  assert.equal(scriptsBeforeLoad.length, 1, 'only the first script is executed before it loads');
  await boot.settle();
  const scripts = boot.head.appended.filter(e => e.tagName === 'SCRIPT');
  assert.equal(scripts.length, EXPECTED_ORDER.length);
  EXPECTED_ORDER.forEach((name, i) => assert.ok(scripts[i].src.includes(name), `#${i} ${scripts[i].src} should be ${name}`));
  assert.ok(scripts.every(s => s.async === false));
  for(const s of scripts){
    const p = preloads.find(x => x.href === s.src);
    assert.ok(p, `preload for ${s.src}`);
    assert.equal(p.integrity, s.integrity, 'same SRI on preload and script');
    assert.equal(p.crossOrigin, s.crossOrigin, 'same CORS mode on preload and script');
  }
  const vendorScripts = scripts.filter(s => s.src.startsWith('/vendor/'));
  assert.equal(vendorScripts.length, 4);
  assert.ok(vendorScripts.every(s => /^sha384-/.test(s.integrity)), 'library copies keep SRI');
  assert.ok(!scripts.some(s => s.src.startsWith('https://')), 'no CDN request while the copies load');
  assert.ok(scripts.every(s => s.src.endsWith(`?v=${encodeURIComponent(BUILD)}`)), 'local scripts carry the build');
  assert.equal(boot.errors.length, 0);
});

test('bootstrap: a failed dependency stops the chain before app.js and shows the banner', async () => {
  const boot = runBootstrap({ failOn:'runtime-api.js' });
  await boot.settle();
  const scripts = boot.head.appended.filter(e => e.tagName === 'SCRIPT');
  assert.ok(scripts.at(-1).src.includes('runtime-api.js'));
  assert.ok(!scripts.some(s => s.src.includes('/app.js')), 'app.js never runs without its dependencies');
  assert.match(boot.banner.textContent, /앱 구성 요소를 불러오지 못했습니다/);
  assert.deepEqual(boot.banner.classList.removed, ['hidden']);
  assert.equal(boot.errors.length, 1);
});

test('bootstrap: native builds use bundled vendor copies', async () => {
  const boot = runBootstrap({ native:true });
  await boot.settle();
  const scripts = boot.head.appended.filter(e => e.tagName === 'SCRIPT');
  assert.ok(scripts.every(s => s.src.startsWith('./')));
  assert.ok(scripts.some(s => s.src === './vendor/supabase.js'));
  assert.equal(scripts.length, EXPECTED_ORDER.length);
});

// =========================================================================
// 7. Version markers and removed files
// =========================================================================
test('1.0.1: one build number everywhere', () => {
  assert.equal(BUILD, JSON.parse(read('package.json')).version);
  const lock = JSON.parse(read('package-lock.json'));
  assert.equal(lock.version, BUILD); assert.equal(lock.packages[''].version, BUILD);
  assert.equal(read('app.js').match(/const BITEBOSS_BUILD = "([^"]+)"/)?.[1], BUILD);
  assert.equal(read('service-worker.js').match(/^const BUILD = "([^"]+)"/)?.[1], BUILD);
  assert.equal(read('bootstrap.js').match(/\|\| "([^"]+)";/)?.[1], BUILD);
  assert.equal(read('admin.js').match(/biteboss-admin-web\/([0-9.]+)/)?.[1], BUILD);
  assert.equal(read('store-admin.js').match(/biteboss-store-admin-web\/([0-9.]+)/)?.[1], BUILD);
  for(const file of ['index.html', 'admin.html', 'store-admin.html', 'privacy-policy.html', 'support.html']){
    const versions = [...read(file).matchAll(/\.(?:js|css|webmanifest)\?v=([0-9.]+)/g)].map(m => m[1]);
    assert.ok(versions.length > 0, file);
    assert.deepEqual([...new Set(versions)], [BUILD], file);
  }
});

test('1.0.1: removed files are gone and nothing references them', () => {
  for(const file of ['api/store-page.js', 'ui-helpers.js', 'capacitor.config.ts']){
    assert.ok(!existsSync(new URL(`../${file}`, import.meta.url)), `${file} removed`);
  }
  assert.ok(existsSync(new URL('../capacitor.config.json', import.meta.url)), 'capacitor.config.json is the remaining config');
  const sources = ['index.html', 'admin.html', 'store-admin.html', 'bootstrap.js', 'service-worker.js', 'app.js', 'admin.js', 'store-admin.js',
    'scripts/sync-web.mjs', 'scripts/preflight.mjs', 'scripts/release-audit.mjs', 'scripts/vendor.mjs', 'vercel.json', 'package.json'];
  for(const file of sources) assert.doesNotMatch(read(file), /ui-helpers\.js|BITEBOSS_UI_HELPERS|api\/store-page|store-page\.js|capacitor\.config\.ts/, file);
});
