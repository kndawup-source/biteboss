// Store pages: /store/:slug (canonical) and /store/:id/:slug (legacy).
//
// - The response is always the real BiteBoss app shell (index.html); the
//   client reads /store/:slug and opens the same store detail view.
// - Store-specific title / description / canonical / Open Graph / JSON-LD
//   are injected server-side so crawlers see per-store metadata.
// - Legacy UUID URLs (/store/:uuid and /store/:uuid/:anything) permanently
//   redirect (308) to the canonical /store/:slug URL.
// - Only active, partnered stores are indexable. This matches /sitemap.xml.

import { readFile } from "node:fs/promises";
import { join } from "node:path";

const SUPABASE_URL = process.env.SUPABASE_URL || "https://gxwdnnrrtjvrphxpeiuq.supabase.co";
const SUPABASE_ANON_KEY = process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY || "";
// New-format keys (sb_publishable_/sb_secret_) are not JWTs and go in "apikey"
// only. Legacy JWT keys keep the Authorization header.
const keyHeaders = key => /^sb_/.test(String(key || "")) ? { apikey:key } : { apikey:key, Authorization:`Bearer ${key}` };

export const OFFICIAL_ORIGIN = "https://biteboss.dasaft.com";
const RPC_TIMEOUT_MS = 4000;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SLUG_RE = /^[a-z0-9][a-z0-9-]{0,99}$/;

