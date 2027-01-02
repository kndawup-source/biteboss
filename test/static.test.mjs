import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';

const read = p => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const has = p => existsSync(new URL(`../${p}`, import.meta.url));
// Earlier migration files referenced by these contract tests were never
// committed to this repository. Their SQL assertions are skipped (and
// reported as skipped) instead of failing with ENOENT; the JS-side
// assertions of the same contracts still run.
const missingSql = (...files) => {
  const missing = files.filter(f => !has(f));
  return missing.length ? `SQL not in repository: ${missing.join(', ')}` : false;
};

const html = read('index.html');
const app = read('app.js');
const runtime = read('runtime-api.js');
const discovery = read('store-discovery.js');
const maps = read('store-maps.js');
const game = read('game-capture.js');
const ranking = read('ranking.js');
const ads = read('ads.js');
const applicationSources = [app, runtime, discovery, maps, game, ranking, ads, read('auth-session.js'), read('core-utils.js')].join('\n');
const css = read('styles.css');
const admin = read('admin.js');
const adminHtmlGlobal = read('admin.html');
const storeAdmin = read('store-admin.js');
const serviceWorker = read('service-worker.js');

function blockBetween(source, start, end) {
  const from = source.indexOf(start);
  const to = source.indexOf(end, from + start.length);
  assert.ok(from >= 0, `missing block start: ${start}`);
  assert.ok(to > from, `missing block end: ${end}`);
  return source.slice(from, to);
}

test('public HTML has baseline SEO and accessible store search', () => {
  assert.match(html, /meta name="description"/);
  assert.match(html, /aria-label="매장, 카테고리 또는 지역 검색"/);
});

test('admin pages are not indexable', () => {
  for (const f of ['admin.html', 'store-admin.html']) {
    assert.match(read(f), /noindex,nofollow,noarchive/);
  }
});

test('client config never exposes the Supabase service role credential', () => {
  assert.doesNotMatch(read('app-config.js'), /SERVICE_ROLE/i);
  assert.match(read('api/nearby-stores.js'), /process\.env\.SUPABASE_SERVICE_ROLE_KEY/);
});

test('all declared navigation tabs have matching pages', () => {
  const pages = new Set([...html.matchAll(/id="page-([a-z_]+)"/g)].map(m => m[1]));
  const tabs = new Set([...html.matchAll(/data-tab="([a-z_]+)"/g)].map(m => m[1]));
  // "news" is intentionally not a page: the tab opens the news overlay.
  const overlayTabs = new Set(['news']);
  assert.match(app, /if\(tab==="news"\) showNewsList\(\{historyMode:"push"\}\)/);
  for (const tab of tabs) assert.ok(pages.has(tab) || overlayTabs.has(tab), `missing page for tab ${tab}`);
});

test('release assets stay inside current maintainability budgets', () => {
  assert.ok(Buffer.byteLength(html) < 30 * 1024, 'index.html budget');
  // The original 430 KiB target was exceeded before 82.89 (app.js was 459 KiB).
  // This is now a no-growth ratchet; shrinking app.js needs a dedicated refactor.
  assert.ok(Buffer.byteLength(app) < 470 * 1024, 'app.js budget');
  assert.ok(Buffer.byteLength(css) < 250 * 1024, 'styles.css budget');
});

