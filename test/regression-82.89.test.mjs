// Regression tests for the 82.89+ stabilization releases.
// The build number is read from index.html (single source of truth) and every
// other version marker must equal it exactly; nothing is hard-coded here.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const read = p => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const app = read('app.js');
const runtime = read('runtime-api.js');
const game = read('game-capture.js');
const admin = read('admin.js');
const storeAdmin = read('store-admin.js');
const BUILD = read('index.html').match(/<meta name="biteboss-build" content="([^"]+)"/)?.[1] || '';
const escapeRe = value => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function blockBetween(source, start, end){
  const from = source.indexOf(start);
  const to = source.indexOf(end, from + start.length);
  assert.ok(from >= 0, `missing block start: ${start}`);
  assert.ok(to > from, `missing block end: ${end}`);
  return source.slice(from, to);
}

// ---------------------------------------------------------------------------
// Mock HTTP helpers for the Vercel handlers
// ---------------------------------------------------------------------------
function mockRes(){
  return {
    statusCode:200, headers:{}, body:undefined, ended:false, redirectTo:null,
    setHeader(k,v){ this.headers[k.toLowerCase()] = v; },
    status(code){ this.statusCode = code; return this; },
    json(v){ this.body = v; this.ended = true; return this; },
    send(v){ this.body = v; this.ended = true; return this; },
    end(v){ this.body = v; this.ended = true; return this; },
    redirect(code, url){ this.statusCode = code; this.redirectTo = url; this.ended = true; return this; }
  };
}
const jsonResponse = (status, value, headers = {}) =>
  new Response(JSON.stringify(value), { status, headers:{ 'content-type':'application/json', ...headers } });

async function withFetch(impl, fn){
  const original = globalThis.fetch;
  globalThis.fetch = impl;
  try{ return await fn(); }finally{ globalThis.fetch = original; }
}

// ---------------------------------------------------------------------------
// 1. Auto import: store data protection, limits, CORS
// ---------------------------------------------------------------------------
const nearbyPath = '../api/nearby-stores.js';
const ENV = {
  DATA_GO_KR_KEY:'abc+/==', SUPABASE_URL:'https://db.test', SUPABASE_ANON_KEY:'anon', SUPABASE_SERVICE_ROLE_KEY:'service'
};
function loadNearby(){
  Object.assign(process.env, ENV);
  delete require.cache[require.resolve(nearbyPath)];
  return require(nearbyPath);
}

function nearbyBackend({ existing = [], identities = existing, places = [], lock = { acquired:true, token:'t-1' }, rate = { allowed:true }, missingGuard = false, dbErrorOn = '' } = {}){
  const calls = [];
  const impl = async (url, options = {}) => {
    const u = String(url);
    const method = options.method || 'GET';
    const body = options.body ? JSON.parse(options.body) : null;
    calls.push({ url:u, method, headers:options.headers || {}, body });
    if(u.includes('/auth/v1/user')) return jsonResponse(200, { id:'user-1' });
    if(u.includes('apis.data.go.kr')) return jsonResponse(200, { header:{ resultCode:places.length ? '00' : '03' }, body:{ items:places, totalCount:places.length } });
    if(dbErrorOn && u.includes(dbErrorOn)) return new Response('relation "secret_internal_table" does not exist', { status:500 });
    if(u.includes('/rpc/biteboss_api_rate_check_v8289')) return missingGuard ? new Response('{"code":"PGRST202"}', { status:404 }) : jsonResponse(200, rate);
    if(u.includes('/rpc/biteboss_import_cell_acquire_v8289')) return jsonResponse(200, lock);
    if(u.includes('/rpc/biteboss_import_cell_release_v8289')) return jsonResponse(200, { released:true });
    if(u.includes('/rpc/biteboss_nearby_stores_v631')) return jsonResponse(200, existing);
    if(u.includes('/rest/v1/biteboss_stores') && method === 'GET') return jsonResponse(200, identities);
    if(u.includes('/rest/v1/biteboss_stores') && method === 'PATCH') return jsonResponse(200, [{ id:'x' }]);
    if(u.includes('/rest/v1/biteboss_stores') && method === 'POST') return jsonResponse(201, (body || []).map((_, i) => ({ id:`new-${i}` })));
    if(u.includes('/rest/v1/biteboss_place_import_cells')) return new Response(null, { status:201 });
    return new Response('unexpected', { status:599 });
  };
  return { calls, impl };
}

const place = (id, name, lat = 37.5, lng = 127.0, extra = {}) => ({ bizesId:id, bizesNm:name, brchNm:'', lat, lon:lng, ctprvnNm:'서울특별시', signguNm:'강남구', rdnmAdr:'서울특별시 강남구 역삼로 1', indsMclsNm:'한식', indsSclsNm:'백반/한정식', ...extra });
const request = (query = {}, headers = {}) => ({ method:'GET', query:{ lat:'37.5', lng:'127.0', radius:'1000', ...query }, headers:{ authorization:'Bearer tok', ...headers } });

test('radius is normalized to fixed buckets (no cache bypass by radius 999/1001)', () => {
  const { __test:h } = loadNearby();
  assert.deepEqual(h.RADIUS_BUCKETS_M, [300,500,1000,2000]);
  assert.equal(h.normalizeRadius('999'), 1000);
  assert.equal(h.normalizeRadius('1000'), 1000);
  assert.equal(h.normalizeRadius('1001'), 2000);
  assert.equal(h.normalizeRadius('301'), 500);
  assert.equal(h.normalizeRadius('299'), null);
  assert.equal(h.normalizeRadius('2001'), null);
  assert.equal(h.makeCellKey(37.5, 127.0, h.normalizeRadius('999')), h.makeCellKey(37.5, 127.0, h.normalizeRadius('1000')));
});

test('client radius buckets match the server buckets', () => {
  const window = {};
  new Function('window', read('store-discovery.js'))(window);
  const { normalizeAutoImportRadius } = window.BiteBossStoreDiscovery.createStoreDiscovery({});
  const { __test:h } = loadNearby();
  for(const value of [300, 301, 499, 500, 750, 999, 1000, 1500, 2000]){
    assert.equal(normalizeAutoImportRadius(value), h.normalizeRadius(String(value)), `radius ${value}`);
  }
});

test('known public ids are never candidates for writing', () => {
  const { __test:h } = loadNearby();
  const rows = h.normalizePlaces([place('K-1','Known'), place('K-9','Brand new')]);
  const { remaining, linked } = h.planStoreReconciliation(rows, [
    { id:'s1', provider:'sbiz', provider_place_id:'K-1', name:'Partner name kept', status:'active', latitude:37.5, longitude:127.0 }
  ]);
  assert.deepEqual(remaining.map(r => r.provider_place_id), ['K-9']);
  assert.equal(linked.length, 0);
});

