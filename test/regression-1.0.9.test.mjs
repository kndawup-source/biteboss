import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import vm from 'node:vm';
const read = path => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const exists = path => existsSync(new URL(`../${path}`, import.meta.url));

function layout(app){
  const context = {}; context.window = context;
  if(app) context.ADMIN_APP = app; else vm.runInNewContext(read('admin-app.config.js'), context);
  vm.runInNewContext(read('admin-layout.js'), context);
  return context.AdminLayout;
}

test('admin layout: every BiteBoss menu item has a page and every page has a menu item', () => {
  const pages = Object.values(layout().groups).flat();
  const sections = [...read('admin.html').matchAll(/<section class="admin-page[^"]*" id="admin-([a-z-]+)"/g)].map(m => m[1]);
  assert.deepEqual([...pages].sort(), [...sections].sort());
});

test('admin layout: common menus keep one order; app menus sit before settings', () => {
  assert.deepEqual(Object.keys(layout().groups), ['overview', 'members', 'content', 'stores', 'game', 'ads', 'settings']);
  const other = layout({ name:'다른 앱', common:{ comments:false }, modules:[{ id:'records', label:'기록', pages:[{ id:'runs', label:'달리기' }] }] });
  assert.deepEqual(Object.keys(other.groups), ['overview', 'members', 'content', 'records', 'settings']);
  assert.deepEqual([...other.groups.content], ['news']);
  assert.throws(() => layout({ name:'x', modules:[{ id:'a', pages:[{ id:'users', label:'중복' }] }] }), /ADMIN_PAGE_DUPLICATED/);
});

test('admin brand: company values are checked before saving', () => {
  const context = {}; context.window = context;
  vm.runInNewContext(read('admin-brand.js'), context);
  const check = context.AdminBrand.validateCompany;
  assert.equal(check({}), ''); assert.equal(check({ email:'a@b.co', business_number:'123-45-67890' }), '');
  assert.match(check({ email:'abc' }), /메일/); assert.match(check({ business_number:'12' }), /10자리/);
});

test('brand api: serves only this bucket, falls back safely, exposes only listed fields', async () => {
  process.env.SUPABASE_URL = 'https://p.supabase.co'; process.env.SUPABASE_SERVICE_ROLE_KEY = 'sb_secret_x';
  const require = createRequire(import.meta.url), id = require.resolve('../api/brand.js');
  delete require.cache[id];
  const handler = require(id), original = globalThis.fetch;
  let brand = {}, fetched = [];
  globalThis.fetch = async url => {
    fetched.push(String(url));
    if(String(url).includes('/rest/v1/')) return brand === null ? new Response('', { status:500 }) : Response.json([{ value:brand }]);
    return new Response(new Uint8Array([1, 2]), { headers:{ 'content-type':'image/png' } });
  };
  const call = async file => { const res = { headers:{}, setHeader(k, v){ this.headers[k] = v; }, status(c){ this.code = c; return this; }, send(b){ this.body = b; return this; }, redirect(c, to){ this.code = c; this.to = to; return this; } }; await handler({ method:'GET', query:{ file } }, res); return res; };
  try{
    assert.equal((await call('icon-192.png')).to, '/icon-default-192.png');
    brand = { icon_192:'https://evil.example/x.png' }; fetched = [];
    assert.equal((await call('icon-192.png')).code, 302);
    assert.ok(!fetched.some(u => u.includes('evil')));
    brand = { icon_192:'https://p.supabase.co/storage/v1/object/public/biteboss-assets/public/brand/i.png', company:{ operator:'다사프트', secret:'no' } };
    const image = await call('icon-192.png');
    assert.equal(image.code, 200); assert.equal(image.headers['Content-Type'], 'image/png');
    const company = JSON.parse((await call('company.json')).body);
    assert.equal(company.operator, '다사프트'); assert.equal(company.secret, undefined);
    brand = null;
    assert.equal((await call('share.jpg')).code, 404); // 올린 이미지가 없으면 그림 없이
    assert.equal((await call('company.json')).code, 200);
    assert.equal((await call('constructor')).code, 404);
    assert.equal(JSON.parse((await call('manifest.webmanifest')).body).icons.length, 3);
  }finally{ globalThis.fetch = original; delete process.env.SUPABASE_URL; delete process.env.SUPABASE_SERVICE_ROLE_KEY; }
});

test('public site: no overclaiming text, no internal files, working fallbacks', () => {
  const html = read('index.html');
  assert.doesNotMatch(html, /ANTI-SPOOF|GPS LOCK|TIME REMAINING|LIVE \/ VERIFIED/);
  for(const file of ['404.html', 'terms.html', 'location-terms.html', 'partners.html', 'icon-default-192.png', 'icon-default-512.png']) assert.ok(exists(file), file);
  const vercel = JSON.parse(read('vercel.json'));
  const hidden = vercel.redirects.map(r => r.source);
  for(const path of ['/sql/:path*', '/test/:path*', '/README_SETUP.md', '/package.json']) assert.ok(hidden.includes(path), path);
  assert.ok(!hidden.some(p => p.startsWith('/api') || p.startsWith('/vendor/:')));
  for(const file of ['app.js', 'admin.js', 'store-admin.js']) assert.doesNotMatch(read(file).replace(/typeof confirm/g, ''), /[^.\w](?<!await )(confirm|prompt)\((?!message)/, file);
});

test("layout: every public page keeps the app column and Korean words never split", () => {
  const css = (f) => readFileSync(new URL(`../${f}`, import.meta.url), "utf8");
  for (const f of ["partners.css", "discover.css"]) assert.doesNotMatch(css(f), /960px/);
  assert.match(css("discover.css"), /min\(100%,680px\)/);
  assert.match(css("partners.html"), /legal-page-shell partner-shell/);
  assert.match(css("styles.css"), /body\{[^}]*word-break:keep-all;overflow-wrap:break-word/);
  assert.match(css("discover.css"), /word-break:keep-all/);
  assert.doesNotMatch(css("styles.css"), /font-size:\d+\.5px/);
});

test("store promo: partner store promotion precedes paid ads, failures fall back to ads", async () => {
  for (const scenario of [
    {partner:"partnered", rpc:async()=>({data:{format:"card",title:"t"}}), promo:true, ad:false},
    {partner:"partnered", rpc:async()=>({data:null}), promo:false, ad:true},
    {partner:"partnered", rpc:async()=>({error:{message:"missing"}}), promo:false, ad:true},
    {partner:"unclaimed", rpc:async()=>{ throw new Error("must not be called"); }, promo:false, ad:true}
  ]) {
    const nodes = {}; const node = id => nodes[id] ||= {hidden:true, classList:{add(c){ if(c==="hidden") nodes[id].hidden=true; }, remove(c){ if(c==="hidden") nodes[id].hidden=false; }}, removeAttribute(){}};
    const sb = {rpc:async(name)=> name==="biteboss_store_promo_public_v109" ? scenario.rpc() : {data:null}};
    const context = {console:{warn(){}}, setTimeout, clearTimeout, sb, sessionStorage:{setItem(){},getItem(){return null}}, BiteBossStorePromo:{fill:(_,p)=>Boolean(p.title)}};
    context.window = context; vm.runInNewContext(read('ads.js'), context);
    const bridge = {escapeAttr:value=>value, $:s=>Object.assign(node(s.slice(1)), {querySelector:()=>({addEventListener(){}})}), stores:[{id:"s",partnership_status:scenario.partner}], takeoverUi:{storeId:"s"}, adSessionKey:"k",
      config:{ad_public_campaigns:[{id:"c",is_active:true,placement:"takeover",store_list_image_url:"https://x/a.jpg"}]}};
    await context.BiteBossAds.createAds(bridge).renderTakeoverAd();
    assert.equal(!node("takeoverPromoSlot").hidden, scenario.promo);
    assert.equal(!node("takeoverFootAd").hidden, scenario.ad);
  }
});

test("news: the tab stays in the bottom menu without posts", () => {
  assert.match(read('index.html'), /data-tab="news"/);
  assert.doesNotMatch(read('app.js'), /syncNewsTab/);
});

test("error report: sends once per error, skips noise, never without a session", async () => {
  const handlers = {}; const sent = []; let session = {};
  const context = {addEventListener:(n,f)=>{ handlers[n]=f; }, location:{pathname:"/store/some-shop"}, navigator:{userAgent:"Mozilla/5.0 (iPhone) Safari/604"}, setTimeout:f=>f()};
  context.window = context; vm.runInNewContext(read('error-report.js'), context);
  const fire = message => handlers.error({message, filename:"https://x/app.js?v=1", lineno:7});
  fire("boom"); fire("boom"); fire("Script error."); fire("TypeError: Failed to fetch");
  handlers.error({message:"ext", filename:"chrome-extension://a/b.js"});
  context.BiteBossErrors.attach({auth:{getSession:async()=>({data:{session}})}, rpc:async(n,a)=>{ sent.push([n,a]); }}, "1.0.9");
  await new Promise(r => setImmediate(r));
  assert.equal(sent.length, 1);
  assert.equal(sent[0][1].p_page, "/store/"); assert.equal(sent[0][1].p_source, "app.js:7"); assert.equal(sent[0][1].p_device, "iPhone·iPad Safari");
  session = null; fire("later"); await new Promise(r => setTimeout(r, 5));
  assert.equal(sent.length, 1);
});

test("type: Korean font is served from the app and Korean labels are never spaced out", () => {
  for (const f of ['styles.css','discover.css']) assert.match(read(f), /font-ui-1\.woff2/);
  for (const f of ['font-ui-1.woff2','font-more-1.woff2','font-license.txt']) assert.ok(exists(f));
  assert.doesNotMatch(read('index.html'), /fonts\.googleapis/);
  const spaced = (read('styles.css').match(/[^{}]*\{[^{}]*letter-spacing:\.\d+em[^{}]*\}/g) || []).filter(r => !/benefit-pass-code|store-status-tag\.pro/.test(r));
  assert.deepEqual(spaced, []);
});

test("store hours: a store admin save keeps the break time set by the operator", () => {
  const source = read('store-admin.js');
  const start = source.indexOf('const STORE_DAY_KEYS'), end = source.indexOf('function applyStoreHoursForm');
  const context = {}; vm.runInNewContext(`${source.slice(start,end)};out={parseStoreHours,composeStoreHours};`.replace('const STORE','var STORE'), context);
  const value = "11:30 - 22:00|open24=0|closed=sat,sun|break=15:00-17:00";
  const hours = context.out.parseStoreHours(value);
  const fields = {hours_open:hours.open,hours_close:hours.close,break_start:hours.breakStart,break_end:hours.breakEnd};
  assert.equal(context.out.composeStoreHours({get:k=>fields[k]||"",getAll:()=>hours.closedDays}), value);
  assert.match(read('store-admin.html'), /name="break_start"/);
});

test("store sheet: a partner page never lists other stores; nearby uses distance", () => {
  const app = read('app.js');
  assert.match(app, /const nearbyHtml=isPartner \|\| managedByMe \? "" : nearbyStoresMarkup\(store\)/);
  const start = app.indexOf('  function nearbyStoresMarkup'), end = app.indexOf('  async function shareStoreDetail');
  const context = {stores:[{id:"a",name:"A",latitude:37.5,longitude:127,category:"cafe"},{id:"b",name:"<b>",latitude:37.501,longitude:127,category:"cafe"},{id:"far",name:"FAR",latitude:38,longitude:127},{id:"n",name:"NOCOORD",latitude:null,longitude:null}],
    haversineMeters:(a,b,c,d)=>Math.hypot((a-c)*111000,(b-d)*88000), escapeAttr:String, escapeHtml:s=>String(s).replace(/</g,"&lt;"), storeBossName:x=>x.current_boss_nickname||"", isMyBossStore:()=>false, bossMarkMarkup:()=>"", categoryLabel:()=>"카페", formatDistance:d=>`${d}m`};
  vm.runInNewContext(`${app.slice(start,end)};out=nearbyStoresMarkup(stores[0]);`, context);
  assert.match(context.out, /&lt;b>/); assert.doesNotMatch(context.out, /FAR|NOCOORD|data-nearby-store="a"/);
});

test("map view: filters split empty and occupied stores and combine nothing silently", () => {
  const context = {}; context.window = context; vm.runInNewContext(read('store-map-view.js'), context);
  const rows = [{id:1,category:"cafe"},{id:2,category:"restaurant",current_boss_nickname:"가"},{id:3,category:"cafe",current_boss_nickname:"No Boss",has_benefit:true}];
  const pick = id => rows.filter(context.BiteBossMapView.FILTERS.find(f => f.id === id).test).map(r => r.id).join();
  assert.equal(pick("all"), "1,2,3"); assert.equal(pick("empty"), "1,3"); assert.equal(pick("boss"), "2");
  assert.equal(pick("benefit"), "3");
});

test("maps: Kakao first with the bundled map as fallback, allowed by the CSP and cached with the shell", () => {
  const engine = read('map-engine.js'), csp = read('vercel.json');
  assert.match(read('app-config.js'), /kakaoMapKey: "[0-9a-f]{32}"/);
  assert.match(csp, /script-src [^;]*https:\/\/dapi\.kakao\.com https:\/\/t1\.kakaocdn\.net/);
  assert.match(engine, /return leafletMap\(el, options\)/);
  assert.match(engine, /KAKAO_TIMEOUT_MS/);
  for(const file of ['store-maps.js', 'store-map-view.js']) assert.doesNotMatch(read(file), /\bL\.(map|marker|tileLayer)/, file);
  assert.match(read('service-worker.js'), /map-engine\.js/);
  assert.ok(read('index.html').indexOf('/map-engine.js') < read('index.html').indexOf('/store-map-view.js'));
});

test("member PIN checks accept six digits everywhere and login safety is wired", async () => {
  const { readFileSync } = await import("node:fs");
  const read = file => readFileSync(new URL(`../${file}`, import.meta.url), "utf8");
  const app = read("app.js"), sql = read("sql/biteboss-1.0.9-member-safety.sql");
  assert.doesNotMatch(app, /\/\^\\\\d\{6\}/);
  assert.ok(app.indexOf('p_username:playerSession.username') < app.indexOf('await removeAvatarBeforeAccountDelete()'));
  for(const name of ["biteboss_member_change_pin_v110", "biteboss_user_block_v110", "biteboss_user_blocks_v110"]){
    assert.ok(app.includes(name) && sql.includes(`grant execute on function public.${name}(`), name);
  }
  assert.ok(sql.includes("revoke all on table public.biteboss_login_attempts_v110, public.biteboss_user_blocks_v110"));
});

test("importer recognises a shop that is already registered under a map-style name", async () => {
  const { createRequire } = await import("node:module");
  const source = (await import("node:fs")).readFileSync(new URL("../api/nearby-stores.js", import.meta.url), "utf8");
  const mod = { exports:{} };
  new Function("module", "exports", "require", "process", source)(mod, mod.exports, createRequire(import.meta.url), { env:{} });
  const { storeMatchScore:score } = mod.exports.__test;
  const old = { provider:"kakao", provider_place_id:"1", latitude:37.68, longitude:126.78, address:"경기 고양시 일산동구 중산로 123" };
  const row = { latitude:37.6806, longitude:126.7806, address:"경기 고양시 일산동구 중산로 123" };
  assert.notEqual(score({ ...row, name:"메가엠지씨커피일산중산 마을점" }, { ...old, name:"메가MGC커피 일산중산마을점" }), null);
  assert.notEqual(score({ ...row, latitude:37.6815, name:"경복궁개성손만두 일산점", address:"경기 고양시 일산서구 다른로 5" }, { ...old, name:"경복궁개성손만두 일산점" }), null, "same name, 170 m apart");
  assert.notEqual(score({ ...row, name:"월넛츠" }, { ...old, name:"월넛츠 중산점" }), null);
  assert.equal(score({ ...row, name:"은하수식당" }, { ...old, name:"바다횟집" }), null);
  assert.equal(score({ ...row, latitude:37.70, name:"투다리" }, { ...old, name:"투다리" }), null, "2 km apart is another branch");
});

test("store sheet reads its boss from the game board, not from the detail row", async () => {
  const app = (await import("node:fs")).readFileSync(new URL("../app.js", import.meta.url), "utf8");
  const strip = app.slice(app.indexOf('<div class="boss-strip'), app.indexOf("</header>", app.indexOf('<div class="boss-strip')));
  assert.match(strip, /bossMarkMarkup\(seat\)/);
  assert.doesNotMatch(strip, /storeBossName\(store\)|isMyBossStore\(store\)/);
  assert.match(app, /arena\.ok \? arena\.current_boss_nickname/);
});

test("no leftovers of the previous design", async () => {
  const { readFileSync } = await import("node:fs");
  const read = file => readFileSync(new URL(`../${file}`, import.meta.url), "utf8");
  const code = ["app.js", "game-capture.js", "store-discovery.js", "store-map-view.js", "store-maps.js", "ranking.js", "index.html"].map(read).join("\n");
  assert.doesNotMatch(code, /occupiedStoreAvatarMarkup|occupied-store-half|Found your organization|Founding cooldown|RETAKE<|\? "ON" : "OFF"/i);
  assert.doesNotMatch(code, /[\u{1F300}-\u{1FAFF}]/u);
  assert.doesNotMatch(read("styles.css"), /#e9e9e7|#ededeb|#deded8|occupied-store-half/i);
  assert.match(read("game-capture.js"), /bridge\.bossMarkMarkup\)\(store\)/);
});

test("benefit pass shares the light tone and shrinks its time bar", async () => {
  const { readFileSync } = await import("node:fs");
  const read = file => readFileSync(new URL(`../${file}`, import.meta.url), "utf8");
  assert.match(read("styles.css"), /\.benefit-pass-screen\{overflow-y:auto;background:#fff/);
  assert.doesNotMatch(read("styles.css"), /\.benefit-pass-screen[^{}]*\{[^}]*background:#0/);
  assert.match(read("index.html"), /id="benefitPassBar"/);
  assert.match(read("app.js"), /scaleX\(\$\{Math\.min\(1, remaining\/fullTime\)/);
});

test("benefit screen shows only the store's own promotion and clears it on close", async () => {
  const { readFileSync } = await import("node:fs");
  const read = file => readFileSync(new URL(`../${file}`, import.meta.url), "utf8");
  const ads = read("ads.js"), app = read("app.js");
  const body = ads.slice(ads.indexOf("async function renderBenefitPromo"), ads.indexOf("async function renderTakeoverAd"));
  assert.match(body, /seq!==benefitPromoSeq/);
  assert.doesNotMatch(body, /campaign/i);
  const close = app.slice(app.indexOf("function closeBenefitPassScreen"), app.indexOf("function benefitPassToken"));
  assert.match(close, /hideBenefitPromo\(\)/);
});

test("1.0.27: game scores, crew war and inquiries stay outside the capture", () => {
  const read27 = name => readFileSync(new URL(`../${name}`, import.meta.url), "utf8");
  const sql = read27("sql/biteboss-1.0.27-growth.sql");
  // Supabase refuses updates and deletes without a condition when the app calls them.
  const code = sql.replace(/--[^\n]*/g, "");
  for(const [statement] of code.matchAll(/(?:^|\s)(?:update public\.\w+ set|delete from public\.)[^;]*;/gi)) assert.match(statement, /\bwhere\b/i, statement);
  const old = read27("sql/biteboss-1.0.23-sheriff-npc.sql").replace(/--[^\n]*/g, "");
  for(const [statement] of old.matchAll(/(?:^|\s)(?:update public\.\w+ set|delete from public\.)[^;]*;/gi)) assert.match(statement, /\bwhere\b/i, statement);
  assert.match(read27("game-capture.js"), /saveWaitGameScore[\s\S]{0,400}catch\{\}/);
  assert.match(read27("store-admin.html"), /store-qr-print\.js/);
});

test("partner page: the static page matches the default copy and saved copy is safe", () => {
  const context = {}; context.window = context;
  vm.runInNewContext(read('partner-page.js'), context);
  const { html, normalize } = context.BiteBossPartnerPage;
  assert.ok(read('partners.html').includes(html(normalize(null))));
  const page = normalize({ title:'<b>가</b>', cta:'', show:{ faq:false }, steps:[{ icon:'constructor', title:'' }], rows:[{ label:'하나', partner:true }, { label:' ' }], faq:[{ q:'질문' }] });
  assert.equal(page.cta, '제휴 문의');
  assert.equal(page.steps[0].icon, 'qr');
  assert.equal(page.rows.length, 1);
  assert.equal(page.rows[0].pro, false);
  assert.match(html(page), /&lt;b&gt;가&lt;\/b&gt;/);
  assert.doesNotMatch(html(page), /support-faq/);
});

test("partner page: the challenge and boss marks are the app's own", () => {
  const app = read('app.js'), page = read('partner-page.js');
  const shape = (source, pattern) => source.match(pattern)[1].match(/ d="([^"]+)"/)[1];
  assert.equal(shape(page, /swords:\["[^"]+", '([^']+)'/), shape(app, /swords:'([^']+)'/));
  assert.equal(shape(page, /crown:\["[^"]+", '([^']+)'/), shape(app, /CROWN_SVG = '([^']+)'/));
});

test("store report: advice needs enough records and names the right day", () => {
  const context = {}; context.window = context;
  vm.runInNewContext(read('store-report.js'), context);
  const { advise } = context.BiteBossStoreReport;
  const setup = { offers:1, photos:5, menu:3, hours:true };
  const daily = Array.from({ length:28 }, (_, at) => ({ day:`2026-06-${String(at + 1).padStart(2, '0')}`, visits:at % 7 === 1 ? 0 : 3 }));
  const hours = Array(24).fill(0); hours[13] = 72;
  const around = Array(24).fill(0); around[19] = 200;
  const tips = advise({ report:{ current:{ visits:72 }, daily, hours, around_hours:around }, views:{ account_days:100 }, setup });
  assert.deepEqual(Array.from(tips, tip => tip.title), ['화요일 방문 최저', '근처는 오후 7시, 방문은 오후 1시 최다']);
  assert.equal(tips[1].action, '저녁 혜택');
  assert.equal(advise({ report:{ current:{ visits:3 }, daily, hours, around_hours:around }, views:null, setup }).length, 0);
});