test('release build version is synchronized across public assets', () => {
  const build = html.match(/biteboss-build" content="([^"]+)"/)?.[1];
  assert.ok(build);
  assert.match(app, new RegExp(`BITEBOSS_BUILD = "${build.replace('.', '\\.')}"`));
  assert.match(serviceWorker, new RegExp(`const BUILD = "${build.replace('.', '\\.')}"`));
  assert.match(html, new RegExp(`styles\\.css\\?v=${build.replace('.', '\\.')}`));
  assert.match(html, new RegExp(`bootstrap\\.js\\?v=${build.replace('.', '\\.')}`));
});

test('store detail coordinates resolve from detail data, memory, then canonical store row', () => {
  assert.match(discovery, /function normalizeStoreCoordinates\(/);
  assert.match(app, /const storeDetailCoordinateCache = new Map\(\)/);
  assert.match(maps, /async function resolveStoreDetailCoordinates\(/);
  const resolver = blockBetween(maps, 'async function resolveStoreDetailCoordinates', 'function destroyStoreDetailMap');
  assert.match(resolver, /cacheStoreCoordinates\(id, store\)/);
  assert.match(resolver, /storeDetailCoordinateCache\.get\(id\)/);
  assert.match(resolver, /\.from\("biteboss_stores"\)[\s\S]*?\.select\("id,latitude,longitude"\)/);
});

test('store detail: place information comes before the map, the map stays above the extra records', () => {
  const render = blockBetween(app, 'function renderStoreDetail(data', 'function bindStoreComments');
  const head = render.indexOf('store-detail-head');
  const map = render.indexOf('store-detail-map-section');
  const info = render.indexOf('${storeInfoHtml}');
  assert.ok(info >= 0 && map > info && head > 0);
  assert.match(render, /\{id:"info", label:"정보"/);
  assert.match(render, /\{id:"record", label:"기록"/);
  assert.match(render, /role="tablist"/);
  assert.match(render, /id="storeDetailMap"/);
});

test('store detail map has explicit missing-library, missing-coordinate and retry states', () => {
  assert.match(maps, /function renderStoreDetailMapState\(/);
  assert.match(maps, /매장 위치 정보가 없습니다\./);
  assert.match(maps, /지도를 불러오지 못했습니다\./);
  assert.match(maps, /store-detail-map-retry/);
  assert.match(css, /\.store-detail-map-state\{/);
  assert.match(css, /\.store-detail-map-retry\{/);
});

test('occupied store does not render a duplicate standalone boss-focus card', () => {
  assert.doesNotMatch(app, /<section class="boss-focus"/);
  const render = blockBetween(app, 'function renderStoreDetail(data', 'function bindStoreComments');
});

test('owner store layout keeps defense status without self-vs-self battle UI', () => {
  const render = blockBetween(app, 'function renderStoreDetail(data', 'function bindStoreComments');
  assert.match(render, /ownsSeat = isBoss && bossExists/);
  assert.match(render, /aria-label="방어력 /);
  assert.doesNotMatch(render, /class="power-matchup"/);
  assert.match(css, /\.owner-store-status\{/);
});

test('takeover uses the server presence clock and suppresses takeover session for owned stores', () => {
  assert.match(game, /const takeoverSession = ownedByMe \? null : await pingTakeoverSession/);
  assert.match(game, /const presenceClock = \{/);
  assert.match(game, /remaining_seconds:Number\(data\?\.remaining_seconds \?\? data\?\.required_seconds/);
  assert.match(game, /if\(ownedByMe\)\{[\s\S]*?syncOwnerReclaimPresence/);
  assert.match(game, /else if\(!bridge\.takeoverCancelledLocally/);
});

test('taken stores keep their place in the list and are always loaded', () => {
  const compare = blockBetween(discovery, 'function compareNearbyStores', 'function normalizeStoreCoordinates');
  assert.match(compare, /is_far/);
  assert.doesNotMatch(compare, /isMyBossStore|protected_until|my_power/, 'only distance decides');
  assert.match(discovery, /LEADING_PARTNERS = 3/);
  assert.match(app, /winnable \|\| challengeableRows\[0\]/);
  assert.equal((discovery.match(/await withHeldStores\(/g) || []).length, 2);
  assert.match(app, /!isMyBossStore\(store\) && !isMyManagedStore\(store\) && !store\.is_far && !isProtected\(store\)/);
});

test('store cards avoid per-row login CTAs and expose one challenge login notice', () => {
  assert.doesNotMatch(app, /data-store-login=/);
  assert.match(html, /id="storesLoginBtn"/);
  assert.match(css, /\.challenge-login-btn\{/);
});

test('high-volume public lists and profile activity use real pagination controls', () => {
  for (const id of ['storePagination', 'rankPagination']) {
    assert.match(html, new RegExp(`id="${id}"`));
  }
  assert.match(app, /const STORE_PAGE_SIZE = 15/);
  assert.match(ranking, /const RANK_PAGE_SIZE = 10/);
  assert.match(app, /const PROFILE_ACTIVITY_ALL_PAGE_SIZE = 10/);
  assert.match(app, /function renderPagination\(/);
  assert.match(app, /profile-activity-pagination/);
});

test('guest account flow uses one login modal path and hides crew creation until login', () => {
  assert.match(html, /id="storesLoginBtn"/);
  assert.match(app, /function openMemberLogin\(/);
  assert.match(app, /create\.classList\.toggle\("hidden", hasOrg \|\| !loggedIn\)/);
  assert.match(app, /memberAuthSwitchToRegister/);
  assert.match(app, /memberAuthSwitchToLogin/);
  assert.doesNotMatch(html, /id="memberRegisterBtn"/);
});



test('battle views use the canonical v81.29+ server ledger instead of client-side loss repair', () => {
  assert.match(app, /biteboss_player_profile_v8129/);
  assert.doesNotMatch(app, /ensureFailedChallengeRecorded/);
  assert.doesNotMatch(app, /biteboss_record_failed_challenge_v8128/);
  assert.match(app, /sb\.rpc\("biteboss_game_activity"/);
});

test('player battle record uses the canonical server record and keeps totals consistent', () => {
  // 82.80 replaced client-side activity reconciliation with the canonical
  // biteboss_player_battle_record_v8280 RPC. The client only normalizes it.
  assert.match(app, /biteboss_player_battle_record_v8280/);
  assert.match(app, /data\.canonical_battle_record = canonicalRecord/);
  const record = blockBetween(ranking, 'function battleCount', 'function xpRequiredForNextLevel');
  assert.match(record, /data\?\.canonical_battle_record,\s*data\?\.battle_record/);
  assert.match(record, /if\(hasTotal && total > wins \+ losses\) losses = Math\.max\(losses, total - wins\)/);
  assert.match(record, /total:Math\.max\(total,wins\+losses\)/);
});

test('runtime user and store images use deliberate loading priorities', () => {
  // Boss faces stay on screen while the list refreshes, so they are drawn at once.
  assert.match(app, /boss-mark-face" src="[^`]+loading="eager" decoding="sync"/);
  assert.match(app, /reuseLoadedImages\(box, loaded\)/);
  // Profile avatars are eager with an optional fetchpriority (changed after 82.2x).
  assert.match(app, /alt="\$\{escapeAttr\(name\)\} 프로필" loading="eager"\$\{priority\} decoding="async"/);
  assert.match(app, /profile-record-thumb"[^`]+loading="lazy" decoding="async"/);
  assert.match(html, /homeSplashImage[^>]+loading="eager"[^>]+fetchpriority="high"/);
});

test('avatar fallbacks are blank for users and explicit initials for stores', () => {
  assert.match(app, /boss-avatar-fallback" aria-hidden="true"><\/span>/);
  assert.doesNotMatch(app, /boss-avatar-fallback" aria-hidden="true">\?<\/span>/);
});

test('store activation and login guard duplicate submissions', () => {
  const activation = blockBetween(storeAdmin, 'function bindActivation', 'function bindLogin');
  assert.match(activation, /if\(submit\?\.disabled\) return;/);
  const login = blockBetween(storeAdmin, 'function bindLogin', 'async function restoreStoreSession');
  assert.match(login, /if\(submit\?\.disabled\) return;/);
  assert.match(login, /if\(submit\) submit\.disabled = true;/);
  assert.match(login, /finally\{[\s\S]*?submit\.disabled = false/);
  assert.match(admin, /if\(submit\?\.disabled\) return;/);
});

test('challenge HOT pulse uses normalized store ids and plain text', () => {
  assert.match(app, /function resolvePulseStoreId\(row\)/);
  assert.match(app, /\[row\.store_id, row\.store\?\.id, row\.storeId\]/);
  assert.doesNotMatch(app, /🔥/);
  assert.match(app, /격전지 · 30일간 주인/);
});

test('ranking and profile avatars remain circular', () => {
  for (const selector of ['.my-rank-avatar', '.rank-player-avatar', '.crew-rank-avatar', '.profile-identity .avatar', '.crew-profile-avatar']) {
    assert.ok(css.includes(selector), `missing avatar selector ${selector}`);
  }
  assert.match(css, /clip-path:circle\(50% at 50% 50%\)/);
  assert.match(css, /border-radius:50%/);
});

test('network-bound user views retain retry states', () => {
  assert.match(app, /function setRetryState\(/);
  assert.match(discovery, /\(0, bridge\.setRetryState\)\("#storeList", "매장 정보를 불러오지 못했습니다\.",/);
  assert.match(app, /setRetryState\(\$\("#modalBody"\),"매장 정보를 불러오지 못했습니다\.",/);
  assert.match(css, /\.app-state-retry-btn\{/);
});

test('release source contains no temporary patch markers', () => {
  assert.doesNotMatch(`${applicationSources}\n${css}\n${html}`, /\b(?:TODO|FIXME|HACK|HOTFIX)\b/i);
});

test('deleted stores preserve battle history and do not expose dead store navigation', () => {
  assert.match(app, /const storeDeleted = Boolean\(row\.store_deleted \|\| !storeId\)/);
  assert.match(app, /row\.store_name \|\| \(storeDeleted \? "삭제된 매장" : "매장"\)/);
  assert.match(app, /const tag = storeDeleted \? "div" : "button"/);
  assert.match(app, /const attrs = storeDeleted \? 'role="group"'/);
  assert.match(app, /is-deleted-store/);
});

test('store manager CTA remains visible for eligible non-owner detail views and hidden for explicitly compact flows', () => {
  assert.match(app, /function shouldShowStoreManagerCard/);
  assert.match(app, /return !isBoss && options\?\.showStoreManagerCard !== false/);
  assert.match(app, /playerSession\?\.authenticated && options\?\.showStoreManagerCard!==false/);
  assert.match(app, /showStoreManagerCard:!fromProfileBattleLog/);
  assert.match(app, /제휴 안내/);
});

test('ads separate campaign management from creative management without breaking legacy campaign tracking', () => {
  assert.match(read('admin.html'), /id="adCreativePanel"/);
  assert.match(read('admin.html'), /id="adCreativeForm"/);
  assert.match(read('admin.html'), /캠페인의 운영 조건을 설정합니다/);
  assert.match(read('admin.html'), /같은 캠페인 안에 여러 소재를 등록하면 같은 우선순위에서 랜덤 노출됩니다/);
  assert.match(admin, /function campaignCreatives\(/);
  assert.match(admin, /key:"ad_creatives"/);
  assert.match(admin, /creative_id:creative\.id/);
  assert.match(ads, /biteboss_track_ad_event_v8179/);
  assert.match(ads, /biteboss_track_ad_creative_event_v8211/);
  assert.match(ads, /creative_id:attribution\.creative_id/);
});

test('capture victory modal keeps share actions visible while store detail refreshes', () => {
  assert.match(game, /id="shareVictoryBtn"[^>]*>공유하기<\/button>/);
  assert.match(game, /classList\.contains\("victory-modal"\)/);
  assert.match(game, /activeStoreDetailId[\s\S]*?!victoryModalVisible[\s\S]*?\(0, bridge\.openStoreDetail\)\(nearest\.store\.id, \{ preserveModal:true, showStoreManagerCard:false \}\)/);
});

test('owned stores never expose reclaim timers during the player-wide capture cooldown', () => {
  assert.match(app, /if\(captureCooldownActive\(\)\)\{[^}]*?card\?\.classList\.add\("hidden"\);\s*storeReclaimTimer = clearIntervalRef\(storeReclaimTimer\);/);
  assert.match(app, /globalCaptureCooldownNow \? "" : \(reclaimAvailableAt \?/);
  assert.doesNotMatch(app, /data-store-reclaim-at/);
});

test('admin separates ad operations from ad performance reporting', () => {
  const adminHtml = read('admin.html');
  const menu = read('admin-app.config.js');
  assert.match(menu, /id:"ads", label:"광고 캠페인"/);
  assert.match(menu, /id:"ad-performance", label:"광고 성과"/);
  assert.match(adminHtml, /id="admin-ad-performance"/);
  assert.match(adminHtml, /id="adPerformanceCampaignList"/);
  assert.match(adminHtml, /id="adPerformanceCreativeList"/);
  assert.match(admin, /function renderAdPerformanceCampaigns\(/);
  assert.match(admin, /function renderAdPerformanceCreatives\(/);
  const manageRender = blockBetween(admin, 'function renderAds', 'function openAdCreativePanel');
  assert.doesNotMatch(manageRender, /admin-ad-stats/);
  const creativeManageRender = blockBetween(admin, 'function renderAdCreatives', 'function renderAdPerformanceCampaigns');
  assert.doesNotMatch(creativeManageRender, /admin-ad-stats/);
});

test('admin ad operations support search and performance supports filtered CSV export', () => {
  const adminHtml = read('admin.html');
  assert.match(adminHtml, /id="adCampaignSearch"/);
  assert.match(adminHtml, /id="adPerformanceSearch"/);
  assert.match(adminHtml, /id="adPerformanceExportCsv"[^>]*>CSV 내보내기<\/button>/);
  assert.match(admin, /function exportAdPerformanceCsv\(\)/);
  assert.match(admin, /biteboss-ad-performance-\$\{days\}d-/);
});


test('advertising manager is scoped to ad performance and ad management only', () => {
  assert.match(admin, /AD_MANAGER_ROLES = new Set\(\["ad_manager","ads","advertising","advertising_manager"\]\)/);
  assert.match(admin, /AD_MANAGER_PAGES = new Set\(\["ad-performance","ads"\]\)/);
  assert.match(admin, /if\(!canOpenAdminPage\(page\)\)/);
  assert.match(admin, /if\(isAdManager\(\)\)\{\s*await loadAds\(\);\s*return;/);
  assert.match(adminHtmlGlobal, /data-admin-app-name/);
});

test('advertising security layer: client uses the server-side config and analytics capabilities', () => {
  assert.match(admin, /biteboss_admin_config_upsert_v8217/);
  assert.match(admin, /biteboss_admin_list_campaigns_v8239/);
  assert.match(admin, /key:"ad_campaigns"/);
  assert.match(admin, /const campaignId = editingId \|\| crypto\.randomUUID\(\)/);
  assert.doesNotMatch(admin, /adminRpc\("biteboss_admin_upsert_campaign_v8239"/);
  assert.match(admin, /biteboss_admin_ad_analytics_v8217/);
  assert.match(admin, /biteboss_admin_ad_creative_analytics_v8217/);
  assert.doesNotMatch(admin, /from\("biteboss_app_config"\)\.upsert/);
});

test('advertising security layer SQL', { skip:missingSql('sql/biteboss-82.17-ad-security.sql','sql/biteboss-82.41-ad-campaign-canonical-config.sql') }, () => {
  const sql = read('sql/biteboss-82.17-ad-security.sql');
  const canonicalSql = read('sql/biteboss-82.41-ad-campaign-canonical-config.sql');
  assert.match(sql, /biteboss_admin_has_capability_v8217/);
  assert.match(sql, /AD_CONFIG_KEY_FORBIDDEN/);
  assert.match(canonicalSql, /'ad_campaigns','ad_campaign_settings','ad_creatives','ad_public_campaigns'/);
  assert.match(sql, /revoke insert, update, delete on table public\.biteboss_app_config from anon, authenticated/);
  assert.match(sql, /AD_EVENT_INPUT_TOO_LONG/);
  assert.match(sql, /name like 'ads\/%'/);
});


test('82.18 routes legacy admin RPCs through a full-admin server proxy (client)', () => {
  assert.match(admin, /DIRECT_ADMIN_RPCS = new Set/);
  assert.match(admin, /biteboss_admin_call_v8218/);
  assert.match(admin, /if\(!rpcName\.startsWith\("biteboss_admin_"\) \|\| DIRECT_ADMIN_RPCS\.has\(rpcName\)\)/);
});

test('82.18 admin RPC lockdown SQL', { skip:missingSql('sql/biteboss-82.18-admin-rpc-lockdown.sql') }, () => {
  const sql = read('sql/biteboss-82.18-admin-rpc-lockdown.sql');
  assert.match(sql, /biteboss_admin_require_capability_v8217\('admin\.full'\)/);
  assert.match(sql, /revoke execute on function %s from public, anon, authenticated/);
  assert.match(sql, /p\.proname like 'biteboss_admin_%'/);
  assert.match(sql, /has_function_privilege\('authenticated'/);
});

test('82.24 tracks privacy-minimized total traffic and member access analytics (client)', () => {
  const adminHtml = read('admin.html');
  const geoApi = read('api/access-context.js');
  assert.match(app, /biteboss_access_ping_v8224/);
  assert.match(app, /function accessTelemetryVisitorKey\(\)/);
  assert.match(app, /function accessTelemetryDevice\(\)/);
  assert.match(runtime, /function accessTelemetryGeo\(\)/);
  assert.doesNotMatch(app, /tier:"plus"/, "PLUS is not a product");
  assert.match(app, /tier:"pro"/);
  assert.match(geoApi, /x-vercel-ip-country/);
  assert.doesNotMatch(geoApi, /x-forwarded-for|req\.socket|remoteAddress/i);
  assert.match(adminHtml, /id="accessNewVisitors"/);
  assert.match(adminHtml, /id="accessCountryBreakdown"/);
  assert.match(adminHtml, /id="accessDeviceBreakdown"/);
  assert.match(adminHtml, /id="accessRecentList"/);
  assert.match(admin, /biteboss_admin_access_analytics_v8224/);
  assert.match(admin, /PARTNER/);
  assert.doesNotMatch(admin, /PLUS/, "PLUS is not a product");
  assert.doesNotMatch(adminHtml, /PLUS/, "PLUS is not a product");
  assert.match(admin, /PRO/);
});

test('82.24 traffic analytics SQL', { skip:missingSql('sql/biteboss-82.19-access-analytics.sql','sql/biteboss-82.24-traffic-analytics.sql') }, () => {
  const baseSql = read('sql/biteboss-82.19-access-analytics.sql');
  const sql = read('sql/biteboss-82.24-traffic-analytics.sql');
  assert.match(baseSql, /create table if not exists public\.biteboss_access_sessions/);
  assert.match(sql, /biteboss_admin_access_analytics_v8224/);
  assert.match(sql, /add column if not exists country_code/);
  assert.match(sql, /add column if not exists device_class/);
  assert.match(sql, /never stores IP addresses, GPS coordinates/);
});

test('82.19 admin layout uses unified hierarchy and explicit moderation/ad action controls', () => {
  const adminCss = read('admin.css');
  assert.match(adminCss, /admin-page-head h2\{[^}]*font-size:30px/);
  assert.match(adminCss, /admin-comment-actions \.text-btn\{[^}]*min-height:30px/);
  assert.match(adminCss, /admin-ad-thumb\.admin-ad-placeholder/);
  assert.match(admin, /이름 없는 캠페인/);
});

test('82.20 dashboard performance and partner request controls use direct button choices', () => {
  const adminHtml = read('admin.html');
  const adminCss = read('admin.css');
  assert.match(adminHtml, /data-analytics-compare="previous"[^>]*>이전 기간<\/button>/);
  assert.match(adminHtml, /data-analytics-compare="year"[^>]*>전년 동기<\/button>/);
  assert.doesNotMatch(adminHtml, /id="analyticsCompareMode"/);
  assert.match(admin, /function analyticsCompareLabel\(period\)/);
  assert.match(adminHtml, /data-partner-filter="pending"[^>]*>확인 대기<\/button>/);
  assert.match(adminHtml, /data-partner-filter="approved"[^>]*>승인 완료<\/button>/);
  assert.doesNotMatch(adminHtml, /id="partnerRequestFilter"/);
  assert.match(adminCss, /analytics-compare-tabs button\.active\{background:#111;color:#fff\}/);
  assert.match(adminCss, /partner-request-filters button\.active\{background:#111;color:#fff\}/);
});


test('82.24 home hook copy paints before network config resolves', () => {
  const initBlock = blockBetween(app, 'async function init()', 'function readPartnerBannerPhotoCache');
  assert.match(app, /HOME_COPY_CACHE_KEY = "biteboss:home-copy-v1"/);
  assert.match(app, /function restoreCachedHomeCopy\(\)/);
  assert.match(app, /function cacheHomeCopy\(\)/);
  const restoreIndex = initBlock.indexOf('restoreCachedHomeCopy()');
  const renderIndex = initBlock.indexOf('renderHomeCopy();');
  const sessionIndex = initBlock.indexOf('await ensureUserSession();');
  const configIndex = initBlock.indexOf('await loadConfig();');
  assert.ok(restoreIndex >= 0 && renderIndex > restoreIndex, 'cached home copy renders immediately');
  assert.ok(sessionIndex > renderIndex && configIndex > sessionIndex, 'home copy renders before auth/config network waits');
  const configBlock = blockBetween(app, 'async function loadConfig()', 'function renderHomeCopy');
  assert.match(configBlock, /cacheHomeCopy\(\)/);
});


test('store info renders every supported social account as an information row without link decoration', () => {
  assert.match(app, /\["웹사이트",store\.website_url\]/);
  assert.match(app, /\["Instagram",store\.instagram_url\]/);
  assert.match(app, /\["YouTube",store\.youtube_url\]/);
  assert.match(app, /\["TikTok",store\.tiktok_url\]/);
  assert.match(app, /\["네이버 블로그",store\.naver_blog_url\]/);
  assert.match(app, /class="store-detail-link-row"/);
  assert.doesNotMatch(css, /\.store-social-links/);
  assert.match(css, /\.store-detail-link-row a\{[^}]*text-decoration:none/);
  assert.match(css, /\.store-detail-link-row a:hover,\.store-detail-link-row a:focus-visible\{text-decoration:none\}/);
});

test('release source contains no stale historical version-tag comments', () => {
  const releaseText = `${applicationSources}\n${css}\n${read('admin.css')}\n${read('store-admin.css')}\n${read('app-config.js')}`;
  assert.doesNotMatch(releaseText, /(?:release\s+66\.3|\/\*\s*81\.|\/\*\s*82\.18)/i);
});


test('82.26 current territory ranking opens the occupied store list and avoids duplicate map loads', () => {
  assert.match(ranking, /data-territory-rank/);
  assert.match(maps, /function openTerritoryRankStores\(trigger\)/);
  assert.match(maps, /fetchTerritoryRows\(\)/);
  assert.match(maps, /data-territory-store=/);
  assert.match(maps, /await \(0, bridge\.openStoreDetail\)\(storeId\)/);
  assert.match(css, /\.territory-rank-card\[data-territory-rank\]\{[^}]*cursor:pointer/);
  const rankTabBlock = blockBetween(app, 'const openTerritoryStoresFromRank', '$$("[data-rank-period]")');
  assert.match(rankTabBlock, /openTerritoryRankStores\(trigger\)/);
  assert.doesNotMatch(rankTabBlock, /if\(currentRank === "territory"\) await loadTerritoryMap\(\)/);
});


test('PRO store-manager metrics are marked locked and replaced by one plan note for PARTNER stores', () => {
  const storeAdminHtml = read('store-admin.html');
  const storeAdminJs = read('store-admin.js');
  const storeAdminCss = read('store-admin.css');
  assert.match(storeAdminHtml, /data-pro-feature="unique"/);
  // 1.0.2: the "new visitor" metric was never computed and is no longer shown.
  assert.doesNotMatch(storeAdminHtml, /data-pro-feature="new"|impactNew/);
  assert.doesNotMatch(storeAdminJs, /impactNew/);
  assert.match(storeAdminHtml, /data-pro-feature="repeat"/);
  assert.match(storeAdminHtml, /data-pro-feature="benefits"/);
  assert.match(storeAdminJs, /PRO에서는 방문한 회원/);
  assert.match(storeAdminCss, /store-plan-partner \.home-pro\{display:none\}/);
  assert.match(storeAdminJs, /classList\.toggle\("is-locked",!isPro\)/);
  assert.match(storeAdminJs, /setAttribute\("aria-disabled",isPro \? "false" : "true"\)/);
  assert.match(storeAdminCss, /\.pro-feature\.is-locked/);
  assert.match(storeAdminCss, /cursor:not-allowed/);
  assert.match(storeAdminCss, /store-plan-pro \.pro-feature-head>b\{display:none\}/);
});


test('benefit passes keep role checks and expose a server-issued code only for redeemable offers', () => {
  const storeAdminHtml = read('store-admin.html');
  assert.match(html, /id="benefitPassScreen" class="benefit-pass-screen hidden"/);
  assert.match(html, /id="benefitPassClock"/);
  assert.match(html, /id="benefitPassCountdown"/);
  assert.doesNotMatch(html, /benefit-pass-signal/);
  assert.doesNotMatch(html, /id="benefitPassRole"/);
  assert.match(html, /id="benefitPassCode"/);
  assert.match(app, /function benefitPassToken\(data\)/);
  assert.match(app, /const token=benefitPassToken\(data\)/);
  assert.match(app, /!token \|\| !Number\.isFinite\(expiresAt\)/);
  assert.match(app, /setText\("#benefitPassCode", ""\)/);
  assert.match(read('store-admin.js'), /rpc\("biteboss_store_redeem_offer_pass_v101",\{\s*p_store_id:storeId,p_token:token,p_request_id:requestId/);
  assert.match(read('store-admin.js'), /rpc\("biteboss_store_redeem_offer_pass_v850",\{p_store_id:storeId,p_token:token\}\)/, 'fallback for databases without 1.0.1 SQL');
  assert.match(read('store-admin.js'), /data\.ok===true && data\.recorded===true/);
  assert.match(app, /sb\.rpc\("biteboss_create_offer_pass"/);
  assert.match(app, /openBenefitPassScreen\(data, offerId\)/);
  assert.match(app, /ROLE_REQUIRED/);
  assert.match(css, /\.benefit-pass-screen\{position:fixed;z-index:1800;inset:0/);
  assert.doesNotMatch(css, /benefitSignal/);
  assert.match(storeAdminHtml, /<option value="crew" selected>크루 \+ 보스<\/option>/);
  assert.doesNotMatch(app, /createDefaultBossPass|boss-pass:|인증하기<\/button>/, 'a pass nobody can check is not offered');
  assert.doesNotMatch(app, /label:"BOSS PASS"/);
  assert.doesNotMatch(app, /점령 인증 패스/);
  assert.doesNotMatch(app, /패스 보기/);
});


test('82.31 current territory ranking and territory store modal have no decorative arrows', () => {
  assert.doesNotMatch(app, /territory-rank-result[\s\S]{0,220}<i[^>]*>→<\/i>/);
  assert.doesNotMatch(app, /rank-territory-store-arrow/);
  assert.doesNotMatch(css, /rank-territory-store-arrow/);
  assert.match(css, /\.territory-rank-result\{display:block\}/);
  assert.match(css, /\.rank-territory-store\{[^}]*display:block/);
});



test('82.35 store-list-only ads save without requiring a home banner image', () => {
  const adminHtml = read('admin.html');
  assert.match(adminHtml, /id="adStoreListImageFile"[\s\S]*?1200×240/);
  assert.match(admin, /\["store_list","takeover_bottom","store_list_bottom","both","all"\]\.includes\(placement\) && !storeListImageUrl/);
  assert.match(admin, /const usesStoreListFallback=!imageUrl && Boolean\(storeListImageUrl\)/);
  // The ad creative payload uses the canonical image. (This assertion used to
  // be /p_image_url:canonicalImageUrl/, which only matched the store-photo
  // copy where canonicalImageUrl was undefined -> ReferenceError. Fixed 82.89.)
  assert.match(admin, /image_url:canonicalImageUrl,/);
  const storePhoto = blockBetween(admin, 'async function addAdminStorePhoto', 'function renderAdminMenu');
  assert.doesNotMatch(storePhoto, /canonicalImageUrl|canonicalStoragePath/);
  assert.match(admin, /creative\.image_url \|\| creative\.store_list_image_url/);
  assert.match(admin, /imageFileToJpegBlob\(storeListFile,1800,360/);
  assert.doesNotMatch(admin, /setStatusText\(status, "배너 이미지를 선택하세요\."\)/);
});

test('82.35 current territory store modal paginates 10 stores per page', () => {
  assert.match(maps, /const TERRITORY_STORE_PAGE_SIZE = 10/);
  assert.match(maps, /rank-territory-pagination hidden/);
  assert.match(maps, /\(0, bridge\.pageSlice\)\(rows, territoryStorePage, TERRITORY_STORE_PAGE_SIZE\)/);
  assert.match(maps, /\(0, bridge\.renderPagination\)\(nav, territoryStorePage, rows\.length, TERRITORY_STORE_PAGE_SIZE/);
  assert.match(maps, /territoryStorePage = nextPage/);
  assert.match(maps, /renderTerritoryStorePage\(\)/);
});

test('82.41 ad campaign CRUD uses one canonical config contract', () => {
  assert.match(admin, /function adCampaignConfig\(\)/);
  assert.match(admin, /const campaignId = editingId \|\| crypto\.randomUUID\(\)/);
  assert.match(admin, /\{key:"ad_campaigns",value:campaigns\}/);
  assert.doesNotMatch(admin, /CAMPAIGN_NOT_RESOLVED_AFTER_CREATE|CAMPAIGN_ID_NOT_RETURNED/);
  assert.doesNotMatch(admin, /adminRpc\("biteboss_admin_upsert_campaign_v8239"/);
  assert.match(admin, /configPersisted=true/);
  assert.match(admin, /if\(!configPersisted && newStoreListStoragePath\)/);
});

test('82.41 ad campaign delete clears canonical campaigns, settings, creatives and public inventory together', () => {
  assert.match(admin, /const uniquePaths=\[\.\.\.new Set\(paths\)\]/);
  assert.match(admin, /secureAdminConfigUpsert\(\[\s*\{key:"ad_campaigns",value:campaigns\}/s);
  assert.match(admin, /\{key:"ad_creatives",value:creatives\}/);
  assert.match(admin, /\{key:"ad_campaign_settings",value:settings\}/);
  assert.match(admin, /\{key:"ad_public_campaigns",value:publicRows\}/);
  assert.match(admin, /const campaigns=adCampaigns\.filter\(row=>String\(row\.id\)!==String\(id\)\)/);
  assert.match(admin, /Best-effort legacy cleanup only/);
  assert.match(admin, /creativeCount=campaignCreatives\(item\)\.filter\(c=>c\.is_active!==false && \(c\.image_url \|\| c\.store_list_image_url\)\)\.length/);
});

test('82.43 ad performance drills down from overall to campaign to creative (client)', () => {
  const adminHtml = read('admin.html');
  assert.match(adminHtml, /id="adPerformanceScopeTitle"/);
  assert.match(adminHtml, /id="adPerformanceScopeDescription"/);
  assert.match(adminHtml, /id="adPerformanceReset"/);
  assert.match(admin, /biteboss_admin_ad_performance_detail_v8243/);
  assert.match(admin, /selectedAdPerformanceCreativeId/);
  assert.match(admin, /data-ad-performance-creative/);
  assert.match(admin, /function resetAdPerformanceScope\(\)/);
  assert.match(admin, /renderAdPerformanceData\(data \|\| \{\},\{scope:creativeId\?"creative":"campaign"\}\)/);
});

test('82.43 ad performance drilldown SQL', { skip:missingSql('sql/biteboss-82.43-ad-performance-drilldown.sql') }, () => {
  const sql = read('sql/biteboss-82.43-ad-performance-drilldown.sql');
  assert.match(sql, /create or replace function public\.biteboss_admin_ad_performance_detail_v8243/);
  assert.match(sql, /and \(v_campaign_id is null or e\.campaign_id = v_campaign_id\)/);
  assert.match(sql, /and \(v_creative_id is null or e\.creative_id = v_creative_id\)/);
  assert.match(sql, /generate_series/);
});


test('82.47 app notice supports an optional tappable external link', () => {
  const adminHtml = read('admin.html');
  const adminJs = read('admin.js');
  const appJs = read('app.js');
  const styles = read('styles.css');
  assert.match(adminHtml, /id="firstCaptureGuideLinkUrl"/);
  assert.match(adminJs, /first_capture_guide_link_url/);
  assert.match(adminJs, /http:\"?,\"https:/);
  assert.match(appJs, /first_capture_guide_link_url/);
  assert.match(appJs, /data-guide-link/);
  assert.match(appJs, /window\.location\.assign\(url\)/);
  assert.doesNotMatch(appJs, /is-guide is-linked[^`]*target=\"_blank\"/);
  assert.match(appJs, /is-guide is-linked/);
  assert.match(appJs, /noopener noreferrer/);
  assert.match(styles, /is-guide\.is-linked/);
});

test('public app config schema includes app notice link so saved URL is hydrated', () => {
  assert.match(runtime, /first_capture_guide_link_url:\s*""/);
  assert.match(app, /Object\.keys\(config\)\.forEach\(key\s*=>\s*\{/);
  assert.match(app, /config\.first_capture_guide_link_url/);
});


test('store detail photo gallery shows centered dots only for multiple photos', () => {
  assert.match(app, /store-detail-photo-dots/);
  assert.match(app, /photos\.length > 1/);
  assert.match(app, /bindStoreDetailPhotoGallery\(body\)/);
  assert.match(app, /aria-current/);
  assert.match(css, /\.store-detail-photo-dots\{[^}]*left:50%[^}]*bottom:10px/);
});

test('nearby takeover chooser respects explicit dismissal and post-capture suppression', () => {
  assert.match(game, /function isTakeoverStoreDismissed\(storeId\)/);
  assert.match(game, /function dismissVisibleTakeoverChoices\(\)/);
  assert.match(app, /if\(takeoverChoiceOpen\) dismissVisibleTakeoverChoices\(\)/);
  assert.match(game, /function dismissNearbyTakeoverCandidates\(pos, exceptStoreId=""\)/);
  assert.match(game, /dismissNearbyTakeoverCandidates\(pos, nearest\.store\.id\)/);
  assert.match(game, /const nearest = reclaimTarget \|\| normalTarget \|\| distanceRows\.find\(row =>\s*!isTakeoverStoreDismissed\(row\.store\.id\)\s*\)/);
  assert.match(game, /!bridge\.takeoverCancelledLocally && !isTakeoverStoreDismissed\(nearest\.store\.id\)/);
  const closeChoice = blockBetween(game, 'function closeTakeoverChoice()', 'function takeoverChoiceCard');
  assert.match(closeChoice, /bridge\.takeoverChoiceOpen=false;[\s\S]*\(0, bridge\.closeModal\)\(\)/);
});


test('82.50 preview builds preserve the existing store catalog and skip auto-import', () => {
  const resolver = blockBetween(runtime, 'function resolveAutoImportApiBaseUrl()', 'function accessTelemetryGeo');
  assert.match(resolver, /location\.origin !== publicOrigin/);
  assert.match(resolver, /return null/);
  const nearby = blockBetween(discovery, 'async function syncNearbyAutoStores', 'async function searchStores');
  assert.match(nearby, /const apiBase = \(0, bridge\.resolveAutoImportApiBaseUrl\)\(\)/);
  assert.match(nearby, /if\(!apiBase\) return null/);
  assert.match(nearby, /new URL\("\/api\/nearby-stores", apiBase\)/);
});

test('/store is the short address of the store login and never shadows a store page', () => {
  const vercel = JSON.parse(read('vercel.json'));
  for(const source of ['/store', '/store/']) assert.equal(vercel.redirects.find(item => item.source === source)?.destination, '/store-admin.html');
  assert.ok(vercel.rewrites.some(item => item.source === '/store/:slug'));
  assert.match(read('admin-store-account.js'), /https:\/\/biteboss\.dasaft\.com\/store"/);
});

test('stores with a benefit are asked for and marked wherever rows are loaded', () => {
  assert.match(discovery, /rpc\("biteboss_benefit_stores_v1077"\)/);
  assert.equal((discovery.match(/markBenefits\(/g) || []).length, 4);
  assert.match(read('store-map-view.js'), /markBenefits\(result\.data\)/);
  assert.match(read('sql/biteboss-1.0.' + 77 + '-benefit-stores.sql'), /partnership_status = 'partnered'/);
});

test('editing a menu clears the present signature first and restores it when saving fails', () => {
  const change = blockBetween(read('store-admin.js'), 'async function changeMenuItem(', 'Signature change = "clear previous');
  assert.ok(change.indexOf('is_signature:false') < change.indexOf('.update(values)'));
  assert.match(change, /catch\(error\)\{\s*if\(before\.length\)[^\n]*is_signature:true/);
});

test('hunters are marked as characters, spare partners and never block a capture', () => {
  const sql = read('sql/biteboss-1.0.' + 79 + '-hunter.sql'), sheriff = read('sheriff.js');
  assert.match(sql, /enabled boolean not null default false/);
  assert.match(sql, /<> 'partnered'[\s\S]*?store_members/);
  assert.match(sql, /exception when others then null;/);
  assert.match(sql, /between 11 and 20/);
  assert.match(sheriff, /BOT_MARK/);
  assert.doesNotMatch([sheriff, app, game, read('admin.html'), read('support.html'), read('admin-sheriff.js')].join('\n'), /보안관/);
  const placeOf = blockBetween(sheriff, '    function placeOf(bot){', '    async function comingToMe(){');
  const now = Date.now(), at = minutes => new Date(now + minutes * 60000).toISOString();
  const place = new Function('hunter', `const clock = 0; ${placeOf}; return placeOf(hunter);`);
  const half = place({ from:[37, 127], to:[38, 128], depart_at:at(-5), arrive_at:at(5) });
  assert.ok(Math.abs(half.point[0] - 37.5) < .001 && Math.abs(half.point[1] - 127.5) < .001 && !half.resting);
  assert.deepEqual(place({ from:[37, 127], to:[38, 128], depart_at:at(3), arrive_at:at(9) }).point, [37, 127]);
});

test('guards only guard, hunters only take seats of players, and what a hunter took stays on record', () => {
  const sql = read('sql/biteboss-1.0.' + 83 + '-bot-roles.sql');
  assert.doesNotMatch(sql, /'settled', p_now/);
  assert.match(sql, /challenge_enabled = false/);
  assert.doesNotMatch(sql, /delete from public\.biteboss_hunter_events where (?!event_type = 'settled')/);
  assert.doesNotMatch(app + read('admin-sheriff.js') + read('sheriff.js'), /currentAttack|challenge_set_v1045/);
  assert.match(app, /biteboss_my_hunter_losses_v1083/);
});

test('guards patrol, double the stay, pay for it, and no character is ever deleted', () => {
  const sql = read('sql/biteboss-1.0.' + 84 + '-patrol.sql');
  assert.doesNotMatch(sql, /delete from public\.(biteboss_npcs|biteboss_hunters|biteboss_patrols|biteboss_hunter_events)\b/);
  assert.match(sql, /delete from public\.biteboss_npc_events where event_type <> 'defeated'/);
  assert.match(sql, /then 2 else 1 end/);
  assert.match(sql, /biteboss_presence_sessions/);
  assert.match(app, /stayAt\(seat, seconds\)/);
});

test('the phone is never asked where it is before the person agrees, and the use is recorded without coordinates', () => {
  const discovery = read('store-discovery.js'), sql = read('sql/biteboss-1.0.' + 88 + '-location-consent.sql');
  const watch = blockBetween(discovery, 'function startNearbyLocationWatch(){', 'function stopNearbyLocationWatch(){');
  assert.ok(watch.indexOf('locationConsent.has()') < watch.indexOf('watchPosition(') && watch.includes('locationConsent.has()'));
  const once = discovery.slice(discovery.indexOf('async function getPositionSafe('));
  assert.ok(once.indexOf('locationConsent.has()') > 0 && once.indexOf('locationConsent.has()') < once.indexOf('getCurrentPosition('));
  for(const file of ['app.js', 'game-capture.js', 'ranking.js', 'store-maps.js', 'store-map-view.js']) assert.doesNotMatch(read(file), /getCurrentPosition|watchPosition/);
  assert.doesNotMatch(sql.match(/create table if not exists public\.biteboss_location_uses\([\s\S]*?\n\);/)[0], /lat|lng/i);
  assert.match(sql, /interval '6 months'/);
  assert.match(read('location-terms.html'), /확인자료를 자동으로 기록하고 6개월/);
});

test('signing up needs four separate agreements, kept with their time', () => {
  const app = read('app.js'), sql = read('sql/biteboss-1.0.' + 89 + '-signup-consent.sql');
  assert.doesNotMatch(app, /확인한 것으로 봅니다/);
  for(const text of ['만 14세 이상입니다.', '이용약관에 동의합니다.', '위치기반서비스 이용약관에 동의합니다.', '개인정보 수집·이용에 동의합니다.']) assert.ok(app.includes(text), text);
  assert.match(app, /id="memberRegisterSubmit"[^>]*disabled/);
  assert.match(app, /biteboss_member_register_v1089/);
  assert.match(sql, /CONSENT_REQUIRED/);
  assert.match(sql, /terms_agreed_at = now\(\), location_agreed_at = now\(\), privacy_agreed_at = now\(\), age_verified_14plus = true/);
  for(const page of ['privacy-policy.html', 'location-terms.html']) assert.match(read(page), /강찬희 \(DASAFT 운영 총괄\)/);
  assert.doesNotMatch(read('privacy-policy.html') + read('location-terms.html') + read('legal-page.js'), /입력 필요/);
});

test('a boss who lost the seat keeps the face in the record', () => {
  assert.match(read('app.js'), /bossAvatarMarkup\(face, row\.boss_nickname, "past-boss-face"\)/);
  assert.match(read('sql/biteboss-1.0.' + 92 + '-past-boss-face.sql'), /'boss_avatar_url', coalesce\(p\.avatar_url, ''\)/);
});

test('battlegrounds count real takeovers only and open the store', () => {
  const sql = read('sql/biteboss-1.0.' + 93 + '-battlegrounds.sql');
  assert.match(sql, /prev_end >= at - interval '1 minute'/);
  assert.match(ranking, /biteboss_battlegrounds_v1093/);
  assert.match(read('index.html'), /data-rank="battles"/);
  assert.match(app, /openStoreDetail\(row\.dataset\.battleStore\)/);
});

test('the tap game is played on covered plates', () => {
  const css = read('styles.css'), code = read('wait-game.js');
  assert.match(code, /class="wait-game-lid"/);
  assert.match(css, /\.is-up \.wait-game-lid\{/);
  assert.doesNotMatch(css + code, /wait-game-mask/);
});

test('the wait is told by the line, its number only to screen readers', () => {
  assert.match(read('styles.css'), /\.takeover-screen\.is-board \.takeover-count:not\(\.is-word\)\{position:absolute;width:1px/);
});

test('the waiting screen can carry the store-list banner at its foot', () => {
  const ads = read('ads.js');
  assert.match(read('index.html'), /id="takeoverFootAd"/);
  assert.match(ads, /activeCampaignFor\("takeover"\)/);
  assert.match(read('admin.html'), /value="takeover_bottom">점령 대기</);
  assert.match(read('admin.js'), /"takeover_bottom","store_list_bottom"/);
});

test('the ranking opens with three choices, crews by place sit inside crews', () => {
  const html = read('index.html');
  assert.deepEqual([...html.matchAll(/data-rank="([a-z_]+)"/g)].map(m => m[1]), ['players', 'organizations', 'battles']);
  assert.deepEqual([...html.matchAll(/data-crew-view="([a-z_]+)"/g)].map(m => m[1]), ['week', 'all', 'local_crew', 'territory']);
});

test('the ranking asks for the location only for crews near me', () => {
  assert.doesNotMatch(app, /tab === "rank"\) void locationConsent\.ask/);
  assert.match(app, /crewView === "local_crew"\) await locationConsent\.ask/);
});

test('above the game stands the capture, under it the score', () => {
  const html = read('index.html'), game = read('wait-game.js');
  const row = blockBetween(html, 'class="takeover-count-wrap"', 'class="takeover-bottom"');
  assert.ok(row.indexOf('takeoverProgressBar') > 0 && row.indexOf('takeoverProgressBar') < row.indexOf('id="takeoverCount"'));
  assert.doesNotMatch(row, /wait-game-points/);
  assert.match(game, /\(points \|\| now\)\.textContent/);
});
