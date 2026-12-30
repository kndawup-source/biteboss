// Vercel Serverless Function
// GitHub path: /api/nearby-stores.js
//
// Required Vercel Environment Variables:
//   DATA_GO_KR_KEY              공공데이터포털 인증키 (상가(상권)정보 API). Encoding/Decoding 키 모두 가능
//   SUPABASE_URL
//   SUPABASE_ANON_KEY
//   SUPABASE_SERVICE_ROLE_KEY
//
// Optional Vercel Environment Variables:
//   BITEBOSS_ALLOWED_ORIGINS      comma separated extra origins (e.g. preview domains)
//   BITEBOSS_RATE_LIMIT_SALT      salt for the hashed IP rate-limit bucket
//   BITEBOSS_IMPORT_LIMIT_GLOBAL_PER_HOUR (default 1500)
//
// The service-role key stays server-side only. Never place it in app-config.js.
//
// Data source: 소상공인시장진흥공단 상가(상권)정보 (free, storable, no usage
// restriction). Kakao place data may not be stored, so it is no longer read here.
//
// Data-protection contract
// - Auto import only INSERTS brand-new places (ON CONFLICT DO NOTHING). Existing
//   rows keep partnership, status, notice, photo, hours, brand and records.
// - A manually registered store that matches a public place only receives the
//   provider identity (provider / provider_place_id) when it has none yet.
// - A non-partner store that was imported from Kakao and matches a public place
//   gets its name, address and coordinates replaced by the public values. The
//   store id stays, so captures and visits stay connected.
// - Partner stores and deactivated (closed) stores are never changed and never
//   registered a second time.
// - Each sync cell is protected by an atomic DB lock
//   (biteboss_import_cell_acquire_v8289) so concurrent requests cannot import
//   the same area twice.
// - Per-user, per-IP and service-wide rate limits are enforced atomically in
//   the DB (biteboss_api_rate_check_v8289). If the guard RPCs are missing the
//   import fails closed instead of calling the provider without limits.

const crypto = require("node:crypto");
// New-format keys (sb_publishable_/sb_secret_) are not JWTs and go in "apikey"
// only. Legacy JWT keys keep the Authorization header.
const keyHeaders = key => /^sb_/.test(String(key || "")) ? { apikey:key } : { apikey:key, Authorization:`Bearer ${key}` };


const PROVIDER = "sbiz";
const PLACE_API = "https://apis.data.go.kr/B553077/api/open/sdsc2/storeListInRadius";
const PLACE_PAGE_SIZE = 1000;
const PLACE_MAX_PAGES = 3;
const PLACE_FIRST_RADIUS_M = 300;   // Dense areas hold thousands of places per km.
const PLACE_ENOUGH = 40;            // Fewer usable places than this: search the full radius.
const MAX_NEW_STORES = 80;          // Nearest first; the next cell or day adds more.
const PLACE_DAILY_CALLS = 9000;     // Provider allows 10,000 a day.

const SAME_SHOP_MAX_M = 300;
const SYNC_TTL_MINUTES = 1440;
const CELL_LOCK_SECONDS = 30;

// The client may request any radius inside the accepted range, but the
// server only ever searches one of these buckets. This keeps the cell cache
// effective (radius 999/1000/1001 no longer create separate cache keys).
const RADIUS_BUCKETS_M = Object.freeze([300, 500, 1000, 2000]);
const RADIUS_MIN_M = 300;
const RADIUS_MAX_M = 2000;

const PLACE_TIMEOUT_MS = 6000;
const SUPABASE_TIMEOUT_MS = 5000;
const PLACE_TOTAL_BUDGET_MS = 8000;

const DEFAULT_ALLOWED_ORIGINS = Object.freeze([
  "https://biteboss.dasaft.com",
  "capacitor://localhost",
  "ionic://localhost",
  "https://localhost",
  "http://localhost"
]);

class PublicError extends Error{
  constructor(status, code, logDetail){
    super(code);
    this.status = status;
    this.code = code;
    this.logDetail = logDetail || "";
  }
}

