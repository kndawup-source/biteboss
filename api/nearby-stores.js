// Vercel Serverless Function
// GitHub path: /api/nearby-stores.js
//
// Required Vercel Environment Variables:
//   KAKAO_REST_API_KEY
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
// 82.89 data-protection contract
// - Auto import only INSERTS brand-new Kakao places (ON CONFLICT DO NOTHING).
//   Existing rows are never overwritten: partnership, status, notice, photo,
//   hours, brand, name, address, phone and coordinates stay as operated.
// - A manually registered store that matches a Kakao place only receives the
//   provider identity (provider / provider_place_id) when it has none yet.
// - Each sync cell is protected by an atomic DB lock
//   (biteboss_import_cell_acquire_v8289) so concurrent requests cannot import
//   the same area twice.
// - Per-user, per-IP and service-wide rate limits are enforced atomically in
//   the DB (biteboss_api_rate_check_v8289). If the guard RPCs are missing the
//   import fails closed instead of calling Kakao without limits.

const crypto = require("node:crypto");
// New-format keys (sb_publishable_/sb_secret_) are not JWTs and go in "apikey"
// only. Legacy JWT keys keep the Authorization header.
const keyHeaders = key => /^sb_/.test(String(key || "")) ? { apikey:key } : { apikey:key, Authorization:`Bearer ${key}` };


const KAKAO_CATEGORY_CODES = ["FD6", "CE7"]; // restaurant, cafe

const SYNC_TTL_MINUTES = 120;
const CELL_LOCK_SECONDS = 30;

// Kakao Local category search supports up to 15 results per page.
const KAKAO_PAGE_SIZE = 15;
const KAKAO_MAX_PAGES = 3;

// The client may request any radius inside the accepted range, but the
// server only ever searches one of these buckets. This keeps the cell cache
// effective (radius 999/1000/1001 no longer create separate cache keys).
const RADIUS_BUCKETS_M = Object.freeze([300, 500, 1000, 2000]);
const RADIUS_MIN_M = 300;
const RADIUS_MAX_M = 2000;