test('linking: manual stores get the identity only, old Kakao rows are replaced, partners and closed stores stay', () => {
  const { __test:h } = loadNearby();
  const [row] = h.normalizePlaces([place('P-5','문카페',37.5,127.0)]);
  assert.deepEqual(Object.keys(h.buildLinkPatch(row, { status:'active' })).sort(), ['provider','provider_place_id']);
  const kakao = { id:'k', provider:'kakao', provider_place_id:'K-5', status:'active', partnership_status:'unclaimed', name:'문카페', latitude:37.5, longitude:127.0 };
  const patch = h.buildLinkPatch(row, kakao);
  assert.equal(patch.phone, ''); assert.equal(patch.source_url, ''); assert.equal(patch.address, row.address);
  assert.ok(!('status' in patch) && !('partnership_status' in patch) && !('hours' in patch) && !('photo_url' in patch));
  for(const store of [{ ...kakao, partnership_status:'partnered' }, { ...kakao, status:'inactive' }]){
    const plan = h.planStoreReconciliation([row], [store]);
    assert.equal(plan.linked.length, 0); assert.equal(plan.remaining.length, 0, 'never registered twice');
  }
});

test('matching: another restaurant in the same building is not the same shop', () => {
  const { __test:h } = loadNearby();
  const [row] = h.normalizePlaces([place('P-6','은하수식당')]);
  const other = { id:'o', provider:'kakao', provider_place_id:'K-6', status:'active', name:'바다횟집', address:row.address, latitude:37.5, longitude:127.0 };
  assert.equal(h.storeMatchScore(row, other), null);
  assert.equal(h.planStoreReconciliation([row], [other]).remaining.length, 1);
});

test('places: canteens and nightlife are skipped, branches named, nearest first, duplicates dropped', () => {
  const { __test:h } = loadNearby();
  const rows = h.normalizePlaces([
    place('1','먼집',37.505), place('2','별다방',37.5001,127.0,{ brchNm:'역삼점', indsMclsNm:'비알코올' }), place('3','별다방',37.5001,127.0,{ brchNm:'역삼점' }),
    place('4','회사식당',37.5,127.0,{ indsSclsNm:'구내식당' }), place('5','클럽',37.5,127.0,{ indsSclsNm:'일반 유흥 주점' })
  ], { latitude:37.5, longitude:127.0 });
  assert.deepEqual(rows.map(r => r.name), ['별다방 역삼점','먼집']);
});

test('provider: key is encoded once, a gateway error never leaks it', async () => {
  const mod = loadNearby();
  const backend = nearbyBackend({ places:[place('P-1','한집')] });
  await withFetch(backend.impl, () => mod(request(), mockRes()));
  const call = backend.calls.find(c => c.url.includes('apis.data.go.kr'));
  assert.match(call.url, /serviceKey=abc%2B%2F%3D%3D&radius=300&cx=127&cy=37\.5&indsLclsCd=I2/);
  const logs = []; const originalError = console.error; console.error = (...a) => logs.push(a.join(' '));
  const res = mockRes();
  try{ await withFetch((u, o) => String(u).includes('apis.data.go.kr') ? Promise.resolve(new Response('<OpenAPI_ServiceResponse><returnReasonCode>22</returnReasonCode></OpenAPI_ServiceResponse>', { status:200 })) : backend.impl(u, o), () => mod(request(), res)); }
  finally{ console.error = originalError; }
  assert.equal(res.statusCode, 503); assert.equal(res.body.error, 'UPSTREAM_RATE_LIMITED');
  assert.doesNotMatch(logs.join(), /abc/);
});

test('handler: without a public data key the app keeps its stores and nothing is called', async () => {
  const mod = loadNearby(); delete process.env.DATA_GO_KR_KEY;
  const backend = nearbyBackend(); const res = mockRes(); const warn = console.warn; console.warn = () => {};
  try{ await withFetch(backend.impl, () => mod(request(), res)); }finally{ console.warn = warn; process.env.DATA_GO_KR_KEY = ENV.DATA_GO_KR_KEY; }
  assert.equal(res.statusCode, 200); assert.equal(res.body.reason, 'IMPORT_NOT_CONFIGURED'); assert.equal(backend.calls.length, 0);
});

test('handler: existing stores are never upserted/overwritten, new ones are insert-only', async () => {
  const mod = loadNearby();
  const existing = [
    { id:'p1', provider:'sbiz', provider_place_id:'K-1', name:'제휴 매장', status:'active', partnership_status:'partnered', latitude:37.5, longitude:127.0, category:'restaurant' },
    { id:'m1', provider:null, provider_place_id:null, name:'Cafe Moon', status:'active', latitude:37.50001, longitude:127.00001, category:'restaurant', address:'manual addr' }
  ];
  const backend = nearbyBackend({ existing, places:[place('K-1','다른 이름'), place('K-5','Cafe Moon'), place('K-9','신규 매장',37.501,127.001)] });
  const res = mockRes();
  await withFetch(backend.impl, () => mod(request(), res));
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
  const storeWrites = backend.calls.filter(c => c.url.includes('/rest/v1/biteboss_stores') && c.method !== 'GET');
  for(const call of storeWrites){
    assert.doesNotMatch(String(call.headers.Prefer || ''), /merge-duplicates/, 'stores must never be merge-upserted');
  }
  const insert = storeWrites.find(c => c.method === 'POST');
  assert.ok(insert, 'new store insert expected');
  assert.match(insert.headers.Prefer, /resolution=ignore-duplicates/);
  assert.deepEqual(insert.body.map(r => r.provider_place_id), ['K-9']);
  const patch = storeWrites.find(c => c.method === 'PATCH');
  assert.ok(patch, 'manual store link expected');
  assert.match(patch.url, /provider_place_id=is\.null/);
  assert.deepEqual(Object.keys(patch.body).sort(), ['provider','provider_place_id']);
  assert.equal(res.body.imported, 1);
  assert.equal(res.body.linked, 1);
  const release = backend.calls.find(c => c.url.includes('import_cell_release'));
  assert.equal(release.body.p_synced, true);
});

test('handler: lock held by another request -> no provider call, no writes', async () => {
  const mod = loadNearby();
  const backend = nearbyBackend({ lock:{ acquired:false, reason:'LOCKED' }, places:[place('K-9','x')] });
  const res = mockRes();
  await withFetch(backend.impl, () => mod(request(), res));
  assert.equal(res.body.skipped, true);
  assert.equal(res.body.reason, 'SYNC_IN_PROGRESS');
  assert.ok(!backend.calls.some(c => c.url.includes('apis.data.go.kr')));
  assert.ok(!backend.calls.some(c => c.url.includes('/rest/v1/biteboss_stores') && c.method !== 'GET'));
});

test('handler: rate limit and missing guard fail closed before the provider', async () => {
  const mod = loadNearby();
  let backend = nearbyBackend({ rate:{ allowed:false, blocked_key:'x' } });
  let res = mockRes();
  await withFetch(backend.impl, () => mod(request(), res));
  assert.equal(res.statusCode, 429);
  assert.ok(!backend.calls.some(c => c.url.includes('apis.data.go.kr')));

  backend = nearbyBackend({ missingGuard:true });
  res = mockRes();
  await withFetch(backend.impl, () => mod(request(), res));
  assert.equal(res.statusCode, 503);
  assert.equal(res.body.error, 'IMPORT_GUARD_UNAVAILABLE');
  assert.ok(!backend.calls.some(c => c.url.includes('apis.data.go.kr')));
});