module.exports = async function handler(req, res){
  const origin = String(req.headers.origin || "").trim();
  const originAllowed = isOriginAllowed(origin);

  if(origin && originAllowed){
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Vary", "Origin");
    res.setHeader("Access-Control-Allow-Methods", "GET, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Authorization, Accept, Content-Type");
    res.setHeader("Access-Control-Max-Age", "600");
  }

  if(req.method === "OPTIONS"){
    res.setHeader("Cache-Control", "no-store");
    return res.status(originAllowed ? 204 : 403).end();
  }

  res.setHeader("Cache-Control", "no-store");

  if(origin && !originAllowed){
    return res.status(403).json({ error:"ORIGIN_NOT_ALLOWED" });
  }

  if(req.method !== "GET"){
    res.setHeader("Allow", "GET, OPTIONS");
    return res.status(405).json({ error:"METHOD_NOT_ALLOWED" });
  }

  const env = readEnv();
  if(!env.ok){
    console.error("BiteBoss nearby import: missing env", env.missing.join(","));
    return res.status(500).json({ error:"SERVER_CONFIG_MISSING" });
  }

  // Without a key the app keeps working with the stores it already has.
  if(!env.placeKey){
    console.warn("BiteBoss nearby import: DATA_GO_KR_KEY is not set");
    return res.status(200).json({ ok:true, imported:0, linked:0, discovered:0, existing:0, skipped:true, reason:"IMPORT_NOT_CONFIGURED" });
  }

  const lat = numberInRange(req.query.lat, -90, 90);
  const lng = numberInRange(req.query.lng, -180, 180);
  const radius = normalizeRadius(req.query.radius ?? 1000);

  if(lat === null || lng === null || radius === null){
    return res.status(400).json({ error:"INVALID_LOCATION" });
  }

  const token = readBearer(req.headers.authorization);
  if(!token){
    return res.status(401).json({ error:"AUTH_REQUIRED" });
  }

  let lockToken = "";
  const cellKey = makeCellKey(lat, lng, radius);

  try{
    const authUser = await verifySupabaseUser(env, token);
    const userId = String(authUser?.id || "").trim();
    if(!userId){
      return res.status(401).json({ error:"INVALID_SESSION" });
    }

    const ipBucket = hashIp(readClientIp(req), env.rateLimitSalt);

    // Every request (even cache hits) is bounded per user and per IP.
    const requestGate = await checkRateLimits(env, [
      { key:`nearby:req:user:${userId}`, window_seconds:600, limit:60 },
      ...(ipBucket ? [{ key:`nearby:req:ip:${ipBucket}`, window_seconds:600, limit:180 }] : [])
    ]);
    if(!requestGate.allowed){
      res.setHeader("Retry-After", "600");
      return res.status(429).json({ error:"RATE_LIMITED" });
    }

    const lock = await acquireCellLock(env, cellKey);
    if(!lock.acquired){
      const existing = await getExistingNearbyStores(env, lat, lng, radius).catch(() => []);
      return res.status(200).json({
        ok:true,
        imported:0,
        linked:0,
        discovered:0,
        existing:existing.length,
        skipped:true,
        reason:lock.reason === "LOCKED" ? "SYNC_IN_PROGRESS" : "RECENTLY_SYNCED",
        cell_key:cellKey
      });
    }
    lockToken = lock.token;

    // Only requests that would really call the provider consume import quota.
    const importGate = await checkRateLimits(env, [
      { key:`nearby:import:user:${userId}`, window_seconds:3600, limit:20 },
      ...(ipBucket ? [{ key:`nearby:import:ip:${ipBucket}`, window_seconds:3600, limit:60 }] : []),
      { key:"nearby:import:global", window_seconds:3600, limit:env.globalImportLimit },
      { key:"nearby:import:day", window_seconds:86400, limit:Math.floor(PLACE_DAILY_CALLS / PLACE_MAX_PAGES) }
    ]);
    if(!importGate.allowed){
      await releaseCellLock(env, cellKey, lockToken, false);
      lockToken = "";
      res.setHeader("Retry-After", "3600");
      return res.status(429).json({ error:"RATE_LIMITED" });
    }

    const places = await fetchPlaces(env.placeKey, lat, lng, radius);
    const rows = normalizePlaces(places, { latitude:lat, longitude:lng });

    let insertedCount = 0;
    let linkedCount = 0;

    if(rows.length){
      const existing = await getStoresInBox(env, lat, lng, radius);
      const { linked, remaining } = planStoreReconciliation(rows, existing);
      if(linked.length) linkedCount = await linkStores(env, linked);
      if(remaining.length) insertedCount = await insertNewStores(env, remaining.slice(0, MAX_NEW_STORES));
    }

    const refreshedNearby = await getExistingNearbyStores(env, lat, lng, radius);

    await releaseCellLock(env, cellKey, lockToken, true);
    lockToken = "";

    await markSynced(env, {
      cell_key:cellKey,
      provider:PROVIDER,
      latitude:lat,
      longitude:lng,
      radius_m:radius,
      imported_count:insertedCount
    }).catch(error => console.warn("BiteBoss nearby import: legacy sync mark", safeLog(error)));

    return res.status(200).json({
      ok:true,
      imported:insertedCount,
      linked:linkedCount,
      discovered:places.length,
      existing:refreshedNearby.length,
      skipped:false,
      cell_key:cellKey
    });
  }catch(error){
    if(lockToken){
      await releaseCellLock(env, cellKey, lockToken, false).catch(() => undefined);
    }
    console.error("BiteBoss nearby import:", safeLog(error));
    if(error instanceof PublicError){
      return res.status(error.status).json({ error:error.code });
    }
    return res.status(500).json({ error:"AUTO_IMPORT_FAILED" });
  }
};