export const esc = value => String(value ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const jsonForScript = value => JSON.stringify(value)
  .replace(/</g,"\\u003c")
  .replace(/\u2028/g,"\\u2028")
  .replace(/\u2029/g,"\\u2029");
export const autoSlug = id => `store-${String(id || "").replace(/-/g,"").slice(0,8).toLowerCase()}`;
const clean = (value, max = 300) => String(value ?? "").replace(/\s+/g," ").trim().slice(0,max);

export function canonicalStoreUrl(slug){
  return `${OFFICIAL_ORIGIN}/store/${encodeURIComponent(slug)}`;
}

class RpcError extends Error{
  constructor(name, status){ super(`${name}:${status}`); this.status = status; }
}

async function rpc(name, body){
  if(!SUPABASE_ANON_KEY) throw new RpcError(name, "NO_KEY");
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), RPC_TIMEOUT_MS);
  try{
    const response = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${name}`,{
      method:"POST",
      headers:{...keyHeaders(SUPABASE_ANON_KEY),"Content-Type":"application/json"},
      body:JSON.stringify(body),
      signal:controller.signal
    });
    if(!response.ok) throw new RpcError(name, response.status);
    return response.json();
  }finally{
    clearTimeout(timer);
  }
}

let shellCache = null;

async function loadShell(){
  if(shellCache) return shellCache;
  // index.html is bundled with this function (vercel.json functions.includeFiles).
  try{
    shellCache = await readFile(join(process.cwd(), "index.html"), "utf8");
    return shellCache;
  }catch{}
  // Fallback: this deployment's own static index.html, then the official origin.
  const origins = [
    process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : "",
    OFFICIAL_ORIGIN
  ].filter(Boolean);
  for(const origin of origins){
    try{
      const response = await fetch(`${origin}/index.html`,{headers:{"user-agent":"BiteBoss-Store-Shell/1.1"}});
      if(response.ok){
        shellCache = await response.text();
        return shellCache;
      }
    }catch{}
  }
  throw new Error("APP_SHELL_UNAVAILABLE");
}

function upsertHeadTag(html, pattern, tag){
  if(pattern.test(html)) return html.replace(pattern, () => tag);
  return html.replace(/<\/head>/i, () => `  ${tag}\n</head>`);
}

function businessType(category){
  const value = String(category || "").toLowerCase();
  if(value.includes("cafe") || value.includes("coffee")) return "CafeOrCoffeeShop";
  if(value.includes("restaurant")) return "Restaurant";
  return "LocalBusiness";
}

export function buildStoreStructuredData({store, canonical, cover}){
  const address = clean(store.address);
  const phone = clean(store.phone, 40);
  const lat = Number(store.latitude);
  const lng = Number(store.longitude);
  return {
    "@context":"https://schema.org",
    "@type":businessType(store.category),
    "@id":canonical,
    name:clean(store.name, 120) || "매장",
    url:canonical,
    ...(cover ? { image:[cover] } : {}),
    ...(address ? { address:{
      "@type":"PostalAddress",
      streetAddress:address,
      addressLocality:clean(store.district || store.city, 60),
      addressRegion:clean(store.city, 60),
      addressCountry:"KR"
    } } : {}),
    ...(phone ? { telephone:phone } : {}),
    ...(Number.isFinite(lat) && Number.isFinite(lng) && (lat || lng)
      ? { geo:{ "@type":"GeoCoordinates", latitude:lat, longitude:lng } }
      : {})
  };
}

function safeHttpsUrl(value){
  try{
    const url = new URL(String(value || ""));
    return url.protocol === "https:" ? url.href : "";
  }catch{
    return "";
  }
}

export function storeMetaFromDetail(detail, slug){
  const store = detail?.store || null;
  if(!store) return null;
  const photos = Array.isArray(detail?.photos) ? detail.photos : [];
  const name = clean(store.name, 120) || "매장";
  const place = [store.city, store.district].map(v => clean(v, 40)).filter(Boolean).join(" ");
  const description = clean([place, store.category, store.notice].filter(Boolean).join(" · "), 155)
    || `${name}의 Bite Boss 매장 정보입니다.`;
  const canonical = canonicalStoreUrl(slug);
  const cover = safeHttpsUrl((photos.find(p => p?.is_cover) || photos[0] || {}).image_url || store.photo_url || "");
  const indexable = String(store.status || "active") === "active" && String(store.partnership_status || "") === "partnered";
  return {
    title:`${name} | Bite Boss`,
    description,
    canonical,
    cover,
    indexable,
    structured:indexable ? buildStoreStructuredData({ store, canonical, cover }) : null
  };
}

export function injectStoreMeta(shell, meta){
  let html = String(shell || "");
  html = upsertHeadTag(html, /<title>[^<]*<\/title>/i, `<title>${esc(meta.title)}</title>`);
  html = upsertHeadTag(html, /<meta name="description" content="[^"]*"\s*\/?>/i, `<meta name="description" content="${esc(meta.description)}" />`);
  html = upsertHeadTag(html, /<meta name="robots" content="[^"]*"\s*\/?>/i, `<meta name="robots" content="${meta.indexable ? "index,follow" : "noindex,follow"}" />`);
  html = upsertHeadTag(html, /<link rel="canonical" href="[^"]*"\s*\/?>/i, `<link rel="canonical" href="${esc(meta.canonical)}" />`);
  html = upsertHeadTag(html, /<meta property="og:type" content="[^"]*"\s*\/?>/i, `<meta property="og:type" content="business.business" />`);
  html = upsertHeadTag(html, /<meta property="og:title" content="[^"]*"\s*\/?>/i, `<meta property="og:title" content="${esc(meta.title)}" />`);
  html = upsertHeadTag(html, /<meta property="og:description" content="[^"]*"\s*\/?>/i, `<meta property="og:description" content="${esc(meta.description)}" />`);
  html = upsertHeadTag(html, /<meta property="og:url" content="[^"]*"\s*\/?>/i, `<meta property="og:url" content="${esc(meta.canonical)}" />`);
  if(meta.cover){
    html = upsertHeadTag(html, /<meta property="og:image" content="[^"]*"\s*\/?>/i, `<meta property="og:image" content="${esc(meta.cover)}" />`);
  }
  if(meta.structured){
    html = upsertHeadTag(
      html,
      /<script type="application\/ld\+json" id="biteboss-store-ld">[\s\S]*?<\/script>/i,
      `<script type="application/ld+json" id="biteboss-store-ld">${jsonForScript(meta.structured)}</script>`
    );
  }
  return html;
}

// Plain HTML body for crawlers that do not run JavaScript (store name,
// address, phone, hours, signature menu). Every value is escaped. The app
// removes this block when it starts (bootstrap.js), so the SPA is unchanged.
export function storeBodyHtml(detail, meta){
  const store = detail?.store || null;
  if(!store || !meta?.indexable) return "";
  const name = clean(store.name, 120) || "매장";
  const place = [store.city, store.district].map(v => clean(v, 40)).filter(Boolean).join(" ");
  const category = clean(store.category, 40);
  const rows = [
    ["주소", clean(store.address, 200)],
    ["연락처", clean(store.phone, 40)],
    ["영업시간", clean(store.hours, 300)]
  ].filter(([, value]) => value);
  const menu = (Array.isArray(detail?.menu) ? detail.menu : [])
    .filter(item => item && item.is_active !== false && clean(item.name, 80))
    .sort((a, b) => Number(Boolean(b?.is_signature)) - Number(Boolean(a?.is_signature)) || Number(a?.sort_order || 0) - Number(b?.sort_order || 0))
    .slice(0, 10);
  const price = item => {
    const value = Number(item?.price);
    return item?.price !== null && item?.price !== "" && Number.isFinite(value) && value >= 0 ? ` · ${value.toLocaleString("ko-KR")}원` : "";
  };
  return `<section id="storeSeoContent" class="store-seo-static" aria-label="매장 정보">`
    + `<h1>${esc(name)}</h1>`
    + (place || category ? `<p>${esc([place, category].filter(Boolean).join(" · "))}</p>` : "")
    + (rows.length ? `<dl>${rows.map(([label, value]) => `<dt>${esc(label)}</dt><dd>${esc(value)}</dd>`).join("")}</dl>` : "")
    + (menu.length ? `<h2>대표 메뉴</h2><ul>${menu.map(item => `<li>${esc(clean(item.name, 80))}${esc(price(item))}${item.is_signature ? " (대표)" : ""}</li>`).join("")}</ul>` : "")
    + `<p><a href="${esc(meta.canonical)}">Bite Boss에서 ${esc(name)} 보기</a></p>`
    + `</section>`;
}

export function injectStoreBody(html, body){
  if(!body) return html;
  const marker = /<script\b[^>]*src="\/bootstrap\.js[^"]*"[^>]*><\/script>/i;
  if(marker.test(html)) return html.replace(marker, match => `${body}\n${match}`);
  return html.replace(/<\/body>/i, () => `${body}\n</body>`);
}

export function markNotFound(shell){
  return upsertHeadTag(String(shell || ""), /<meta name="robots" content="[^"]*"\s*\/?>/i, `<meta name="robots" content="noindex,follow" />`);
}

function forwardedQuery(query){
  const params = new URLSearchParams();
  Object.entries(query || {}).forEach(([key, value]) => {
    if(key === "id" || key === "slug") return;
    (Array.isArray(value) ? value : [value]).forEach(item => params.append(key, String(item ?? "")));
  });
  const text = params.toString();
  return text ? `?${text}` : "";
}

async function canonicalSlugForId(storeId){
  try{
    const seo = await rpc("biteboss_store_seo_settings",{p_store_id:storeId});
    return String(seo?.slug || autoSlug(storeId)).toLowerCase();
  }catch{
    return autoSlug(storeId);
  }
}

async function sendShell(res, status, transform, cacheControl){
  let shell;
  try{
    shell = await loadShell();
  }catch(error){
    console.error("BiteBoss store shell:", error);
    return res.status(503).send("Store page unavailable");
  }
  res.setHeader("Content-Type","text/html; charset=utf-8");
  res.setHeader("Cache-Control",cacheControl);
  return res.status(status).send(transform ? transform(shell) : shell);
}

export default async function handler(req,res){
  const id = String(req.query?.id || "").trim();
  const rawSlug = String(req.query?.slug || "").trim();
  const suffix = forwardedQuery(req.query);

  // Legacy URLs: /store/:uuid/:slug and /store/:uuid
  const legacyId = UUID_RE.test(id) ? id : (UUID_RE.test(rawSlug) ? rawSlug : "");
  if(legacyId){
    const canonicalSlug = await canonicalSlugForId(legacyId);
    return res.redirect(308,`/store/${encodeURIComponent(canonicalSlug)}${suffix}`);
  }
  if(id){
    return sendShell(res, 404, markNotFound, "public, s-maxage=60");
  }

  const requestedSlug = rawSlug.toLowerCase();
  if(!SLUG_RE.test(requestedSlug)){
    return sendShell(res, 404, markNotFound, "public, s-maxage=60");
  }

  let resolved;
  try{
    resolved = await rpc("biteboss_store_resolve_slug",{p_slug:requestedSlug});
  }catch(error){
    // Database unavailable: keep the app usable; the client resolves the slug itself.
    console.warn("BiteBoss store slug:", String(error?.message || error));
    return sendShell(res, 200, null, "public, s-maxage=15");
  }

  const storeId = String(resolved?.store_id || "");
  if(!UUID_RE.test(storeId)){
    return sendShell(res, 404, markNotFound, "public, s-maxage=60");
  }

  const canonicalSlug = String(resolved?.slug || requestedSlug).toLowerCase();
  if(canonicalSlug !== rawSlug){
    return res.redirect(308,`/store/${encodeURIComponent(canonicalSlug)}${suffix}`);
  }

  let meta = null;
  let body = "";
  try{
    const detail = await rpc("biteboss_store_detail",{p_store_id:storeId});
    meta = storeMetaFromDetail(detail, canonicalSlug);
    body = storeBodyHtml(detail, meta);
  }catch(error){
    console.warn("BiteBoss store metadata:", String(error?.message || error));
  }

  if(!meta){
    return sendShell(res, 200, null, "public, s-maxage=15");
  }
  return sendShell(res, 200, shell => injectStoreBody(injectStoreMeta(shell, meta), body), "public, s-maxage=60, stale-while-revalidate=300");
}