const KAKAO_TIMEOUT_MS = 4000;
const SUPABASE_TIMEOUT_MS = 5000;
const KAKAO_TOTAL_BUDGET_MS = 7000;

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

    // Only requests that would really call Kakao consume import quota.
    const importGate = await checkRateLimits(env, [
      { key:`nearby:import:user:${userId}`, window_seconds:3600, limit:20 },
      ...(ipBucket ? [{ key:`nearby:import:ip:${ipBucket}`, window_seconds:3600, limit:60 }] : []),
      { key:"nearby:import:global", window_seconds:3600, limit:env.globalImportLimit }
    ]);
    if(!importGate.allowed){
      await releaseCellLock(env, cellKey, lockToken, false);
      lockToken = "";
      res.setHeader("Retry-After", "3600");
      return res.status(429).json({ error:"RATE_LIMITED" });
    }

    const existingNearby = await getExistingNearbyStores(env, lat, lng, radius);
    const places = await fetchKakaoPlaces(env.kakaoKey, lat, lng, radius);
    const rows = normalizePlaces(places);

    let insertedCount = 0;
    let linkedCount = 0;

    if(rows.length){
      const existingIdentities = await getStoreIdentityRows(
        env,
        existingNearby.map(store => store?.id).filter(Boolean)
      );
      const { linked, remaining } = planStoreReconciliation(rows, existingIdentities);

      if(linked.length){
        linkedCount = await linkManualStores(env, linked);
      }
      if(remaining.length){
        insertedCount = await insertNewStores(env, remaining);
      }
    }

    const refreshedNearby = await getExistingNearbyStores(env, lat, lng, radius);

    await releaseCellLock(env, cellKey, lockToken, true);
    lockToken = "";

    await markSynced(env, {
      cell_key:cellKey,
      provider:"kakao",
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
    kakaoKey:process.env.KAKAO_REST_API_KEY,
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
  return `kakao:${lat.toFixed(3)}:${lng.toFixed(3)}:${radius}`;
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

async function fetchKakaoPlaces(kakaoKey, lat, lng, radius){
  const deadline = Date.now() + KAKAO_TOTAL_BUDGET_MS;
  const categoryResults = await Promise.all(
    KAKAO_CATEGORY_CODES.map(categoryCode =>
      fetchKakaoCategoryPages(kakaoKey, categoryCode, lat, lng, radius, deadline)
    )
  );

  const deduped = new Map();

  categoryResults.flat().forEach(place => {
    const id = String(place?.id || "").trim();
    if(id) deduped.set(id, place);
  });

  return [...deduped.values()];
}

async function fetchKakaoCategoryPages(kakaoKey, categoryCode, lat, lng, radius, deadline){
  const collected = [];

  for(let page = 1; page <= KAKAO_MAX_PAGES; page += 1){
    const remainingMs = deadline - Date.now();
    if(page > 1 && remainingMs < 500) break;

    const query = new URLSearchParams({
      category_group_code:categoryCode,
      x:String(lng),
      y:String(lat),
      radius:String(radius),
      size:String(KAKAO_PAGE_SIZE),
      page:String(page),
      sort:"distance"
    });

    let response;
    try{
      response = await fetchWithTimeout(
        `https://dapi.kakao.com/v2/local/search/category.json?${query.toString()}`,
        { headers:{ "Authorization":`KakaoAK ${kakaoKey}`, "Accept":"application/json" } },
        Math.max(500, Math.min(KAKAO_TIMEOUT_MS, remainingMs))
      );
    }catch(error){
      // Later pages are best effort; the first page must succeed.
      if(page > 1) break;
      throw error;
    }

    if(!response.ok){
      if(page > 1) break;
      const code = response.status === 429 ? "UPSTREAM_RATE_LIMITED" : "UPSTREAM_UNAVAILABLE";
      throw new PublicError(response.status === 429 ? 503 : 502, code, `KAKAO_${categoryCode}_${response.status}`);
    }

    const payload = await response.json().catch(() => null);
    const documents = Array.isArray(payload?.documents) ? payload.documents : [];

    collected.push(...documents);

    if(payload?.meta?.is_end === true || documents.length === 0){
      break;
    }
  }

  return collected;
}

// Default values are only used for brand-new rows (see insertNewStores).
function normalizePlaces(places){
  const deduped = new Map();

  places.forEach(place => {
    const providerPlaceId = String(place?.id || "").trim();
    const name = String(place?.place_name || "").trim();
    const address = String(
      place?.road_address_name ||
      place?.address_name ||
      ""
    ).trim();

    const latitude = Number(place?.y);
    const longitude = Number(place?.x);

    if(
      !providerPlaceId ||
      !name ||
      !Number.isFinite(latitude) ||
      !Number.isFinite(longitude)
    ){
      return;
    }

    const addressParts = String(place?.address_name || address)
      .split(/\s+/)
      .filter(Boolean);

    const categoryGroup = String(place?.category_group_code || "");
    const category = categoryGroup === "CE7"
      ? "cafe"
      : "restaurant";

    deduped.set(providerPlaceId, {
      name,
      brand_name:"",
      category,
      city:addressParts[0] || "",
      district:addressParts[1] || "",
      address,
      latitude,
      longitude,
      hours:"",
      phone:String(place?.phone || "").trim(),
      notice:"",
      photo_url:"",
      status:"active",
      partnership_status:"unclaimed",
      partnership_label:"",
      provider:"kakao",
      provider_place_id:providerPlaceId,
      source_url:String(place?.place_url || "").trim(),
      auto_imported:true,
      updated_at:new Date().toISOString()
    });
  });

  return [...deduped.values()];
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

function manualMatchScore(incoming, existing){
  if(String(existing?.provider_place_id || "").trim()) return null;
  if(String(existing?.status || "active") !== "active") return null;
  if(existing?.category && incoming?.category && String(existing.category) !== String(incoming.category)) return null;

  const meters = distanceMeters(incoming, existing);
  if(!Number.isFinite(meters) || meters > 80) return null;

  const incomingName = normalizeMatchText(incoming?.name);
  const existingName = normalizeMatchText(existing?.name);
  const incomingAddress = normalizeMatchText(incoming?.address);
  const existingAddress = normalizeMatchText(existing?.address);
  if(!incomingName || !existingName) return null;

  if(incomingAddress && existingAddress && incomingAddress === existingAddress){
    return meters;
  }
  if(incomingName === existingName && meters <= 60){
    return 100 + meters;
  }

  const shorter = incomingName.length <= existingName.length ? incomingName : existingName;
  const longer = shorter === incomingName ? existingName : incomingName;
  if(shorter.length >= 3 && longer.includes(shorter) && meters <= 35){
    return 200 + meters;
  }
  if(commonPrefixLength(incomingName, existingName) >= 3 && meters <= 25){
    return 300 + meters;
  }
  return null;
}

// Splits Kakao rows into
//   linked:    manual stores (no provider id) that should receive the Kakao identity
//   remaining: rows that are candidates for INSERT. Rows whose Kakao id is
//              already known are dropped here and additionally protected by
//              ON CONFLICT DO NOTHING in insertNewStores.
function planStoreReconciliation(rows, existingStores){
  const incomingRows = Array.isArray(rows) ? rows : [];
  const existing = Array.isArray(existingStores) ? existingStores : [];
  const exactProviderIds = new Set(
    existing
      .filter(store => String(store?.provider || "") === "kakao" && String(store?.provider_place_id || "").trim())
      .map(store => String(store.provider_place_id))
  );
  const manualStores = existing.filter(store => !String(store?.provider_place_id || "").trim());
  const proposals = [];
  const knownRows = new Set();

  incomingRows.forEach((row, rowIndex) => {
    if(exactProviderIds.has(String(row?.provider_place_id || ""))){
      knownRows.add(rowIndex);
      return;
    }
    manualStores.forEach(store => {
      const score = manualMatchScore(row, store);
      if(score !== null){
        proposals.push({ rowIndex, storeId:String(store.id), score, row, store });
      }
    });
  });

  proposals.sort((a,b) => a.score - b.score);
  const usedRows = new Set();
  const usedStores = new Set();
  const linked = [];

  proposals.forEach(match => {
    if(usedRows.has(match.rowIndex) || usedStores.has(match.storeId)) return;
    usedRows.add(match.rowIndex);
    usedStores.add(match.storeId);
    linked.push(match);
  });

  return {
    linked,
    remaining:incomingRows.filter((_, index) => !usedRows.has(index) && !knownRows.has(index))
  };
}

// Only identity columns are written to an existing store. Name, address,
// phone, coordinates, category, partnership and status stay untouched.
function buildManualLinkPatch(row){
  return {
    provider:row.provider,
    provider_place_id:row.provider_place_id
  };
}

async function getStoreIdentityRows(env, ids){
  const uniqueIds = [...new Set((Array.isArray(ids) ? ids : []).map(String).filter(Boolean))];
  if(!uniqueIds.length) return [];

  const rows = [];
  for(let offset = 0; offset < uniqueIds.length; offset += 100){
    const chunk = uniqueIds.slice(offset, offset + 100);
    const query = new URLSearchParams({
      select:"id,name,category,city,district,address,latitude,longitude,status,provider,provider_place_id,auto_imported",
      id:`in.(${chunk.join(",")})`
    });
    const response = await supabaseFetch(env, `/rest/v1/biteboss_stores?${query.toString()}`, { method:"GET" });
    if(!response.ok){
      throw new PublicError(500, "AUTO_IMPORT_FAILED", `STORE_IDENTITY ${await readSupabaseError(response)}`);
    }
    const page = await response.json().catch(() => []);
    if(Array.isArray(page)) rows.push(...page);
  }
  return rows;
}

async function linkManualStores(env, matches){
  let linkedCount = 0;

  for(const match of matches){
    const query = new URLSearchParams({
      id:`eq.${match.storeId}`,
      provider_place_id:"is.null",
      select:"id"
    });
    const response = await supabaseFetch(env, `/rest/v1/biteboss_stores?${query.toString()}`, {
      method:"PATCH",
      headers:{
        "Prefer":"return=representation",
        "Content-Type":"application/json"
      },
      body:JSON.stringify(buildManualLinkPatch(match.row))
    });

    if(response.status === 409){
      // The Kakao id already belongs to another store. Never create a second row.
      console.warn("BiteBoss nearby import: link conflict", match.storeId);
      continue;
    }
    if(!response.ok){
      throw new PublicError(500, "AUTO_IMPORT_FAILED", `STORE_LINK ${await readSupabaseError(response)}`);
    }

    const updated = await response.json().catch(() => []);
    // 0 rows: another request linked this store first. The next sync
    // re-evaluates; we intentionally do NOT insert a duplicate row here.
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
  manualMatchScore,
  planStoreReconciliation,
  buildManualLinkPatch,
  isOriginAllowed,
  hashIp,
  readClientIp
};