function safeLog(error){
  if(error instanceof PublicError) return `${error.code} ${error.logDetail}`.trim();
  return String(error?.message || error).slice(0, 500);
}

function readEnv(){
  const values = {
    supabaseUrl:process.env.SUPABASE_URL,
    anonKey:process.env.SUPABASE_ANON_KEY,
    serviceRoleKey:process.env.SUPABASE_SERVICE_ROLE_KEY
  };

  const missing = Object.entries(values)
    .filter(([,value]) => !String(value || "").trim())
    .map(([key]) => key);

  const globalLimit = Math.round(Number(process.env.BITEBOSS_IMPORT_LIMIT_GLOBAL_PER_HOUR || 1500));

  return {
    ...values,
    placeKey:String(process.env.DATA_GO_KR_KEY || "").trim(),
    rateLimitSalt:String(process.env.BITEBOSS_RATE_LIMIT_SALT || values.serviceRoleKey || ""),
    globalImportLimit:Number.isFinite(globalLimit) && globalLimit > 0 ? globalLimit : 1500,
    missing,
    ok:missing.length === 0
  };
}

function allowedOrigins(){
  const extra = String(process.env.BITEBOSS_ALLOWED_ORIGINS || "")
    .split(",")
    .map(value => value.trim().replace(/\/+$/, ""))
    .filter(Boolean);
  return new Set([...DEFAULT_ALLOWED_ORIGINS, ...extra]);
}

function isOriginAllowed(origin){
  // Same-origin GET requests from the web app do not send an Origin header.
  if(!origin) return true;
  return allowedOrigins().has(String(origin).replace(/\/+$/, ""));
}

function readBearer(value){
  const match = String(value || "").match(/^Bearer\s+(.+)$/i);
  return match?.[1]?.trim() || "";
}

function readClientIp(req){
  const headers = req.headers || {};
  const candidates = [
    headers["x-vercel-forwarded-for"],
    headers["x-real-ip"],
    String(headers["x-forwarded-for"] || "").split(",")[0]
  ];
  for(const candidate of candidates){
    const value = String(candidate || "").split(",")[0].trim();
    if(value) return value.slice(0, 64);
  }
  return "";
}

// The raw IP is never stored; only a salted, truncated hash is used as a
// short-lived rate-limit bucket key.
function hashIp(ip, salt){
  if(!ip) return "";
  return crypto.createHash("sha256").update(`${salt}:${ip}`).digest("hex").slice(0, 32);
}

function numberInRange(value, min, max){
  if(value === null || value === undefined || String(value).trim() === "") return null;
  const number = Number(value);
  return Number.isFinite(number) && number >= min && number <= max
    ? number
    : null;
}