test('handler: DB error details are not exposed and the lock is released', async () => {
  const mod = loadNearby();
  const backend = nearbyBackend({ dbErrorOn:'/rpc/biteboss_nearby_stores_v631' });
  const res = mockRes();
  const originalError = console.error;
  console.error = () => {};
  try{ await withFetch(backend.impl, () => mod(request(), res)); }finally{ console.error = originalError; }
  assert.equal(res.statusCode, 500);
  assert.deepEqual(res.body, { error:'AUTO_IMPORT_FAILED' });
  assert.doesNotMatch(JSON.stringify(res.body), /secret_internal_table/);
  const release = backend.calls.find(c => c.url.includes('import_cell_release'));
  assert.ok(release && release.body.p_synced === false);
});

test('handler: provider timeout -> 504 and lock released without marking synced', async () => {
  const mod = loadNearby();
  const backend = nearbyBackend();
  const impl = async (url, options) => {
    if(String(url).includes('apis.data.go.kr')){
      return new Promise((_, reject) => options.signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name:'AbortError' }))));
    }
    return backend.impl(url, options);
  };
  const res = mockRes();
  const originalSetTimeout = globalThis.setTimeout;
  globalThis.setTimeout = (fn, ms, ...rest) => originalSetTimeout(fn, Math.min(ms, 20), ...rest);
  const originalError = console.error;
  console.error = () => {};
  try{ await withFetch(impl, () => mod(request(), res)); }
  finally{ globalThis.setTimeout = originalSetTimeout; console.error = originalError; }
  assert.equal(res.statusCode, 504);
  assert.equal(res.body.error, 'UPSTREAM_TIMEOUT');
  const release = backend.calls.find(c => c.url.includes('import_cell_release'));
  assert.equal(release.body.p_synced, false);
});

test('handler: CORS preflight for Capacitor and Origin allow-list', async () => {
  const mod = loadNearby();
  let res = mockRes();
  await mod({ method:'OPTIONS', query:{}, headers:{ origin:'capacitor://localhost' } }, res);
  assert.equal(res.statusCode, 204);
  assert.equal(res.headers['access-control-allow-origin'], 'capacitor://localhost');
  assert.match(res.headers['access-control-allow-headers'], /Authorization/);

  res = mockRes();
  await mod({ method:'OPTIONS', query:{}, headers:{ origin:'https://evil.example' } }, res);
  assert.equal(res.statusCode, 403);
  assert.equal(res.headers['access-control-allow-origin'], undefined);

  res = mockRes();
  await mod(request({}, { origin:'https://evil.example' }), res);
  assert.equal(res.statusCode, 403);
});

test('handler: missing env names are logged, not returned', async () => {
  const mod = loadNearby();
  const saved = process.env.SUPABASE_SERVICE_ROLE_KEY;
  delete process.env.SUPABASE_SERVICE_ROLE_KEY;
  const res = mockRes();
  const originalError = console.error;
  console.error = () => {};
  try{ await mod(request(), res); }finally{ console.error = originalError; process.env.SUPABASE_SERVICE_ROLE_KEY = saved; }
  assert.deepEqual(res.body, { error:'SERVER_CONFIG_MISSING' });
});

test('access-context keeps IP privacy and restricts CORS origins', async () => {
  const { default:handler } = await import('../api/access-context.js');
  let res = mockRes();
  handler({ method:'GET', headers:{ origin:'https://evil.example', 'x-vercel-ip-country':'KR' } }, res);
  assert.equal(res.statusCode, 403);
  res = mockRes();
  handler({ method:'GET', headers:{ origin:'capacitor://localhost', 'x-vercel-ip-country':'KR' } }, res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.country_code, 'KR');
  assert.equal(res.headers['access-control-allow-origin'], 'capacitor://localhost');
});

