// /sitemap.xml  -> active + partnered stores, canonical /store/:slug URLs.
//
// 82.89: the per-store SEO RPC fan-out (N+1) is replaced by one paginated RPC
// (biteboss_sitemap_stores_v8289, 1,000 rows per call). Above 45,000 URLs a
// sitemap index is served and each part is available as /sitemap.xml?page=N.
// If the migration has not been applied yet, a bounded-concurrency legacy
// path keeps the sitemap working.

const SUPABASE_URL = process.env.SUPABASE_URL || "https://gxwdnnrrtjvrphxpeiuq.supabase.co";
const KEY = process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY || "";
// New-format keys (sb_publishable_/sb_secret_) are not JWTs and go in "apikey"
// only. Legacy JWT keys keep the Authorization header.
const keyHeaders = key => /^sb_/.test(String(key || "")) ? { apikey:key } : { apikey:key, Authorization:`Bearer ${key}` };

const OFFICIAL_ORIGIN = "https://biteboss.dasaft.com";
export const DB_PAGE_SIZE = 1000;
export const URLS_PER_SITEMAP = 45000;
const TIMEOUT_MS = 5000;
const LEGACY_CONCURRENCY = 6;

const esc = v => String(v ?? "").replace(/[<>&'"]/g, c => ({"<":"&lt;",">":"&gt;","&":"&amp;","'":"&apos;",'"':"&quot;"}[c]));
export const autoSlug = id => `store-${String(id || "").replace(/-/g,"").slice(0,8).toLowerCase()}`;

async function supabase(path, options = {}){
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try{
    return await fetch(`${SUPABASE_URL}${path}`,{
      ...options,
      headers:{ ...keyHeaders(KEY), ...(options.headers || {}) },
      signal:controller.signal
    });
  }finally{
    clearTimeout(timer);
  }
}

class MissingRpc extends Error{}

async function rpcPage(offset, limit){
  const response = await supabase("/rest/v1/rpc/biteboss_sitemap_stores_v8289",{
    method:"POST",
    headers:{ "Content-Type":"application/json" },
    body:JSON.stringify({ p_offset:offset, p_limit:limit })
  });
  if(response.status === 404) throw new MissingRpc("biteboss_sitemap_stores_v8289");
  if(!response.ok) throw new Error(`SITEMAP_RPC_${response.status}`);
  const rows = await response.json();
  return Array.isArray(rows) ? rows : [];
}

async function legacyPage(offset, limit){
  const query = new URLSearchParams({
    select:"id,updated_at",
    status:"eq.active",
    partnership_status:"eq.partnered",
    order:"id.asc",
    offset:String(offset),
    limit:String(limit)
  });
  const response = await supabase(`/rest/v1/biteboss_stores?${query.toString()}`);
  if(!response.ok) throw new Error(`SITEMAP_STORES_${response.status}`);
  const rows = await response.json();
  const list = Array.isArray(rows) ? rows : [];
  const out = new Array(list.length);
  let cursor = 0;
  const worker = async () => {
    while(cursor < list.length){
      const index = cursor++;
      const row = list[index];
      let slug = autoSlug(row.id);
      try{
        const sr = await supabase("/rest/v1/rpc/biteboss_store_seo_settings",{
          method:"POST",
          headers:{ "Content-Type":"application/json" },
          body:JSON.stringify({ p_store_id:row.id })
        });
        if(sr.ok){
          const seo = await sr.json();
          if(seo?.slug) slug = String(seo.slug);
        }
      }catch{}
      out[index] = { ...row, slug };
    }
  };
  await Promise.all(Array.from({ length:Math.min(LEGACY_CONCURRENCY, list.length) }, worker));
  return out;
}

async function countStores(){
  const query = new URLSearchParams({ select:"id", status:"eq.active", partnership_status:"eq.partnered" });
  const response = await supabase(`/rest/v1/biteboss_stores?${query.toString()}`,{
    method:"HEAD",
    headers:{ Prefer:"count=exact", Range:"0-0" }
  });
  const range = response.headers.get("content-range") || "";
  const total = Number(range.split("/")[1]);
  return Number.isFinite(total) ? total : null;
}

// Reads [start, start+count) store rows using DB pages of DB_PAGE_SIZE.
export async function collectRows(start, count, fetchPage){
  const rows = [];
  let offset = start;
  while(rows.length < count){
    const limit = Math.min(DB_PAGE_SIZE, count - rows.length);
    const page = await fetchPage(offset, limit);
    rows.push(...page);
    if(page.length < limit) break;
    offset += page.length;
  }
  return rows;
}

export function renderUrlset(rows, includeDirectory = false){
  const seen = new Set();
  const items = rows.map(x => {
    const slug = String(x?.slug || autoSlug(x?.id)).toLowerCase();
    if(!slug || seen.has(slug)) return "";
    seen.add(slug);
    let lastmod = "";
    if(x?.updated_at){
      const date = new Date(x.updated_at);
      if(!Number.isNaN(date.getTime())) lastmod = `<lastmod>${esc(date.toISOString())}</lastmod>`;
    }
    return `<url><loc>${esc(`${OFFICIAL_ORIGIN}/store/${encodeURIComponent(slug)}`)}</loc>${lastmod}</url>`;
  }).join("");
  return `<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${includeDirectory && rows.length ? `<url><loc>${OFFICIAL_ORIGIN}/discover</loc></url>` : ""}${items}</urlset>`;
}

export function renderIndex(pages){
  const items = Array.from({ length:pages }, (_, i) => `<sitemap><loc>${esc(`${OFFICIAL_ORIGIN}/sitemap.xml?page=${i + 1}`)}</loc></sitemap>`).join("");
  return `<?xml version="1.0" encoding="UTF-8"?><sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${items}</sitemapindex>`;
}

export default async function handler(req,res){
  if(!KEY) return res.status(500).send("Missing configuration");
  res.setHeader("Content-Type","application/xml; charset=utf-8");

  const requestedPage = Math.round(Number(req.query?.page || 0));
  const pageNumber = Number.isFinite(requestedPage) && requestedPage > 0 ? requestedPage : 0;

  try{
    if(!pageNumber){
      const total = await countStores().catch(() => null);
      if(total !== null && total > URLS_PER_SITEMAP){
        res.setHeader("Cache-Control","public, s-maxage=3600, stale-while-revalidate=86400");
        return res.status(200).send(renderIndex(Math.ceil(total / URLS_PER_SITEMAP)));
      }
    }

    const start = Math.max(0, (pageNumber || 1) - 1) * URLS_PER_SITEMAP;
    let rows;
    try{
      rows = await collectRows(start, URLS_PER_SITEMAP, rpcPage);
    }catch(error){
      if(!(error instanceof MissingRpc)) throw error;
      console.warn("BiteBoss sitemap: migration 82.89 not applied, using legacy path");
      rows = await collectRows(start, URLS_PER_SITEMAP, legacyPage);
    }

    res.setHeader("Cache-Control","public, s-maxage=3600, stale-while-revalidate=86400");
    return res.status(200).send(renderUrlset(rows, !pageNumber || pageNumber === 1));
  }catch(error){
    console.error("BiteBoss sitemap:", String(error?.message || error));
    res.setHeader("Cache-Control","no-store");
    return res.status(503).send("Sitemap unavailable");
  }
}