function integerInRange(value, min, max){
  const number = Math.round(Number(value));
  return Number.isFinite(number) && number >= min && number <= max
    ? number
    : null;
}

function normalizeRadius(value){
  const requested = integerInRange(value, RADIUS_MIN_M, RADIUS_MAX_M);
  if(requested === null) return null;
  return RADIUS_BUCKETS_M.find(bucket => bucket >= requested) || RADIUS_MAX_M;
}

function makeCellKey(lat, lng, radius){
  // ~100 m grid in Korea. Radius is always one of RADIUS_BUCKETS_M here.
  return `${PROVIDER}:${lat.toFixed(3)}:${lng.toFixed(3)}:${radius}`;
}

async function fetchWithTimeout(url, options = {}, timeoutMs = SUPABASE_TIMEOUT_MS){
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try{
    return await fetch(url, { ...options, signal:controller.signal });
  }catch(error){
    if(error?.name === "AbortError") throw new PublicError(504, "UPSTREAM_TIMEOUT", String(url).split("?")[0]);
    throw new PublicError(502, "UPSTREAM_UNAVAILABLE", String(error?.message || error));
  }finally{
    clearTimeout(timer);
  }
}

async function verifySupabaseUser(env, token){
  const response = await fetchWithTimeout(`${env.supabaseUrl}/auth/v1/user`, {
    headers:{
      "apikey":env.anonKey,
      "Authorization":`Bearer ${token}`
    }
  });

  if(!response.ok) return null;
  return response.json().catch(() => null);
}

async function readSupabaseError(response){
  const text = await response.text().catch(() => "");
  return `${response.status}:${text.slice(0, 300)}`;
}

async function rpc(env, name, body){
  const response = await supabaseFetch(env, `/rest/v1/rpc/${name}`, {
    method:"POST",
    headers:{ "Content-Type":"application/json" },
    body:JSON.stringify(body || {})
  });
  if(!response.ok){
    const detail = await readSupabaseError(response);
    if(response.status === 404 || /PGRST202/.test(detail)){
      throw new PublicError(503, "IMPORT_GUARD_UNAVAILABLE", `${name} missing ${detail}`);
    }
    throw new PublicError(500, "AUTO_IMPORT_FAILED", `${name} ${detail}`);
  }
  return response.json().catch(() => null);
}

async function checkRateLimits(env, buckets){
  const data = await rpc(env, "biteboss_api_rate_check_v8289", { p_buckets:buckets });
  return { allowed:data?.allowed === true, blocked:data?.blocked_key || "" };
}

async function acquireCellLock(env, cellKey){
  const data = await rpc(env, "biteboss_import_cell_acquire_v8289", {
    p_cell_key:cellKey,
    p_ttl_minutes:SYNC_TTL_MINUTES,
    p_lock_seconds:CELL_LOCK_SECONDS
  });
  if(data?.acquired === true && data?.token){
    return { acquired:true, token:String(data.token) };
  }
  return { acquired:false, reason:String(data?.reason || "RECENTLY_SYNCED") };
}

async function releaseCellLock(env, cellKey, token, synced){
  if(!token) return;
  try{
    await rpc(env, "biteboss_import_cell_release_v8289", {
      p_cell_key:cellKey,
      p_token:token,
      p_synced:Boolean(synced)
    });
  }catch(error){
    // The lock expires on its own after CELL_LOCK_SECONDS.
    console.warn("BiteBoss nearby import: lock release", safeLog(error));
  }
}

async function getExistingNearbyStores(env, lat, lng, radius){
  const rows = await rpc(env, "biteboss_nearby_stores_v631", {
    p_lat:lat,
    p_lng:lng,
    p_radius_m:radius,
    p_limit:100
  });
  return Array.isArray(rows) ? rows : [];
}