// ---------------------------------------------------------------------------
// 2. Store admin: currentTarget, RLS row checks, photo/menu integrity
// ---------------------------------------------------------------------------
function currentTargetAfterAwait(source){
  const lines = source.split('\n');
  const hits = [];
  lines.forEach((line, index) => {
    if(!line.includes('currentTarget')) return;
    let start = index;
    while(start > 0 && !/(async\s+function|function\s+\w+\s*\(|=>\s*\{)/.test(lines[start - 1])) start -= 1;
    const before = lines.slice(Math.max(0, start - 1), index).map(text => text.replace(/\/\/.*$/, '')).join('\n');
    if(/\bawait\b/.test(before)) hits.push(`${index + 1}: ${line.trim()}`);
  });
  return hits;
}

test('no event.currentTarget access after an await (app, admin, store admin)', () => {
  for(const [name, source] of [['app.js', app], ['admin.js', admin], ['store-admin.js', storeAdmin]]){
    assert.deepEqual(currentTargetAfterAwait(source), [], name);
  }
});

test('store activation success is not reported as failure when session restore fails', () => {
  const activation = blockBetween(storeAdmin, 'function bindActivation', 'function bindLogin');
  assert.match(activation, /const formEl = event\.currentTarget;/);
  assert.match(activation, /activated = true;\s*formEl\.reset\(\);/);
  const tryBlock = blockBetween(activation, 'let activated = false;', '}catch(error){');
  assert.doesNotMatch(tryBlock, /restoreStoreSession/);
  assert.match(activation, /if\(activated\)\{[\s\S]*?await restoreStoreSession\(\);[\s\S]*?등록 완료 · 새로 만든 ID와 PIN으로 로그인하세요/);
});

function loadStoreAdminHelpers(){
  const block = blockBetween(storeAdmin, '  // Duplicate-submit guard for forms', '  function escapeHtml(value)');
  return new Function(`let currentStore=null; const storeSb=null;\n${block}\nreturn { withFormLock, withButtonLock, requireAffectedRows, isMissingRpcError, normalizeExternalUrl };`)();
}

test('RLS: a write that changed 0 rows is not treated as success', () => {
  const { requireAffectedRows } = loadStoreAdminHelpers();
  assert.throws(() => requireAffectedRows({ data:[], error:null }, '저장'), /변경된 데이터가 없습니다/);
  assert.throws(() => requireAffectedRows({ data:null, error:new Error('denied') }, '저장'), /denied/);
  assert.equal(requireAffectedRows({ data:[{ id:1 }], error:null }, '저장').length, 1);
  for(const call of ['socialUpdate', '"사진 삭제"', '"대표 이미지 동기화"', '"메뉴 삭제"', '"메뉴 저장"']){
    assert.ok(storeAdmin.includes(call), call);
  }
  assert.match(storeAdmin, /update\(social\)\.eq\("id",currentStore\.id\)\.select\("id"\)/);
});

test('duplicate submission is blocked while a save is in flight', async () => {
  const { withFormLock, withButtonLock } = loadStoreAdminHelpers();
  const submit = { disabled:false };
  const form = { dataset:{}, querySelector:() => submit };
  let runs = 0;
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  const first = withFormLock(form, async () => { runs += 1; await gate; });
  const second = withFormLock(form, async () => { runs += 1; });
  assert.equal(submit.disabled, true);
  release();
  await Promise.all([first, second]);
  assert.equal(runs, 1);
  assert.equal(submit.disabled, false);
  assert.equal(form.dataset.busy, undefined);

  const button = { disabled:false, isConnected:true };
  let clicks = 0;
  await Promise.all([withButtonLock(button, async () => { clicks += 1; }), withButtonLock(button, async () => { clicks += 1; })]);
  assert.equal(clicks, 1);
});

test('store links accept http(s) only', () => {
  const { normalizeExternalUrl } = loadStoreAdminHelpers();
  assert.equal(normalizeExternalUrl('javascript:alert(1)'), '');
  assert.equal(normalizeExternalUrl('data:text/html,x'), '');
  assert.equal(normalizeExternalUrl('https://instagram.com/x'), 'https://instagram.com/x');
});

function fakeStoreSb(handlers){
  const log = [];
  const builder = (table) => {
    const state = { table, op:'select', filters:[], payload:null, select:null };
    const api = {
      select(cols){ if(state.op === 'select') state.op = 'select'; state.select = cols; return api; },
      update(payload){ state.op = 'update'; state.payload = payload; return api; },
      insert(payload){ state.op = 'insert'; state.payload = payload; return api; },
      delete(){ state.op = 'delete'; return api; },
      eq(k,v){ state.filters.push(['eq',k,v]); return api; },
      neq(k,v){ state.filters.push(['neq',k,v]); return api; },
      in(k,v){ state.filters.push(['in',k,v]); return api; },
      order(){ return api; },
      limit(){ return api; },
      then(resolve, reject){
        log.push({ ...state });
        return Promise.resolve(handlers.table(state)).then(resolve, reject);
      }
    };
    return api;
  };
  return {
    log,
    from:builder,
    rpc:async (name, args) => { log.push({ rpc:name, args }); return handlers.rpc(name, args); },
    storage:{ from:() => ({ remove:async paths => { log.push({ remove:paths }); return { error:null }; } }) }
  };
}

function loadPhotoDelete(storeSb, currentStore){
  const helpers = blockBetween(storeAdmin, '  // Duplicate-submit guard for forms', '  function escapeHtml(value)');
  const fns = blockBetween(storeAdmin, '  async function deleteStorePhoto(photoId)', '  let photoUploadBusy = false;');
  return new Function('storeSb', 'currentStore', `${helpers}\n${fns}\nreturn { deleteStorePhoto, state:() => currentStore };`)(storeSb, currentStore);
}

test('cover photo delete (legacy path) syncs the store cover and removes the file last', async () => {
  const sb = fakeStoreSb({
    rpc:async () => ({ data:null, error:{ code:'PGRST202', message:'Could not find the function' } }),
    table:(s) => {
      if(s.table === 'biteboss_store_photos' && s.op === 'delete') return { data:[{ id:'p1', image_url:'https://i/1.jpg', storage_path:'s/1.jpg', is_cover:true }], error:null };
      if(s.table === 'biteboss_store_photos' && s.op === 'select') return { data:[{ id:'p2', image_url:'https://i/2.jpg' }], error:null };
      if(s.op === 'update') return { data:[{ id:'x' }], error:null };
      return { data:[], error:null };
    }
  });
  const store = { id:'store-1', photo_url:'https://i/1.jpg' };
  const { deleteStorePhoto, state } = loadPhotoDelete(sb, store);
  await deleteStorePhoto('p1');
  const storeUpdate = sb.log.find(e => e.table === 'biteboss_stores' && e.op === 'update');
  assert.equal(storeUpdate.payload.photo_url, 'https://i/2.jpg');
  assert.equal(state().photo_url, 'https://i/2.jpg');
  const removeIndex = sb.log.findIndex(e => e.remove);
  const deleteIndex = sb.log.findIndex(e => e.op === 'delete');
  assert.ok(deleteIndex >= 0 && removeIndex > deleteIndex, 'file removed after DB delete');
  assert.deepEqual(sb.log[removeIndex].remove, ['s/1.jpg']);
});

test('photo delete blocked by RLS keeps the file and reports an error', async () => {
  const sb = fakeStoreSb({
    rpc:async () => ({ data:null, error:{ code:'PGRST202' } }),
    table:() => ({ data:[], error:null })
  });
  const { deleteStorePhoto } = loadPhotoDelete(sb, { id:'store-1', photo_url:'' });
  await assert.rejects(() => deleteStorePhoto('p1'), /변경된 데이터가 없습니다/);
  assert.ok(!sb.log.some(e => e.remove), 'storage file must not be removed');
});

test('photo delete uses the transactional RPC when available', async () => {
  const sb = fakeStoreSb({
    rpc:async () => ({ data:{ ok:true, storage_path:'s/9.jpg', store_photo_url:null }, error:null }),
    table:() => { throw new Error('no direct table call expected'); }
  });
  const store = { id:'store-1', photo_url:'https://i/9.jpg' };
  const { deleteStorePhoto, state } = loadPhotoDelete(sb, store);
  await deleteStorePhoto('p9');
  assert.equal(sb.log[0].rpc, 'biteboss_store_delete_photo_v8289');
  assert.equal(state().photo_url, null);
  assert.deepEqual(sb.log.find(e => e.remove).remove, ['s/9.jpg']);
});

test('photo upload removes the uploaded file when the DB step fails', () => {
  const upload = blockBetween(storeAdmin, '  async function uploadStorePhoto(file)', '  async function addStorePhotoLegacy');
  assert.match(upload, /biteboss_store_add_photo_v8289/);
  assert.match(upload, /\}catch\(error\)\{[\s\S]*?remove\(\[path\]\)[\s\S]*?throw error;/);
});

test('signature menu change is transactional (RPC) with a compensating legacy path', async () => {
  const helpers = blockBetween(storeAdmin, '  // Duplicate-submit guard for forms', '  function escapeHtml(value)');
  const fn = blockBetween(storeAdmin, '  async function saveMenuItem(', '  async function loadQr(){');
  let insertFails = true;
  const sb = fakeStoreSb({
    rpc:async () => ({ data:null, error:{ code:'PGRST202' } }),
    table:(s) => {
      if(s.op === 'update' && s.payload.is_signature === false) return { data:[{ id:'old-sig' }], error:null };
      if(s.op === 'insert') return insertFails ? { data:null, error:new Error('insert denied') } : { data:[{ id:'n' }], error:null };
      return { data:[{ id:'x' }], error:null };
    }
  });
  const { saveMenuItem } = new Function('storeSb', 'currentStore', `${helpers}\n${fn}\nreturn { saveMenuItem };`)(sb, { id:'store-1' });
  await assert.rejects(() => saveMenuItem({ name:'B', price:1000, description:'', isSignature:true }), /insert denied/);
  const restore = sb.log.filter(e => e.op === 'update' && e.payload.is_signature === true);
  assert.equal(restore.length, 1, 'previous signature restored');
  assert.deepEqual(restore[0].filters, [['in','id',['old-sig']]]);
  assert.match(storeAdmin, /biteboss_store_add_menu_item_v8289/);
});

// ---------------------------------------------------------------------------
// 3. Game: QR duplicate callbacks, cooldown UI
// ---------------------------------------------------------------------------
test('QR success callback is handled once per scanner session and claims are serialized', () => {
  const scanner = blockBetween(game, '    async function startScanner(){', '    async function stopScanner(){');
  assert.match(scanner, /let scanHandled = false;[\s\S]*?if\(scanHandled\) return;\s*scanHandled = true;\s*await stopScanner\(\);/);
  const claim = blockBetween(game, '    async function claimByQrToken(token){', '    async function claimByQrTokenOnce(');
  assert.match(claim, /if\(claimInFlight\) return;\s*claimInFlight = true;/);
  assert.match(claim, /finally\{\s*claimInFlight = false;/);
});

test('store detail hides the reclaim countdown during the player-wide capture cooldown', () => {
  assert.match(app, /\$\{globalCaptureCooldownNow \? "" : \(reclaimAvailableAt \? `<article class="owner-store-reclaim">/);
  const countdown = blockBetween(app, '  function updateOwnerReclaimCountdown(){', '  function startOwnerReclaimCountdown(){');
  assert.match(countdown, /if\(captureCooldownActive\(\)\)\{/);
});

// ---------------------------------------------------------------------------
// 4. SEO
// ---------------------------------------------------------------------------
test('official domain is biteboss.dasaft.com everywhere', () => {
  for(const file of ['index.html','app.js','api/store-seo.js','api/sitemap.js','robots.txt','app-config.js']){
    assert.doesNotMatch(read(file), /biteboss\.kr/, file);
  }
  assert.match(read('index.html'), /<link rel="canonical" href="https:\/\/biteboss\.dasaft\.com\/" \/>/);
  assert.match(read('index.html'), /<meta property="og:url" content="https:\/\/biteboss\.dasaft\.com\/" \/>/);
  assert.match(app, /setAttribute\("href",`\$\{OFFICIAL_SITE_ORIGIN\}\$\{partnerStorePath\(store\)\}`\)/);
});

test('vercel routes /store/:slug through the SEO function and keeps legacy URLs', () => {
  const vercel = JSON.parse(read('vercel.json'));
  const routes = Object.fromEntries(vercel.rewrites.map(r => [r.source, r.destination]));
  assert.equal(routes['/store/:slug'], '/api/store-seo?slug=:slug');
  assert.equal(routes['/store/:id/:slug'], '/api/store-seo?id=:id&slug=:slug');
  assert.equal(vercel.functions['api/store-seo.js'].includeFiles, 'index.html');
  assert.ok(!existsSync(new URL('../api/store-page.js', import.meta.url)), 'unused store-page API removed');
});

test('store SEO metadata injection: canonical, OG, JSON-LD, robots', async () => {
  const seo = await import('../api/store-seo.js');
  const shell = read('index.html');
  const meta = seo.storeMetaFromDetail({
    store:{ id:'11111111-1111-1111-1111-111111111111', name:'가게 $& </script><b>', city:'서울', district:'강남구', category:'restaurant', notice:'공지', address:'역삼로 1', phone:'02-1', latitude:37.5, longitude:127.0, status:'active', partnership_status:'partnered' },
    photos:[{ is_cover:true, image_url:'https://cdn.test/cover.jpg' }]
  }, 'my-store');
  const html = seo.injectStoreMeta(shell, meta);
  assert.match(html, /<link rel="canonical" href="https:\/\/biteboss\.dasaft\.com\/store\/my-store" \/>/);
  assert.match(html, /<meta property="og:url" content="https:\/\/biteboss\.dasaft\.com\/store\/my-store" \/>/);
  assert.match(html, /<meta property="og:image" content="https:\/\/cdn\.test\/cover\.jpg" \/>/);
  assert.match(html, /<meta name="robots" content="index,follow" \/>/);
  assert.match(html, /<title>가게 \$&amp; &lt;\/script&gt;&lt;b&gt; \| Bite Boss<\/title>/, '$& must not be expanded by String.replace');
  const ld = html.match(/<script type="application\/ld\+json" id="biteboss-store-ld">([\s\S]*?)<\/script>/);
  assert.ok(ld, 'JSON-LD injected');
  assert.doesNotMatch(ld[1], /<\/script/i);
  const data = JSON.parse(ld[1]);
  assert.equal(data['@type'], 'Restaurant');
  assert.equal(data.url, 'https://biteboss.dasaft.com/store/my-store');
  assert.equal((html.match(/rel="canonical"/g) || []).length, 1);
  assert.equal((html.match(/property="og:url"/g) || []).length, 1);

  const unpartnered = seo.storeMetaFromDetail({ store:{ id:'x', name:'자동 수집', status:'active', partnership_status:'unclaimed' } }, 'auto');
  const html2 = seo.injectStoreMeta(shell, unpartnered);
  assert.match(html2, /<meta name="robots" content="noindex,follow" \/>/);
  assert.doesNotMatch(html2, /biteboss-store-ld/);
});

test('store SEO handler: legacy redirects, slug canonicalization, not-found, DB outage', async () => {
  process.env.SUPABASE_ANON_KEY = 'anon';
  const { default:handler } = await import('../api/store-seo.js?handler');
  const id = '11111111-1111-1111-1111-111111111111';
  const rpcs = { seo:{ slug:'my-store' }, resolve:{ store_id:id, slug:'my-store' }, detail:{ store:{ id, name:'가게', status:'active', partnership_status:'partnered' } }, fail:false };
  const impl = async (url) => {
    if(rpcs.fail) throw new Error('db down');
    const u = String(url);
    if(u.endsWith('/rpc/biteboss_store_seo_settings')) return jsonResponse(200, rpcs.seo);
    if(u.endsWith('/rpc/biteboss_store_resolve_slug')) return jsonResponse(200, rpcs.resolve);
    if(u.endsWith('/rpc/biteboss_store_detail')) return jsonResponse(200, rpcs.detail);
    return new Response('x', { status:404 });
  };
  const run = async query => { const res = mockRes(); await withFetch(impl, () => handler({ query, headers:{} }, res)); return res; };

  let res = await run({ id, slug:'old-name' });
  assert.equal(res.statusCode, 308); assert.equal(res.redirectTo, '/store/my-store');
  res = await run({ slug:id });
  assert.equal(res.statusCode, 308); assert.equal(res.redirectTo, '/store/my-store');
  res = await run({ slug:'My-Store', app:'1' });
  assert.equal(res.statusCode, 308); assert.equal(res.redirectTo, '/store/my-store?app=1');
  res = await run({ slug:'my-store' });
  assert.equal(res.statusCode, 200); assert.match(res.body, /<title>가게 \| Bite Boss<\/title>/);
  rpcs.resolve = null;
  res = await run({ slug:'nope' });
  assert.equal(res.statusCode, 404); assert.match(res.body, /noindex,follow/); assert.match(res.body, /bootstrap\.js/);
  rpcs.fail = true;
  const originalWarn = console.warn; console.warn = () => {};
  try{ res = await run({ slug:'my-store' }); }finally{ console.warn = originalWarn; }
  assert.equal(res.statusCode, 200, 'app shell still served when DB is down');
});

test('sitemap: single paginated RPC, canonical URLs, sitemap index past 45k', async () => {
  process.env.SUPABASE_ANON_KEY = 'anon';
  const sitemap = await import('../api/sitemap.js');
  const pages = [];
  const rows = await sitemap.collectRows(0, 2500, async (offset, limit) => {
    pages.push([offset, limit]);
    return Array.from({ length:Math.min(limit, Math.max(0, 2300 - offset)) }, (_, i) => ({ id:`id-${offset + i}`, slug:`s-${offset + i}` }));
  });
  assert.equal(rows.length, 2300);
  assert.deepEqual(pages, [[0,1000],[1000,1000],[2000,500]]);
  const xml = sitemap.renderUrlset([{ id:'a', slug:'Dup' }, { id:'b', slug:'dup' }, { id:'c', slug:'x', updated_at:'2026-01-02T00:00:00Z' }]);
  assert.equal((xml.match(/<url>/g) || []).length, 2, 'duplicate slugs collapsed');
  assert.match(xml, /<loc>https:\/\/biteboss\.dasaft\.com\/store\/x<\/loc><lastmod>2026-01-02T00:00:00\.000Z<\/lastmod>/);
  assert.match(sitemap.renderIndex(2), /sitemap\.xml\?page=2/);

  const calls = [];
  const { default:handler } = sitemap;
  const res = mockRes();
  await withFetch(async (url, options = {}) => {
    calls.push(String(url));
    if(options.method === 'HEAD') return new Response(null, { status:206, headers:{ 'content-range':'0-0/2' } });
    return jsonResponse(200, [{ id:'a', slug:'a' }, { id:'b', slug:'b' }]);
  }, () => handler({ query:{} }, res));
  assert.equal(res.statusCode, 200);
  assert.equal(calls.filter(u => u.includes('biteboss_store_seo_settings')).length, 0, 'no per-store SEO request');
  assert.equal(calls.filter(u => u.includes('biteboss_sitemap_stores_v8289')).length, 1);
});

// ---------------------------------------------------------------------------
// 5. Security: SRI, CSP, links, admin photo bug
// ---------------------------------------------------------------------------
test('external scripts are version-pinned with SRI', () => {
  const bootstrap = read('bootstrap.js');
  const urls = [...bootstrap.matchAll(/url:"(https:[^"]+)", integrity:"(sha384-[^"]+)"/g)];
  assert.equal(urls.length, 5);
  for(const [, url] of urls) assert.match(url, /@\d+\.\d+\.\d+\//, `${url} pinned`);
  for(const file of ['admin.html','store-admin.html','index.html','privacy-policy.html','support.html']){
    const html = read(file);
    for(const tag of html.match(/<script[^>]*src="https:[^"]+"[^>]*>/g) || []){
      assert.match(tag, /@\d+\.\d+\.\d+\//, `${file}: ${tag}`);
      assert.match(tag, /integrity="sha384-/, `${file}: ${tag}`);
      assert.match(tag, /crossorigin="anonymous"/, `${file}: ${tag}`);
    }
  }
});

test('SRI hashes match the npm packages pinned in package-lock.json', { skip:!existsSync(new URL('../node_modules/leaflet/package.json', import.meta.url)) && 'node_modules not installed' }, () => {
  const bootstrap = read('bootstrap.js');
  const files = {
    'supabase.js':'node_modules/@supabase/supabase-js/dist/umd/supabase.js',
    'html5-qrcode.min.js':'node_modules/html5-qrcode/html5-qrcode.min.js',
    'qrcode.min.js':'node_modules/qrcodejs/qrcode.min.js',
    'leaflet.js':'node_modules/leaflet/dist/leaflet.js',
    'leaflet.css':'node_modules/leaflet/dist/leaflet.css'
  };
  for(const [, name, integrity] of bootstrap.matchAll(/url:"https:\/\/[^"]+\/([^"/]+)", integrity:"(sha384-[^"]+)"/g)){
    const bytes = readFileSync(new URL(`../${files[name]}`, import.meta.url));
    assert.equal(`sha384-${createHash('sha384').update(bytes).digest('base64')}`, integrity, name);
  }
  const lock = JSON.parse(read('package-lock.json'));
  assert.equal(lock.packages['node_modules/@supabase/supabase-js'].version, '2.119.2');
  assert.match(bootstrap, /supabase-js@2\.119\.2/);
  // Admin pages and the web app load the committed same-origin copies with the
  // same pinned hashes (1.0.2); the copies must be byte-identical to npm.
  const supabaseSri = bootstrap.match(/supabase-js@2\.119\.2[^"]*", integrity:"(sha384-[^"]+)"/)[1];
  for(const page of ['admin.html','store-admin.html']){
    assert.match(read(page), new RegExp(`<script src="/vendor/supabase\\.js\\?v=[0-9.]+" integrity="${supabaseSri.replace(/[+/]/g, c => '\\' + c)}" crossorigin="anonymous"></script>`), page);
  }
  for(const [name, src] of Object.entries(files)){
    const upstream = readFileSync(new URL(`../${src}`, import.meta.url));
    const suffix = Buffer.from('\n//# sourceMappingURL=leaflet.js.map');
    if(name === 'leaflet.js') assert.ok(upstream.subarray(-suffix.length).equals(suffix));
    const expected = name === 'leaflet.js' ? upstream.subarray(0,-suffix.length) : upstream;
    assert.deepEqual(readFileSync(new URL(`../vendor/${name}`, import.meta.url)), expected, `vendor/${name}`);
  }
});

test('CSP restricts scripts without unsafe-inline and no inline scripts remain', () => {
  const vercel = JSON.parse(read('vercel.json'));
  const csp = vercel.headers[0].headers.find(h => h.key === 'Content-Security-Policy').value;
  const scriptSrc = csp.split(';').map(s => s.trim()).find(s => s.startsWith('script-src'));
  assert.equal(scriptSrc, "script-src 'self' https://cdn.jsdelivr.net https://unpkg.com https://dapi.kakao.com https://t1.kakaocdn.net");
  for(const directive of ["frame-ancestors 'none'","object-src 'none'","base-uri 'self'","default-src 'self'"]) assert.ok(csp.includes(directive), directive);
  assert.match(csp, /connect-src[^;]*https:\/\/gxwdnnrrtjvrphxpeiuq\.supabase\.co[^;]*wss:\/\/gxwdnnrrtjvrphxpeiuq\.supabase\.co/);
  assert.match(csp, /frame-src https:\/\/www\.youtube-nocookie\.com https:\/\/www\.youtube\.com/);
  for(const file of ['index.html','admin.html','store-admin.html','privacy-policy.html','support.html']){
    const html = read(file);
    assert.doesNotMatch(html, /<script(?![^>]*\bsrc=)[^>]*>/i, `${file} inline script`);
    assert.doesNotMatch(html, /\son[a-z]+="/i, `${file} inline handler`);
  }
});

test('partner request evidence links and admin store links are http(s) only', () => {
  const partner = blockBetween(admin, 'function renderPartnerRequests', 'function reviewPartnerRequest');
  assert.doesNotMatch(partner, /href="\$\{escapeAttr\(row\.(website_url|sns_url)\)\}"/);
  assert.match(partner, /safeHttpUrl\(row\.website_url\)/);
  const helper = blockBetween(admin, '  function safeHttpUrl(value){', '  function escapeHtml(value)');
  const { safeHttpUrl } = new Function(`${helper}\nreturn { safeHttpUrl };`)();
  assert.equal(safeHttpUrl('javascript:alert(1)'), '');
  assert.equal(safeHttpUrl('https://ok.example/a'), 'https://ok.example/a');
});

test('admin store photo upload no longer references undefined variables', () => {
  const block = blockBetween(admin, 'async function addAdminStorePhoto', 'function renderAdminMenu');
  assert.match(block, /p_image_url:imageUrl,/);
  assert.match(block, /p_storage_path:storagePath \|\| null,/);
  const del = blockBetween(admin, "$$('[data-admin-delete-photo]')", 'async function addAdminStorePhoto');
  assert.ok(del.indexOf('biteboss_admin_delete_photo') < del.indexOf('.remove([path])'), 'DB delete before file delete');
});

test('relative page links resolve from the site root on nested web routes', () => {
  const block = blockBetween(runtime, '    function appPageHref(path){', '    async function ensureRuntimeDependency');
  const make = native => new Function('window', `${block}\nreturn appPageHref;`)({ Capacitor:native ? { isNativePlatform:() => true } : undefined });
  assert.equal(make(false)('./privacy-policy.html?return=profile'), '/privacy-policy.html?return=profile');
  assert.equal(make(false)('./store-admin.html'), '/store-admin.html');
  assert.equal(make(true)('./store-admin.html'), './store-admin.html');
  assert.equal(make(false)('https://x.example/a'), 'https://x.example/a');
});

// ---------------------------------------------------------------------------
// 6. Service worker
// ---------------------------------------------------------------------------
function loadServiceWorker({ fetchImpl, failUrls = [] } = {}){
  const listeners = {};
  const stores = new Map();
  const makeCache = name => {
    if(!stores.has(name)) stores.set(name, new Map());
    const map = stores.get(name);
    return {
      async addAll(requests){
        for(const req of requests){
          const url = typeof req === 'string' ? req : req.url;
          if(failUrls.some(f => url.includes(f))) throw new TypeError(`addAll failed ${url}`);
          map.set(new URL(url, 'https://biteboss.dasaft.com/').href, new Response(`body:${url}`, { headers:{ 'content-type':'text/plain' } }));
        }
      },
      async put(req, res){ map.set(new URL(typeof req === 'string' ? req : req.url, 'https://biteboss.dasaft.com/').href, res); },
      async match(req){ const hit = map.get(new URL(typeof req === 'string' ? req : req.url, 'https://biteboss.dasaft.com/').href); return hit ? hit.clone() : undefined; }
    };
  };
  const caches = {
    async open(name){ return makeCache(name); },
    async delete(name){ return stores.delete(name); },
    async keys(){ return [...stores.keys()]; },
    async match(req, options = {}){
      const names = options.cacheName ? [options.cacheName] : [...stores.keys()];
      for(const name of names){ if(!stores.has(name)) continue; const hit = await makeCache(name).match(req); if(hit) return hit; }
      return undefined;
    }
  };
  const self = {
    location:new URL('https://biteboss.dasaft.com/service-worker.js'),
    addEventListener:(type, fn) => { listeners[type] = fn; },
    skipWaiting:async () => { self.skipped = true; },
    clients:{ claim:async () => {} }
  };
  // Browsers resolve relative Request URLs against the worker location.
  class ScopedRequest extends Request{
    constructor(input, init){ super(typeof input === 'string' ? new URL(input, self.location).href : input, init); }
  }
  new Function('self', 'caches', 'fetch', 'Response', 'Request', 'URL', read('service-worker.js'))(self, caches, fetchImpl || (async () => new Response('net')), Response, ScopedRequest, URL);
  return { listeners, stores, self, caches };
}

async function dispatchFetch(sw, url, { mode = 'no-cors', destination = '' } = {}){
  let responded;
  const event = { request:{ url, method:'GET', mode, destination }, respondWith(p){ responded = p; } };
  sw.listeners.fetch(event);
  return responded ? await responded : undefined;
}

test('service worker: failed install keeps the previous cache and does not activate', async () => {
  const sw = loadServiceWorker({ failUrls:['vendor/supabase.js'] });
  sw.stores.set('biteboss-vprevious', new Map([['https://biteboss.dasaft.com/index.html?v=previous', new Response('old')]]));
  let installPromise;
  sw.listeners.install({ waitUntil(p){ installPromise = p; } });
  await assert.rejects(installPromise);
  assert.ok(!sw.stores.has(`biteboss-v${BUILD}`), 'incomplete new cache removed');
  assert.ok(sw.stores.has('biteboss-vprevious'), 'previous cache preserved');
  assert.ok(!sw.self.skipped, 'skipWaiting not called');
});

test('service worker: JS/CSS requests never receive HTML; offline fallback is exact-match only', async () => {
  let mode = 'html';
  const sw = loadServiceWorker({ fetchImpl:async () => {
    if(mode === 'offline') throw new TypeError('offline');
    return new Response('<!doctype html>', { status:200, headers:{ 'content-type':'text/html' } });
  } });
  let installPromise;
  sw.listeners.install({ waitUntil(p){ installPromise = p; } });
  await installPromise;

  // Network answers HTML for a script -> the cached script is used instead.
  const script = await dispatchFetch(sw, `https://biteboss.dasaft.com/app.js?v=${BUILD}`, { destination:'script' });
  assert.match(await script.text(), /^body:/);
  assert.equal(await (await sw.caches.match(`https://biteboss.dasaft.com/app.js?v=${BUILD}`)).text().then(t => t.startsWith('body:')), true, 'HTML not written into the script cache');

  const unknown = await dispatchFetch(sw, 'https://biteboss.dasaft.com/unknown.js?v=1', { destination:'script' });
  assert.equal(unknown.type, 'error', 'HTML for an uncached script becomes a network error');

  mode = 'offline';
  const offlineScript = await dispatchFetch(sw, `https://biteboss.dasaft.com/missing.js?v=${BUILD}`, { destination:'script' });
  assert.equal(offlineScript.type, 'error', 'no index.html fallback for scripts');
  const offlineNav = await dispatchFetch(sw, 'https://biteboss.dasaft.com/store/x', { mode:'navigate', destination:'document' });
  assert.match(await offlineNav.text(), new RegExp(`index\\.html\\?v=${escapeRe(BUILD)}$`));
  assert.equal(await dispatchFetch(sw, 'https://biteboss.dasaft.com/api/nearby-stores'), undefined, 'API never intercepted');
});

test('page reloads once when a new build takes control (no mixed versions)', () => {
  const block = blockBetween(app, '  function registerServiceWorker(){', '  init().catch(fatalError);');
  assert.match(block, /const hadController = Boolean\(navigator\.serviceWorker\.controller\);/);
  assert.match(block, /addEventListener\("controllerchange"/);
  assert.match(block, /if\(!hadController \|\| reloadScheduled\) return;/);
});

// ---------------------------------------------------------------------------
// 7. Build reproducibility / versions
// ---------------------------------------------------------------------------
test('package.json declares dependencies, scripts and a lockfile', () => {
  const pkg = JSON.parse(read('package.json'));
  assert.equal(pkg.version, BUILD);
  const lock = JSON.parse(read('package-lock.json'));
  assert.equal(lock.version, pkg.version);
  assert.equal(lock.packages[''].version, pkg.version);
  for(const dep of ['@supabase/supabase-js','html5-qrcode','leaflet','qrcodejs','@capacitor/core']) assert.ok(pkg.dependencies[dep], dep);
  for(const dep of Object.values(pkg.dependencies)) assert.match(dep, /^\d+\.\d+\.\d+$/, 'exact versions');
  for(const script of ['test','check','vendor','sync:web','build:native','prepare:ios','preflight','audit:release']) assert.ok(pkg.scripts[script], script);
  assert.ok(existsSync(new URL('../package-lock.json', import.meta.url)));
  const sync = read('scripts/sync-web.mjs');
  assert.match(sync, /"legal-page\.js"/);
  assert.match(read('scripts/vendor.mjs'), /Integrity mismatch/);
});

test('every build marker equals the index.html build', () => {
  assert.match(BUILD, /^\d+\.\d+\.\d+$/, 'index.html declares the build');
  for(const file of ['index.html','admin.html','store-admin.html','privacy-policy.html','support.html']){
    const versions = [...read(file).matchAll(/(?:href|src)="(?!https?:)[^"]*?\?v=([^"&]+)"/g)].map(m => m[1]);
    assert.ok(versions.length > 0, `${file} has versioned first-party assets`);
    for(const version of versions) assert.equal(version, BUILD, file);
  }
  assert.equal(read('service-worker.js').match(/const BUILD = "([^"]+)"/)?.[1], BUILD, 'service worker');
  assert.equal(read('bootstrap.js').match(/\|\| "([^"]+)";/)?.[1], BUILD, 'bootstrap fallback');
  assert.equal(app.match(/const BITEBOSS_BUILD = "([^"]+)"/)?.[1], BUILD, 'app.js');
  assert.equal(admin.match(/biteboss-admin-web\/([0-9.]+)/)?.[1], BUILD, 'admin x-client-info');
  assert.equal(storeAdmin.match(/biteboss-store-admin-web\/([0-9.]+)/)?.[1], BUILD, 'store admin x-client-info');
});

test('removed files are not referenced anywhere', () => {
  for(const file of ['index.html','admin.html','store-admin.html','bootstrap.js','service-worker.js','scripts/sync-web.mjs','scripts/preflight.mjs','vercel.json','package.json']){
    const text = read(file);
    assert.doesNotMatch(text, /ui-helpers\.js|store-page\.js|api\/store-page|capacitor\.config\.ts/, file);
  }
});

test('82.89 migration SQL is additive and data-preserving', () => {
  const sql = read('sql/biteboss-82.89-stabilization.sql').replace(/^\s*--.*$/gm, '');
  assert.doesNotMatch(sql, /\bdrop\s+table\b|\btruncate\b|\bdelete\s+from\s+public\.biteboss_(stores|menu_items|claims)/i);
  assert.match(sql, /^begin;/m);
  assert.match(sql, /^commit;/m);
  for(const fn of ['biteboss_import_cell_acquire_v8289','biteboss_api_rate_check_v8289','biteboss_store_delete_photo_v8289','biteboss_store_add_menu_item_v8289','biteboss_sitemap_stores_v8289']) assert.match(sql, new RegExp(fn));
  assert.match(sql, /grant execute on function public\.biteboss_api_rate_check_v8289\(jsonb\) to service_role;/);
});

test('82.90 migration SQL keeps 82.89 signatures and serializes store media, menu and ad writes', () => {
  const raw = read('sql/biteboss-82.90-stabilization.sql');
  const sql = raw.replace(/^\s*--.*$/gm, '');
  assert.match(raw, /apply AFTER 82\.89/i);
  assert.match(sql, /^begin;/m);
  assert.match(sql, /^commit;/m);
  assert.doesNotMatch(sql, /\bdrop\s+(table|function|trigger)\b|\btruncate\b|\balter\s+table\b|\brevoke\b|\bgrant\b/i, 'only function bodies change');
  const fn = name => {
    const start = sql.indexOf(`create or replace function public.${name}(`);
    assert.ok(start >= 0, `${name} defined`);
    const end = sql.indexOf('$$;', sql.indexOf('as $$', start));
    return sql.slice(start, end);
  };
  const signatures = {
    biteboss_store_delete_photo_v8289:'(p_photo_id text)',
    biteboss_store_add_photo_v8289:'(\n  p_store_id text,\n  p_image_url text,\n  p_storage_path text\n)',
    biteboss_store_add_menu_item_v8289:'(\n  p_store_id text,\n  p_name text,\n  p_price numeric,\n  p_description text,\n  p_is_signature boolean\n)'
  };
  const base = read('sql/biteboss-82.89-stabilization.sql');
  for(const [name, args] of Object.entries(signatures)){
    assert.ok(base.includes(`public.${name}${args}`), `${name} signature exists in 82.89`);
    assert.ok(sql.includes(`public.${name}${args}`), `${name} signature unchanged in 82.90`);
    const body = fn(name);
    assert.match(body, /security invoker/, `${name} stays SECURITY INVOKER (RLS applies)`);
    assert.match(body, /pg_advisory_xact_lock\(pg_catalog\.hashtextextended\('biteboss:store-(media|menu):' \|\| v_store_id::text, 0\)\)/, `${name} locks per store`);
  }
  const addPhoto = fn('biteboss_store_add_photo_v8289');
  assert.ok(addPhoto.indexOf('pg_advisory_xact_lock') < addPhoto.lastIndexOf('select s.photo_url into v_cover'), 'cover re-read after the lock');
  const guard = fn('biteboss_ad_creative_events_guard_v8289');
  assert.match(guard, /security definer/);
  assert.match(guard, /pg_advisory_xact_lock\(pg_catalog\.hashtextextended\('biteboss:ad-user:' \|\| v_uid::text, 0\)\)/);
  assert.ok(guard.indexOf('pg_advisory_xact_lock') < guard.indexOf('select count(*)'), 'lock taken before the cap checks');
  for(const cap of [/when 'impression' then 30 when 'click' then 10 else 5/, />= 120/, /event_type = 'impression'/, /interval '7 days'/]) assert.match(guard, cap);
});
