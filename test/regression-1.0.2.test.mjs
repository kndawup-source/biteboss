// Regression tests for 1.0.2: server-side plans and PRO metrics, benefit
// re-check guidance and storage keys, admin plan/contract/billing flows,
// config compare-and-set, store deletion order, ad conversion wording,
// same-origin vendor files with CDN fallback, server-rendered store text,
// service worker scope and the retention schedule.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';

const read = p => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const BUILD = read('index.html').match(/<meta name="biteboss-build" content="([^"]+)"/)?.[1] || '';
const SQL = read('sql/biteboss-1.0.2-stabilization.sql');
const tick = () => new Promise(resolve => setImmediate(resolve));
function blockBetween(source, start, end){
  const from = source.indexOf(start);
  const to = source.indexOf(end, from + start.length);
  assert.ok(from >= 0, `missing block start: ${start}`);
  assert.ok(to > from, `missing block end: ${end}`);
  return source.slice(from, to);
}
class Store{ constructor(){ this.m = new Map(); } get length(){ return this.m.size; } key(i){ return [...this.m.keys()][i] ?? null; }
  getItem(k){ return this.m.has(k) ? this.m.get(k) : null; } setItem(k, v){ this.m.set(k, String(v)); } removeItem(k){ this.m.delete(k); } }

// =========================================================================
// 1. Store admin: plan and PRO numbers come from the server
// =========================================================================
function loadPlanLoader(rpcImpl, configValue){
  const js = read('store-admin.js');
  const block = blockBetween(js, '  async function loadCurrentStorePlan(){', '  async function refreshStore(){');
  const missing = blockBetween(js, '  function isMissingRpcError(error){', '  function rpcErrorMessage(');
  const calls = [];
  const storeSb = {
    rpc: async (name, args) => { calls.push(name); return rpcImpl(name, args); },
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => { calls.push('config'); return { data:{ value:configValue }, error:null }; } }) }) })
  };
  const fn = new Function('storeSb', 'currentStore', `${missing}\n${block}\nreturn loadCurrentStorePlan;`)(storeSb, { id:'s5' });
  return { fn, calls };
}

test('store admin: plan is read from biteboss_store_plan_v102 (server time), not from public config', async () => {
  const pro = loadPlanLoader(async () => ({ data:{ ok:true, plan:'pro', expires_at:'2027-01-01T00:00:00Z' }, error:null }), [{ store_id:'s5', plan:'partner' }]);
  assert.equal((await pro.fn()).plan, 'pro');
  assert.deepEqual(pro.calls, ['biteboss_store_plan_v102']);
  const denied = loadPlanLoader(async () => ({ data:null, error:{ code:'42501', message:'permission denied' } }), [{ store_id:'s5', plan:'pro' }]);
  assert.equal((await denied.fn()).plan, 'partner', 'an error never upgrades to PRO');
  assert.deepEqual(denied.calls, ['biteboss_store_plan_v102'], 'no config fallback on a real error');
  const legacy = loadPlanLoader(async () => ({ data:null, error:{ code:'PGRST202', message:'Could not find the function' } }), [{ store_id:'s5', plan:'pro', expires_at:'2000-01-01T00:00:00Z' }]);
  assert.equal((await legacy.fn()).plan, 'partner', 'pre-1.0.2 database: expired PRO stays partner');
});

test('store admin: PRO metrics only from the PRO RPC; the unimplemented "new visitor" card is gone', () => {
  const js = read('store-admin.js'), html = read('store-admin.html');
  const perf = blockBetween(js, '  async function loadStorePerformance(){', '  function clearStoreReport(){');
  assert.match(perf, /isPro\?safeRpc\("biteboss_store_pro_metrics_v102"\)/);
  assert.doesNotMatch(perf, /g\?\.unique_visitors|g\?\.repeat_visitors/, 'PRO numbers never come from the public RPC');
  assert.match(perf, /p\?\.game_visit_accounts/);
  assert.doesNotMatch(html + js, /impactNew|신규 방문자|고유 게임 방문자|게임 재방문자</);
  for(const label of ['방문한 회원', '다시 온 회원', '혜택 사용', '본 회원', '게스트']) assert.ok(html.includes(label), label);
});