async function fetchPlaces(key, lat, lng, radius){
  const deadline = Date.now() + PLACE_TOTAL_BUDGET_MS;
  const first = Math.min(radius, PLACE_FIRST_RADIUS_M);
  const near = await fetchPlacePages(key, lat, lng, first, deadline);
  if(first === radius || normalizePlaces(near).length >= PLACE_ENOUGH) return near;
  try{
    return await fetchPlacePages(key, lat, lng, radius, deadline);
  }catch(error){
    // The wider search is best effort when the near one already answered.
    console.warn("BiteBoss nearby import: wide search", safeLog(error));
    return near;
  }
}

async function fetchPlacePages(key, lat, lng, radius, deadline){
  const collected = [];
  for(let page = 1; page <= PLACE_MAX_PAGES; page += 1){
    const remainingMs = deadline - Date.now();
    if(remainingMs < 500){
      if(page > 1) break;
      throw new PublicError(504, "UPSTREAM_TIMEOUT", "PLACE_BUDGET");
    }
    let result;
    try{ result = await fetchPlacePage(key, lat, lng, radius, page, Math.min(PLACE_TIMEOUT_MS, remainingMs)); }
    catch(error){
      if(page > 1) break;
      throw error;
    }
    collected.push(...result.items);
    if(!result.items.length || collected.length >= result.total) break;
  }
  return collected;
}

async function fetchPlacePage(key, lat, lng, radius, page, timeoutMs){
  const query = new URLSearchParams({
    radius:String(radius), cx:String(lng), cy:String(lat), indsLclsCd:"I2",
    type:"json", numOfRows:String(PLACE_PAGE_SIZE), pageNo:String(page)
  });
  // The portal issues an encoded and a decoded key; both are accepted.
  const serviceKey = key.includes("%") ? key : encodeURIComponent(key);
  const response = await fetchWithTimeout(`${PLACE_API}?serviceKey=${serviceKey}&${query}`, { headers:{ "Accept":"application/json" } }, timeoutMs);
  const text = await response.text().catch(() => "");
  let payload = null;
  try{ payload = JSON.parse(text); }catch{}
  const code = String(payload?.header?.resultCode ?? payload?.response?.header?.resultCode ?? "");
  const body = payload?.body || payload?.response?.body || null;
  if(code === "03") return { items:[], total:0 };
  if(!response.ok || !body || (code && code !== "00")){
    // Gateway errors arrive as XML with a reason code; the key is never logged.
    const reason = code || (text.match(/<returnReasonCode>(\d+)</) || [])[1] || (text.match(/[A-Z]+(?:_[A-Z]+){2,}/) || [])[0] || "";
    const limited = response.status === 429 || reason === "22";
    throw new PublicError(limited ? 503 : 502, limited ? "UPSTREAM_RATE_LIMITED" : "UPSTREAM_UNAVAILABLE", `PLACE_${response.status}_${reason}`);
  }
  const items = Array.isArray(body.items) ? body.items : Array.isArray(body.items?.item) ? body.items.item : [];
  return { items, total:Number(body.totalCount || items.length) };
}

// Region names as already used by stores and rankings.
const REGION_NAMES = Object.freeze({
  "서울특별시":"서울", "부산광역시":"부산", "대구광역시":"대구", "인천광역시":"인천", "광주광역시":"광주", "대전광역시":"대전", "울산광역시":"울산",
  "경기도":"경기", "충청북도":"충북", "충청남도":"충남", "전라남도":"전남", "경상북도":"경북", "경상남도":"경남"
});
const EXCLUDED_KIND = /구내식당|출장|이동 ?음식|유흥|무도/;
const CAFE_KIND = /카페|커피|비알코올/;

// Default values are only used for brand-new rows (see insertNewStores).
function normalizePlaces(places, origin = null){
  const deduped = new Map();
  (Array.isArray(places) ? places : []).forEach(place => {
    const id = String(place?.bizesId || "").trim();
    const baseName = String(place?.bizesNm || "").replace(/\s+/g, " ").trim();
    const branch = String(place?.brchNm || "").replace(/\s+/g, " ").trim();
    const latitude = Number(place?.lat), longitude = Number(place?.lon);
    // The open data hides part of some names ("***과자점"); such a store cannot be shown.
    if(/[*＊]/.test(baseName)) return;
    if(!id || !baseName || !(latitude > 32 && latitude < 40) || !(longitude > 124 && longitude < 133)) return;

    const kind = `${place?.indsMclsNm || ""} ${place?.indsSclsNm || ""}`;
    if(EXCLUDED_KIND.test(kind)) return;

    const rawCity = String(place?.ctprvnNm || "").trim();
    const city = REGION_NAMES[rawCity] || rawCity;
    const rawAddress = String(place?.rdnmAdr || place?.lnoAdr || "").trim();
    const address = rawCity && rawAddress.startsWith(rawCity) ? `${city}${rawAddress.slice(rawCity.length)}` : rawAddress;
    deduped.set(id, {
      name:branch && !baseName.endsWith(branch) ? `${baseName} ${branch}` : baseName,
      brand_name:"",
      category:CAFE_KIND.test(kind) ? "cafe" : "restaurant",
      city,
      district:String(place?.signguNm || "").trim(),
      address,
      latitude,
      longitude,
      hours:"",
      phone:"",
      notice:"",
      photo_url:"",
      status:"active",
      partnership_status:"unclaimed",
      partnership_label:"",
      provider:PROVIDER,
      provider_place_id:id,
      source_url:"",
      auto_imported:true,
      updated_at:new Date().toISOString()
    });
  });

  const rows = [...deduped.values()];
  if(origin){
    const far = new Map(rows.map(row => [row, distanceMeters(origin, row)]));
    rows.sort((a, b) => far.get(a) - far.get(b));
  }
  // The same shop can be listed twice under one name and address.
  const seen = new Set();
  return rows.filter(row => {
    const key = `${normalizeMatchText(row.name)}|${normalizeMatchText(row.address)}`;
    if(seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function normalizeMatchText(value){
  return String(value || "")
    .normalize("NFKC")
    .toLocaleLowerCase("ko-KR")
    .replace(/[^0-9a-z가-힣]/g, "");
}

function distanceMeters(a, b){
  const lat1 = Number(a?.latitude);
  const lng1 = Number(a?.longitude);
  const lat2 = Number(b?.latitude);
  const lng2 = Number(b?.longitude);
  if(![lat1,lng1,lat2,lng2].every(Number.isFinite)) return Number.POSITIVE_INFINITY;

  const rad = value => value * Math.PI / 180;
  const earth = 6371000;
  const dLat = rad(lat2 - lat1);
  const dLng = rad(lng2 - lng1);
  const x = Math.sin(dLat / 2) ** 2 +
    Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(dLng / 2) ** 2;
  return earth * 2 * Math.atan2(Math.sqrt(x), Math.sqrt(1 - x));
}

function commonPrefixLength(a, b){
  const limit = Math.min(a.length, b.length);
  let index = 0;
  while(index < limit && a[index] === b[index]) index += 1;
  return index;
}

function hasPublicIdentity(store){
  return String(store?.provider || "") === PROVIDER && Boolean(String(store?.provider_place_id || "").trim());
}

// The open data spells brand names in Hangul ("메가엠지씨커피"), maps often do not.
const NAME_ALIASES = Object.freeze([
  ["엠지씨", "mgc"], ["비에이치씨", "bhc"], ["비비큐", "bbq"], ["케이에프씨", "kfc"], ["지씨브이", "cgv"], ["씨지브이", "cgv"],
  ["파리바게뜨", "파리바게트"], ["베스킨라빈스", "배스킨라빈스"], ["뚜레주르", "뚜레쥬르"], ["앤드", "앤"]
]);

function nameKey(value){
  return NAME_ALIASES.reduce((name, [from, to]) => name.replaceAll(from, to), normalizeMatchText(value));
}

// "경기 고양시 일산동구 중산로 123, 1층" and "경기 고양시 중산로 123" are the same door.
function roadKey(value){
  const text = String(value || "").normalize("NFKC").replace(/(로)\s+(\d+번?길)/g, "$1$2");
  const match = text.match(/([가-힣0-9]+(?:로|길))\s+(\d+(?:-\d+)?)/);
  return match ? `${match[1]} ${match[2]}` : "";
}

// Lower is better, null means "not the same shop". The name must always agree:
// one building address can hold many restaurants. The same rules are used by
// sql/biteboss-1.0.9-merge-duplicates.sql.
function storeMatchScore(incoming, existing){
  if(hasPublicIdentity(existing)) return null;
  const meters = distanceMeters(incoming, existing);
  if(!Number.isFinite(meters) || meters > SAME_SHOP_MAX_M) return null;

  const incomingName = nameKey(incoming?.name);
  const existingName = nameKey(existing?.name);
  if(!incomingName || !existingName) return null;
  // Two entrances or a rough map pin can put one shop a few hundred metres apart.
  if(incomingName === existingName) return meters;

  const incomingRoad = roadKey(incoming?.address);
  const sameRoad = Boolean(incomingRoad && incomingRoad === roadKey(existing?.address));
  const [shorter, longer] = incomingName.length <= existingName.length ? [incomingName, existingName] : [existingName, incomingName];
  if(shorter.length >= 2 && longer.includes(shorter) && (sameRoad || (shorter.length >= 3 && meters <= 60))) return 1000 + meters;
  if(commonPrefixLength(incomingName, existingName) >= 3 && (sameRoad || meters <= 15)) return 2000 + meters;
  return null;
}

// Splits public rows into
//   linked:    existing stores that receive the public identity (see buildLinkPatch)
//   remaining: candidates for INSERT. Rows already known, or matching a partner
//              or deactivated store, are dropped so no second row appears.
function planStoreReconciliation(rows, existingStores){
  const incomingRows = Array.isArray(rows) ? rows : [];
  const existing = Array.isArray(existingStores) ? existingStores : [];
  const knownIds = new Set(existing.filter(hasPublicIdentity).map(store => String(store.provider_place_id)));
  const knownPlaces = new Set(existing.filter(hasPublicIdentity).map(store => `${normalizeMatchText(store.name)}|${normalizeMatchText(store.address)}`));
  const candidates = existing.filter(store => !hasPublicIdentity(store));
  const proposals = [];
  const usedRows = new Set();

  incomingRows.forEach((row, rowIndex) => {
    // A reissued id for the same shop is still the same shop.
    if(knownIds.has(String(row?.provider_place_id || "")) || knownPlaces.has(`${normalizeMatchText(row.name)}|${normalizeMatchText(row.address)}`)){
      usedRows.add(rowIndex);
      return;
    }
    candidates.forEach(store => {
      const score = storeMatchScore(row, store);
      if(score !== null) proposals.push({ rowIndex, storeId:String(store.id), score, row, store });
    });
  });

  proposals.sort((a,b) => a.score - b.score);
  const usedStores = new Set();
  const linked = [];
  proposals.forEach(match => {
    if(usedRows.has(match.rowIndex) || usedStores.has(match.storeId)) return;
    usedRows.add(match.rowIndex);
    usedStores.add(match.storeId);
    if(buildLinkPatch(match.row, match.store)) linked.push(match);
  });

  return { linked, remaining:incomingRows.filter((_, index) => !usedRows.has(index)) };
}

function buildLinkPatch(row, store){
  if(String(store?.status || "active") !== "active") return null;
  const identity = { provider:row.provider, provider_place_id:row.provider_place_id };
  if(!String(store?.provider_place_id || "").trim()) return identity;
  if(String(store?.provider || "") !== "kakao" || String(store?.partnership_status || "") === "partnered") return null;
  return {
    ...identity,
    name:row.name, address:row.address, city:row.city, district:row.district,
    latitude:row.latitude, longitude:row.longitude, phone:"", source_url:"",
    updated_at:new Date().toISOString()
  };
}

// Includes deactivated stores, which the nearby RPC leaves out.
async function getStoresInBox(env, lat, lng, radius){
  const dLat = (radius + SAME_SHOP_MAX_M) / 111000;
  const dLng = (radius + SAME_SHOP_MAX_M) / (111000 * Math.max(.2, Math.cos(lat * Math.PI / 180)));
  const rows = [];
  for(let offset = 0; offset < 10000; offset += 1000){
    const query = new URLSearchParams({
      select:"id,name,category,address,latitude,longitude,status,partnership_status,provider,provider_place_id",
      order:"id", limit:"1000", offset:String(offset)
    });
    query.append("latitude", `gte.${lat - dLat}`); query.append("latitude", `lte.${lat + dLat}`);
    query.append("longitude", `gte.${lng - dLng}`); query.append("longitude", `lte.${lng + dLng}`);
    const response = await supabaseFetch(env, `/rest/v1/biteboss_stores?${query.toString()}`, { method:"GET" });
    if(!response.ok) throw new PublicError(500, "AUTO_IMPORT_FAILED", `STORE_BOX ${await readSupabaseError(response)}`);
    const page = await response.json().catch(() => null);
    if(!Array.isArray(page)) throw new PublicError(500, "AUTO_IMPORT_FAILED", "STORE_BOX_BODY");
    rows.push(...page);
    if(page.length < 1000) break;
  }
  return rows;
}

async function linkStores(env, matches){
  let linkedCount = 0;
  for(const match of matches){
    const oldId = String(match.store?.provider_place_id || "").trim();
    const query = new URLSearchParams({ id:`eq.${match.storeId}`, provider_place_id:oldId ? `eq.${oldId}` : "is.null", select:"id" });
    // A partnership that started meanwhile must win.
    if(oldId) query.append("partnership_status", "neq.partnered");
    const response = await supabaseFetch(env, `/rest/v1/biteboss_stores?${query.toString()}`, {
      method:"PATCH",
      headers:{ "Prefer":"return=representation", "Content-Type":"application/json" },
      body:JSON.stringify(buildLinkPatch(match.row, match.store))
    });
    if(response.status === 409){
      // The public id already belongs to another store. Never create a second row.
      console.warn("BiteBoss nearby import: link conflict", match.storeId);
      continue;
    }
    if(!response.ok) throw new PublicError(500, "AUTO_IMPORT_FAILED", `STORE_LINK ${await readSupabaseError(response)}`);
    const updated = await response.json().catch(() => []);
    // 0 rows: another request changed this store first; the next sync re-evaluates.
    if(Array.isArray(updated) && updated.length > 0) linkedCount += 1;
  }
  return linkedCount;
}

async function insertNewStores(env, rows){
  if(!rows.length) return 0;
  const response = await supabaseFetch(
    env,
    "/rest/v1/biteboss_stores?on_conflict=provider,provider_place_id&select=id",
    {
      method:"POST",
      headers:{
        // ON CONFLICT DO NOTHING: an existing row is never modified.
        "Prefer":"resolution=ignore-duplicates,return=representation",
        "Content-Type":"application/json"
      },
      body:JSON.stringify(rows)
    }
  );

  if(!response.ok){
    throw new PublicError(500, "AUTO_IMPORT_FAILED", `STORE_INSERT ${await readSupabaseError(response)}`);
  }
  const inserted = await response.json().catch(() => []);
  return Array.isArray(inserted) ? inserted.length : 0;
}

async function markSynced(env, row){
  const response = await supabaseFetch(
    env,
    "/rest/v1/biteboss_place_import_cells?on_conflict=cell_key",
    {
      method:"POST",
      headers:{
        "Prefer":"resolution=merge-duplicates,return=minimal",
        "Content-Type":"application/json"
      },
      body:JSON.stringify({
        ...row,
        last_synced_at:new Date().toISOString()
      })
    }
  );

  if(!response.ok){
    throw new PublicError(500, "AUTO_IMPORT_FAILED", `SYNC_MARK ${await readSupabaseError(response)}`);
  }
}

async function supabaseFetch(env, path, options = {}){
  const headers = {
    ...keyHeaders(env.serviceRoleKey),
    ...(options.headers || {})
  };

  return fetchWithTimeout(`${env.supabaseUrl}${path}`, {
    ...options,
    headers
  }, SUPABASE_TIMEOUT_MS);
}

// Pure helpers exposed only for local regression tests.
module.exports.__test = {
  RADIUS_BUCKETS_M,
  numberInRange,
  integerInRange,
  normalizeRadius,
  makeCellKey,
  normalizePlaces,
  normalizeMatchText,
  distanceMeters,
  storeMatchScore,
  planStoreReconciliation,
  buildLinkPatch,
  isOriginAllowed,
  hashIp,
  readClientIp
};