// =========================================================================
// 2. Benefit re-check from another tab/device; storage keys; logout
// =========================================================================
function loadRedeem(rpcImpl, staff = false){
  const js = read('store-admin.js');
  const block = blockBetween(js, '  const REDEEM_REQUEST_PREFIX', '  async function loadStoreCommentAdmin(');
  const missing = blockBetween(js, '  function isMissingRpcError(error){', '  function rpcErrorMessage(');
  const box = { innerHTML:'' }, result = { innerHTML:'', get textContent(){ return this.innerHTML.replace(/<[^>]+>/g, ' '); } };
  const els = { '#benefitPassToken':{ value:'' }, '#benefitPassResult':result, '#benefitRecentList':box };
  const sessionStorage = new Store();
  const calls = [];
  let n = 0;
  const api = new Function('$', 'storeSb', 'escapeHtml', 'loadStorePerformance', 'sessionStorage', 'crypto',
    `let currentStore = { id:'55555555-5555-5555-5555-555555555555' }; let storeAccount = { ok:true };\nconst isStaff = () => ${staff};\nlet ended = 0; const endStaffSession = () => { ended += 1; };\n${missing}\n${block}\nreturn { redeem: redeemBenefitPassOnce, clearAll: clearAllRedeemRequestIds, recent: loadRecentRedemptions, keyOf: redeemStorageKey, ended: () => ended };`)(
    sel => els[sel], { rpc: async (name, args) => { calls.push({ name, args }); return rpcImpl(name, args); } },
    v => String(v).replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c])), () => {}, sessionStorage,
    { randomUUID: () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}` });
  return { api, els, calls, sessionStorage, box };
}

test('redeem: storage keys never contain the code; logout clears every pending request id', async () => {
  const t = loadRedeem(async name => name === 'biteboss_store_redeem_offer_pass_v101' ? Promise.reject(new Error('lost')) : { data:{ ok:true, items:[] }, error:null });
  t.els['#benefitPassToken'].value = 'abcd1234';
  await t.api.redeem();
  t.els['#benefitPassToken'].value = 'ABCD5678';
  await t.api.redeem();
  assert.equal(t.sessionStorage.length, 2);
  for(const key of t.sessionStorage.m.keys()){
    assert.doesNotMatch(key, /ABCD1234|abcd1234|ABCD5678/i, 'raw code in storage key');
    assert.match(key, /^biteboss:redeem-request:v101:[0-9a-z]+$/);
  }
  assert.notEqual(t.api.keyOf('s', 'ABCD1234'), t.api.keyOf('t', 'ABCD1234'), 'key depends on the store');
  t.sessionStorage.setItem('unrelated', 'keep');
  t.api.clearAll();
  assert.deepEqual([...t.sessionStorage.m.keys()], ['unrelated']);
  const js = read('store-admin.js');
  assert.match(blockBetween(js, '    $$("[data-store-logout]").forEach(button => button.addEventListener("click", async () => {', '    $("#clearBossBtn")'), /clearAllRedeemRequestIds\(\);/);
});

test('redeem: a re-check from another tab shows time and state, refreshes the recent list, never invites a second benefit', async () => {
  const usedAt = new Date(Date.now() - 4 * 60000).toISOString();
  const t = loadRedeem(async name => name === 'biteboss_store_recent_redemptions_v102'
    ? { data:{ ok:true, items:[{ used_at:usedAt, offer_title:'<b>Free</b> coffee', player_role:'crew' }] }, error:null }
    : { data:{ ok:false, error:'ALREADY_REDEEMED', redeemed_here:true, recent:true, redeemed_at:usedAt }, error:null });
  t.els['#benefitPassToken'].value = 'AAAA0001';
  await t.api.redeem();
  await tick();
  const text = t.els['#benefitPassResult'].textContent;
  assert.match(text, /방금 사용 처리된 코드/);
  assert.match(text, /\(4분 전\)/);
  assert.match(text, /다시 사용 처리되지 않습니다/);
  assert.match(text, /다시 제공하지 마세요/);
  assert.doesNotMatch(text, /제공하세요(?!.*하지)/, 'no instruction to hand out the benefit');
  assert.ok(t.calls.some(c => c.name === 'biteboss_store_recent_redemptions_v102'));
  assert.match(t.box.innerHTML, /<strong>&lt;b&gt;Free&lt;\/b&gt; coffee<\/strong><span>크루<\/span>/, 'recent list is escaped');
});

test('staff: only the staff RPCs are used, the handler is shown, and a removed account ends the session', async () => {
  const ok = loadRedeem(async name => name === 'biteboss_store_staff_recent_v114'
    ? { data:{ ok:true, items:[{ used_at:new Date().toISOString(), offer_title:'커피', player_role:'boss', handled_by:'<i>민지' }] }, error:null }
    : { data:{ ok:true, recorded:true, offer_title:'커피', player_role:'boss' }, error:null }, true);
  ok.els['#benefitPassToken'].value = 'AAAA0001';
  await ok.api.redeem();
  await tick();
  assert.deepEqual(ok.calls.map(c => c.name), ['biteboss_store_staff_redeem_v114', 'biteboss_store_staff_recent_v114']);
  assert.ok(!('p_store_id' in ok.calls[0].args), 'the server decides the store');
  assert.match(ok.box.innerHTML, /보스 · &lt;i&gt;민지 확인/);
  const gone = loadRedeem(async () => ({ data:{ ok:false, error:'NOT_AUTHORIZED' }, error:null }), true);
  gone.els['#benefitPassToken'].value = 'AAAA0001';
  await gone.api.redeem();
  assert.equal(gone.api.ended(), 1);
});

test('recent redemptions: missing RPC and errors are explained, not hidden', async () => {
  const missing = loadRedeem(async () => ({ data:null, error:{ code:'PGRST202' } }));
  await missing.api.recent();
  assert.match(missing.box.innerHTML, /서버 업데이트 후/);
  const failed = loadRedeem(async () => ({ data:null, error:{ message:'timeout' } }));
  await failed.api.recent();
  assert.match(failed.box.innerHTML, /불러오지 못했습니다/);
});

// =========================================================================
// 3. Admin: config compare-and-set
// =========================================================================
function loadConfigWriter(rpcImpl){
  const js = read('admin.js');
  const block = blockBetween(js, '  let configBaseline = {};', '  function adPlacementConfig(){');
  const missing = blockBetween(js, '  function isMissingRpcError(error){', '  function showFatal(error){');
  const calls = []; let reloads = 0;
  const api = new Function('adminRpc', 'loadConfig', `${missing}\n${block}\nreturn { save: secureAdminConfigUpsert, snapshot: snapshotConfig };`)(
    async (name, args) => { calls.push({ name, args }); return rpcImpl(name, args, calls.length); }, async () => { reloads += 1; });
  return { api, calls, reloads: () => reloads };
}

test('admin config: saves send the value the page loaded; a conflicting edit is refused and reloaded', async () => {
  const t = loadConfigWriter(async (name, args, n) => n === 1 ? { data:{ ok:true }, error:null } : { data:{ ok:false, error:'CONFIG_CONFLICT', keys:['ad_campaign_settings'] }, error:null });
  t.api.snapshot({ ad_campaign_settings:{ a:1 } });
  await t.api.save({ key:'ad_campaign_settings', value:{ a:2 } });
  assert.equal(t.calls[0].name, 'biteboss_admin_config_cas_v102');
  assert.deepEqual(t.calls[0].args.p_rows, [{ key:'ad_campaign_settings', value:{ a:2 }, expected:{ a:1 } }]);
  await assert.rejects(t.api.save({ key:'ad_campaign_settings', value:{ a:3 } }), /먼저 변경되었습니다/);
  assert.deepEqual(t.calls[1].args.p_rows[0].expected, { a:2 }, 'baseline follows own successful save');
  assert.equal(t.reloads(), 1);
  const absent = loadConfigWriter(async () => ({ data:{ ok:true }, error:null }));
  absent.api.snapshot({});
  await absent.api.save([{ key:'partner_banners', value:[] }]);
  assert.equal(absent.calls[0].args.p_rows[0].expected, null, 'missing key compares to null');
  const legacy = loadConfigWriter(async name => name === 'biteboss_admin_config_cas_v102' ? { data:null, error:{ code:'PGRST202' } } : { data:{ ok:true }, error:null });
  legacy.api.snapshot({});
  await legacy.api.save({ key:'x', value:1 });
  assert.deepEqual(legacy.calls.map(c => c.name), ['biteboss_admin_config_cas_v102', 'biteboss_admin_config_upsert_v8217']);
  assert.ok(!('expected' in legacy.calls[1].args.p_rows[0]));
});

// =========================================================================
// 4. Admin: store deletion order and storage cleanup
// =========================================================================
function loadDelete({ check, del, storage }){
  const js = read('admin.js');
  const block = blockBetween(js, '  async function deleteStoreById(storeId){', '  async function deleteCurrentStore(){');
  const missing = blockBetween(js, '  function isMissingRpcError(error){', '  function showFatal(error){');
  const log = [], alerts = [];
  const adminRpc = async (name, args) => {
    log.push(name + (args?.p_action ? ':' + args.p_action : ''));
    if(name === 'biteboss_admin_store_delete_check_v102') return check;
    if(name === 'biteboss_admin_store_detail') return { data:{ photos:[{ storage_path:'stores/1/a.jpg' }] }, error:null };
    if(name === 'biteboss_admin_delete_store') return del;
    if(name === 'biteboss_admin_storage_cleanup_v102') return { data:{ ok:true, pending:[] }, error:null };
    return { data:null, error:null };
  };
  const adminSb = { storage:{ from: () => ({ remove: async paths => { log.push('storage.remove'); return storage; } }) } };
  const api = new Function('adminRpc', 'adminSb', 'stores', 'prompt', 'alert', 'activationCodes', 'loadStores', 'loadDashboard', 'loadBosses', '$', 'closeStoreEditor',
    `let editingStoreId = null;\n${missing}\n${block}\nreturn deleteStoreById;`)(
    adminRpc, adminSb, [{ id:'s1', name:'Shop' }], () => 'Shop', m => alerts.push(m), new Map(), async () => {}, async () => {}, async () => {}, () => null, () => {});
  return { api, log, alerts };
}

test('store deletion: refused stores keep their photos; DB delete runs before storage removal', async () => {
  const refused = loadDelete({ check:{ data:{ ok:true, deletable:false, reasons:['contract','billing'] }, error:null } });
  await refused.api('s1');
  assert.deepEqual(refused.log, ['biteboss_admin_store_delete_check_v102']);
  assert.match(refused.alerts[0], /계약, 청구·수납 기록이 있어 삭제할 수 없습니다.*비활성화/);

  const checkFails = loadDelete({ check:{ data:null, error:{ code:'42501', message:'permission denied' } } });
  await checkFails.api('s1');
  assert.deepEqual(checkFails.log, ['biteboss_admin_store_delete_check_v102'], 'an unanswered check never deletes');
  assert.match(checkFails.alerts[0], /permission denied/);

  const dbFails = loadDelete({ check:{ data:{ ok:true, deletable:true, reasons:[] }, error:null }, del:{ data:null, error:{ message:'STORE_HAS_BUSINESS_HISTORY: ad' } } });
  await dbFails.api('s1');
  assert.ok(!dbFails.log.includes('storage.remove'), 'photos untouched when the DB delete fails');
  assert.match(dbFails.alerts[0], /비활성화/);

  const ok = loadDelete({ check:{ data:{ ok:true, deletable:true, reasons:[] }, error:null }, del:{ data:{ ok:true }, error:null }, storage:{ error:null } });
  await ok.api('s1');
  assert.ok(ok.log.indexOf('biteboss_admin_delete_store') < ok.log.indexOf('storage.remove'));
  assert.ok(ok.log.includes('biteboss_admin_storage_cleanup_v102:done'));

  const storageFails = loadDelete({ check:{ data:{ ok:true, deletable:true, reasons:[] }, error:null }, del:{ data:{ ok:true }, error:null }, storage:{ error:{ message:'network' } } });
  await storageFails.api('s1');
  assert.ok(storageFails.log.includes('biteboss_admin_storage_cleanup_v102:enqueue'), 'failed files are queued for retry');
  assert.match(storageFails.alerts[0], /다시 시도/);
});

// =========================================================================
// 5. Admin: plan, contract and billing screens use the 1.0.2 RPCs
// =========================================================================
test('admin: plans/contracts/billing/dashboard use reasons, revisions and history', () => {
  const js = read('admin.js'), html = read('admin.html');
  assert.doesNotMatch(js, /key:"store_plans"|migrated_from_banner|normalizedPartnerBannerIds\(\)\.forEach/, 'no JSON plan writes, no banner-based PRO');
  assert.match(js, /adminRpc\("biteboss_admin_store_plan_save_v102",\{\s*p_store_id:storeId,p_plan:plan,p_expires_on:plan==="pro" \? expiresRaw : null,p_reason:reason,p_revision:storePlanRevision/);
  assert.match(js, /if\(plan==="pro" && !\/\^\\d\{4\}-\\d\{2\}-\\d\{2\}\$\/\.test\(expiresRaw\)\) return setStatusText\(status,"PRO는 만료일을 지정해야 합니다\."\)/);
  assert.match(js, /"biteboss_admin_contract_save_v104",\{[^}]*p_reason:reason\}/);
  assert.match(js, /"biteboss_admin_billing_receipt_v102":"biteboss_admin_billing_save_v102"/);
  assert.match(js, /REFERENCE_USED_IN_OTHER_MONTH/);
  assert.match(js, /"biteboss_admin_business_dashboard_v102"/);
  for(const id of ['adminStorePlanReason', 'adminStorePlanHistory', 'adminContractHistory', 'adminBillingHistory', 'businessIssues', 'biz-received_by_deposit_date', 'adminStorageCleanup', 'adminInitRetry']){
    assert.match(html, new RegExp(`id="${id}"`), id);
  }
  assert.match(html, /해당 청구월 수납액/);
  assert.match(html, /선택월 실제 입금액/);
  assert.doesNotMatch(html, /PARTNER · 무료|지역 우선 노출|캠페인 기능|PLUS/, 'only implemented features are listed; price lives in the contract');
  // the contract section is reachable after a partnership ends
  assert.match(js, /const allowed=Boolean\(id && normalizedAdminRole\(\) === "super_admin"\);/);
});

test('admin: ad conversion wording says in-game, not store visits', () => {
  const js = read('admin.js'), html = read('admin.html');
  assert.match(html, /<span>게임 내 방문 전환<\/span><strong id="adKpiVisits">/);
  assert.match(html, /실제 매장 방문·결제 아님/);
  assert.doesNotMatch(html, /광고 이후 인증 방문|<span>매장 방문<\/span>/);
  assert.match(js, /"게임 내 방문 전환","게임 내 점령 전환"/);
  assert.doesNotMatch(read('ads.js'), /Date\.now\(\)-Number\(attribution\.at/, 'attribution window is decided by the server clock');
});

// =========================================================================
// 6. Player app: PRO from the server, no plan data in public config
// =========================================================================
test('app: store_plans is no longer read; PRO comes from biteboss_public_pro_stores_v102', async () => {
  const app = read('app.js');
  assert.doesNotMatch(app + read('runtime-api.js'), /store_plans/);
  const block = blockBetween(app, '  const PRO_STORE_ID_RE=', '  function publicStorePlan(storeId){');
  const calls = [];
  let reply = { data:[{ store_id:'55555555-5555-5555-5555-555555555555' }], error:null };
  const api = new Function('window', 'sb', 'isMissingRpcError', `${block}\nreturn { refreshProStores, isProStoreId, resetProStores, proStoreState };`)(
    { sb:true }, { rpc: async (name, args) => { calls.push(args.p_store_ids); return reply; } }, e => e?.code === 'PGRST202');
  const s5 = '55555555-5555-5555-5555-555555555555', s6 = '66666666-6666-6666-6666-666666666666';
  assert.equal(await api.refreshProStores([s5, s6, 'not-a-uuid', s5]), true);
  assert.deepEqual(calls[0], [s5, s6]);
  assert.ok(api.isProStoreId(s5) && !api.isProStoreId(s6));
  assert.equal(await api.refreshProStores([s5]), false, 'checked ids are not re-requested');
  // PRO ended on the server: after a config reload the store is no longer PRO
  api.resetProStores(); reply = { data:[], error:null };
  await api.refreshProStores([s5]);
  assert.ok(!api.isProStoreId(s5));
  const banner = blockBetween(app, '    const eligible = banners.filter(banner => {', '      // The banner must paint immediately');
  assert.match(banner, /if\(proStoreState\.checked\.has\(bannerStore\) && !isProStoreId\(bannerStore\)\) return false;/);
});

// =========================================================================
// 7. Vendor files, CDN fallback, service worker
// =========================================================================
function runBootstrap({ fail = [] } = {}){
  const appended = [], pendingScripts = [];
  const head = { appendChild(el){ appended.push(el); if(el.tagName === 'SCRIPT') pendingScripts.push(el); if(el.tagName === 'LINK' && el.rel === 'stylesheet') setImmediate(() => fail.some(f => el.href.includes(f)) ? el.onerror() : el.onload()); return el; } };
  const banner = { textContent:'', classList:{ remove(){} } };
  const seo = { removed:false, remove(){ this.removed = true; } };
  const document = { head, createElement: tag => ({ tagName:tag.toUpperCase(), remove(){} }),
    querySelector: sel => sel === 'meta[name="biteboss-build"]' ? { content:BUILD } : null,
    getElementById: id => id === 'offlineBanner' ? banner : id === 'storeSeoContent' ? seo : null };
  const errors = [];
  new Function('window', 'document', 'console', read('bootstrap.js'))({}, document, { error:(...a) => errors.push(a) });
  const settle = async () => {
    for(let i = 0; i < 400; i += 1){
      await tick();
      const next = pendingScripts.shift();
      if(!next){ await tick(); if(!pendingScripts.length) return; continue; }
      if(fail.some(f => next.src.includes(f))) next.onerror(); else next.onload();
    }
  };
  return { appended, banner, errors, seo, settle };
}

test('bootstrap: same-origin copies first; a missing copy falls back to the pinned CDN file with the same SRI', async () => {
  const boot = runBootstrap({ fail:['/vendor/supabase.js', '/vendor/leaflet.css'] });
  await boot.settle();
  assert.equal(boot.seo.removed, true, 'server-rendered store text is removed when the app starts');
  const scripts = boot.appended.filter(e => e.tagName === 'SCRIPT');
  const supa = scripts.filter(s => /supabase\.js/.test(s.src) && !s.src.startsWith('/supabase.js'));
  assert.equal(supa.length, 2);
  assert.match(supa[0].src, /^\/vendor\/supabase\.js\?v=/);
  assert.match(supa[1].src, /^https:\/\/cdn\.jsdelivr\.net\/npm\/@supabase\/supabase-js@2\.119\.2\//);
  assert.equal(supa[0].integrity, supa[1].integrity);
  assert.match(supa[1].integrity, /^sha384-/);
  const css = boot.appended.filter(e => e.tagName === 'LINK' && e.rel === 'stylesheet');
  assert.equal(css.length, 2);
  assert.match(css[1].href, /^https:\/\/unpkg\.com\/leaflet@1\.9\.4\/dist\/leaflet\.css$/);
  assert.ok(scripts.at(-1).src.includes('/app.js'), 'app still starts');
  assert.equal(boot.errors.length, 0);
});

test('bootstrap: copy and CDN both failing stops before app.js', async () => {
  const boot = runBootstrap({ fail:['supabase-js', '/vendor/supabase.js'] });
  await boot.settle();
  const scripts = boot.appended.filter(e => e.tagName === 'SCRIPT');
  assert.ok(!scripts.some(s => s.src.includes('/app.js')));
  assert.equal(boot.errors.length, 1);
});

test('vendor: committed production copies match their pinned hashes; admin pages use them', () => {
  const bootstrap = read('bootstrap.js');
  const pins = Object.fromEntries([...bootstrap.matchAll(/url:"https:\/\/[^"]+\/([^"/]+)", integrity:"(sha384-[^"]+)"/g)].map(m => [m[1], m[2]]));
  assert.deepEqual(Object.keys(pins).sort(), ['html5-qrcode.min.js', 'leaflet.css', 'leaflet.js', 'qrcode.min.js', 'supabase.js']);
  for(const [file, sri] of Object.entries(pins)){
    const bytes = readFileSync(new URL(`../vendor/${file}`, import.meta.url));
    const expected = file === 'leaflet.js' ? bootstrap.match(/const LOCAL_LEAFLET_SRI = "(sha384-[^"]+)"/)[1] : sri;
    assert.equal(`sha384-${createHash('sha384').update(bytes).digest('base64')}`, expected, file);
  }
  for(const img of ['marker-icon.png', 'marker-icon-2x.png', 'marker-shadow.png', 'layers.png', 'layers-2x.png']) assert.ok(existsSync(new URL(`../vendor/images/${img}`, import.meta.url)), img);
  for(const page of ['admin.html', 'store-admin.html']) assert.doesNotMatch(read(page), /cdn\.jsdelivr\.net|unpkg\.com/, page);
  assert.match(read('scripts/vendor.mjs'), /replace\(\/\^www\\\/\/, ""\)/, 'npm run vendor refreshes the committed copies');
});

test('service worker: players do not pre-cache admin files; vendor copies are cached', () => {
  const sw = read('service-worker.js');
  const shell = blockBetween(sw, 'const SHELL = [', '];');
  assert.doesNotMatch(shell, /admin/);
  for(const file of ['supabase.js', 'html5-qrcode.min.js', 'qrcode.min.js', 'leaflet.js', 'leaflet.css']) assert.match(shell, new RegExp(`versioned\\("\\./vendor/${file.replace(/\./g, '\\.')}"\\)`), file);
});

// =========================================================================
// 8. Store pages: server-rendered core information
// =========================================================================
process.env.SUPABASE_ANON_KEY ||= 'test-anon-key';
const seo = await import(new URL('../api/store-seo.js?t=102', import.meta.url).href);
const S5 = '55555555-5555-5555-5555-555555555555';
function detail(overrides = {}){
  return { store:{ id:S5, name:'카페 <다섯>', city:'서울', district:'마포구', category:'cafe', address:'서울 마포구 1 & 2', phone:'02-123-4567',
                   hours:'10:00-22:00 "연중무휴"', status:'active', partnership_status:'partnered', ...overrides },
           photos:[], menu:[{ name:'아메리카노', price:4500, sort_order:2 }, { name:'라떼<script>', price:5000, is_signature:true, sort_order:1 }, { name:'숨김', price:1, is_active:false }] };
}
async function runSeo(det){
  const original = globalThis.fetch;
  globalThis.fetch = async (url) => {
    const u = String(url);
    if(u.includes('biteboss_store_resolve_slug')) return new Response(JSON.stringify({ store_id:S5, slug:'cafe-five' }), { status:200 });
    if(u.includes('biteboss_store_detail')) return new Response(JSON.stringify(det), { status:200 });
    return new Response('nope', { status:404 });
  };
  try{
    const res = { statusCode:200, headers:{}, setHeader(k, v){ this.headers[k.toLowerCase()] = v; }, status(c){ this.statusCode = c; return this; }, send(b){ this.body = b; return this; }, redirect(c, l){ this.statusCode = c; this.location = l; return this; } };
    await seo.default({ query:{ slug:'cafe-five' } }, res);
    return res;
  }finally{ globalThis.fetch = original; }
}

test('store page: name, address, phone, hours and signature menu are in the server HTML, escaped', async () => {
  const res = await runSeo(detail());
  assert.equal(res.statusCode, 200);
  const body = res.body.slice(res.body.indexOf('<section id="storeSeoContent"'));
  assert.match(body, /<h1>카페 &lt;다섯&gt;<\/h1>/);
  assert.match(body, /<dt>주소<\/dt><dd>서울 마포구 1 &amp; 2<\/dd>/);
  assert.match(body, /<dt>연락처<\/dt><dd>02-123-4567<\/dd>/);
  assert.match(body, /<dt>영업시간<\/dt><dd>10:00-22:00 &quot;연중무휴&quot;<\/dd>/);
  assert.match(body, /<li>라떼&lt;script&gt; · 5,000원 \(대표\)<\/li><li>아메리카노 · 4,500원<\/li>/, 'signature first, escaped');
  assert.doesNotMatch(body, /숨김|<script>/);
  assert.ok(res.body.indexOf('id="storeSeoContent"') < res.body.indexOf('src="/bootstrap.js'), 'present before the app starts');
  assert.match(res.body, /<link rel="canonical" href="https:\/\/biteboss\.dasaft\.com\/store\/cafe-five"/);
  assert.match(res.body, /application\/ld\+json/);
});

test('store page: inactive or unpartnered stores get no body text and stay noindex', async () => {
  for(const overrides of [{ status:'inactive' }, { partnership_status:'unclaimed' }]){
    const res = await runSeo(detail(overrides));
    assert.doesNotMatch(res.body, /storeSeoContent/);
    assert.match(res.body, /<meta name="robots" content="noindex,follow"/);
  }
});

// =========================================================================
// 9. SQL: schedule, files, rollback coverage
// =========================================================================
test('retention schedule: one job named biteboss-retention-v101 at 0 18 * * * in every file that schedules it', () => {
  const v101 = read('sql/biteboss-1.0.1-stabilization.sql');
  for(const sql of [v101, SQL]){
    assert.match(sql, /cron\.schedule\('biteboss-retention-v101', '0 18 \* \* \*', 'SELECT public\.biteboss_store_detail_retention_v101\(\);'\)/);
    assert.doesNotMatch(sql, /cron\.schedule\('biteboss-store-detail-retention-v101'/);
  }
  assert.match(v101, /select exists \(select 1 from cron\.job where command ilike '%biteboss_store_detail_retention_v101%'\)/, '1.0.1 re-run keeps an existing job');
  assert.match(SQL, /execute 'select cron\.unschedule\(\$1\)' using r\.jobid;/, '1.0.2 removes duplicates');
});

test('SQL files: preflight/verification/baseline are read only; rollback drops every 1.0.2 RPC', () => {
  for(const file of ['preflight', 'verification', 'schema-baseline']){
    const sql = read(`sql/biteboss-1.0.2-${file}.sql`).replace(/--[^\n]*/g, '');
    assert.doesNotMatch(sql, /\b(insert|update|delete|alter|drop|create|grant|revoke|truncate)\b/i, file);
  }
  const rollback = read('sql/biteboss-1.0.2-rollback.sql');
  const created = [...SQL.matchAll(/create or replace function public\.(biteboss_[a-z0-9_]+_v102)\(/g)].map(m => m[1])
    .filter(name => !['biteboss_super_admin_v102', 'biteboss_admin_any_v102', 'biteboss_reason_v102', 'biteboss_try_timestamptz_v102', 'biteboss_append_only_v102'].includes(name));
  for(const name of new Set(created)) assert.match(rollback, new RegExp(`drop function if exists public\\.${name}\\(`), name);
  assert.doesNotMatch(rollback, /drop table|delete from/i, 'rollback keeps data');
  const baseline = read('sql/biteboss-1.0.2-schema-baseline.sql');
  assert.match(baseline, /biteboss_store_login/);
  assert.match(baseline, /--schema-only/);
});

// 1.0.3: production Leaflet has no missing debug-map reference. A CDN
// fallback must use the upstream pin, not the derived local pin.
test('Leaflet production build and fallback use different correct integrity pins', async () => {
  const bytes = readFileSync(new URL('../vendor/leaflet.js', import.meta.url));
  assert.doesNotMatch(bytes.toString(), /sourceMappingURL=leaflet\.js\.map/);
  const upstream = Buffer.concat([bytes, Buffer.from('\n//# sourceMappingURL=leaflet.js.map')]);
  const boot = runBootstrap({fail:['/vendor/leaflet.js']});
  await boot.settle();
  const scripts = boot.appended.filter(e => e.tagName==='SCRIPT' && /leaflet\.js/.test(e.src));
  assert.equal(scripts.length,2);
  const sri = b => `sha384-${createHash('sha384').update(b).digest('base64')}`;
  assert.equal(scripts[0].integrity,sri(bytes));
  assert.equal(scripts[1].integrity,sri(upstream));
  assert.notEqual(scripts[0].integrity,scripts[1].integrity);
  assert.equal(boot.errors.length,0);
  assert.match(boot.appended.filter(e=>e.tagName==='SCRIPT').at(-1).src,/\/app\.js\?v=/);
});
