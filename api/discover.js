// Public, server-rendered directory. Uses only the existing public store fields.
// Store links point at the canonical /store/:slug address (same slug rule as
// /sitemap.xml and /store/:slug). discover.css follows the app build version
// read from index.html (bundled via vercel.json functions.includeFiles).
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

const ORIGIN = 'https://biteboss.dasaft.com';
const SUPABASE = process.env.SUPABASE_URL || 'https://gxwdnnrrtjvrphxpeiuq.supabase.co';
const KEY = process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY || '';
// New-format keys (sb_publishable_/sb_secret_) are not JWTs and go in "apikey"
// only. Legacy JWT keys keep the Authorization header.
const keyHeaders = key => /^sb_/.test(String(key || "")) ? { apikey:key } : { apikey:key, Authorization:`Bearer ${key}` };

const PAGE = 24;
const MAX_PAGE = 1000;
const categories = new Map([['restaurant','음식점'],['cafe','카페'],['dessert','디저트'],['bakery','베이커리'],['fastfood','패스트푸드'],['pub','펍']]);
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SLUG_RE = /^[a-z0-9][a-z0-9-]{0,99}$/; // same rule as api/store-seo.js
const BUILD_RE = /<meta\s+name="biteboss-build"\s+content="([0-9]+(?:\.[0-9]+){1,3})"\s*\/?>/i;
const esc = v => String(v ?? '').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const region = v => typeof v === 'string' && /^[\p{L}\p{N} -]{1,60}$/u.test(v) && v===v.trim();

export function parseFilters(q={}){
  const {city='',district='',category='',page='1'} = q;
  if(typeof city !== 'string' || typeof district !== 'string' || typeof category !== 'string' || (city && !region(city)) || (district && (!city || !region(district))) || (category && !categories.has(category))) return null;
  if(typeof page !== 'string' || !/^[1-9]\d{0,3}$/.test(page) || Number(page)>MAX_PAGE) return null;
  return {city,district,category,page:Number(page)};
}
export function directoryPath(f={}){
  const p=new URLSearchParams();
  for(const k of ['city','district','category']) if(f[k]) p.set(k,f[k]);
  if(f.page>1) p.set('page',String(f.page));
  return '/discover'+(p.size?'?'+p.toString():'');
}
export function queryFor(f){
  const p=new URLSearchParams({select:'id,name,city,district,category,address,status,partnership_status',status:'eq.active',partnership_status:'eq.partnered',order:'id.asc',offset:String((f.page-1)*PAGE),limit:String(PAGE+1)});
  for(const k of ['city','district','category']) if(f[k]) p.set(k,'eq.'+f[k]);
  return p;
}

// Canonical store path. Without a verified slug the legacy /store/:uuid
// address is used; /store/:uuid answers with a 308 to the canonical slug.
export function storePath(id, slugs){
  const slug = slugs instanceof Map ? slugs.get(String(id).toLowerCase()) : undefined;
  if(typeof slug === 'string' && SLUG_RE.test(slug)) return '/store/'+encodeURIComponent(slug);
  return '/store/'+encodeURIComponent(String(id).toLowerCase());
}

export function buildVersionFrom(html){
  const m = BUILD_RE.exec(String(html || ''));
  return m ? m[1] : '';
}
export function cssHref(version){
  return version ? `/discover.css?v=${encodeURIComponent(version)}` : '/discover.css';
}

let buildCache = null;
export async function loadBuildVersion(read = () => readFile(join(process.cwd(), 'index.html'), 'utf8')){
  if(buildCache !== null) return buildCache;
  try{ buildCache = buildVersionFrom(await read()); }
  catch{ buildCache = ''; }
  return buildCache;
}
export function resetBuildVersionCache(){ buildCache = null; }

const link=(f,label)=>`<a href="${esc(directoryPath(f))}">${esc(label)}</a>`;
export function renderDirectory(f,raw,options={}){
  const slugs = options.slugs instanceof Map ? options.slugs : new Map();
  const css = cssHref(options.version || '');
  const valid=raw.filter(x=>x && uuid.test(x.id) && x.status==='active' && x.partnership_status==='partnered' && typeof x.name==='string' && x.name.trim() && (!f.city||x.city===f.city) && (!f.district||x.district===f.district) && (!f.category||x.category===f.category));
  const rows=valid.slice(0,PAGE), next=valid.length>PAGE && f.page<MAX_PAGE;
  const title=[f.city,f.district,categories.get(f.category)||'제휴 매장'].filter(Boolean).join(' ');
  const canonical=ORIGIN+directoryPath(f);
  const description=`${title} 목록입니다. Bite Boss에서 혜택과 매장 정보를 확인하세요.`;
  const indexable=rows.length>=2 || (rows.length>0 && !f.city && !f.category && f.page===1);
  const facets=new Map();
  for(const x of rows){
    if(!f.city && region(x.city)) facets.set('city:'+x.city,link({city:x.city,category:f.category},x.city));
    if(f.city && !f.district && region(x.district)) facets.set('district:'+x.district,link({city:f.city,district:x.district,category:f.category},x.district));
    if(!f.category && categories.has(x.category)) facets.set('category:'+x.category,link({city:f.city,district:f.district,category:x.category},categories.get(x.category)));
  }
  const cards=rows.map(x=>{const href=esc(storePath(x.id,slugs));return `<li><article><h2><a href="${href}">${esc(x.name)}</a></h2><p>${esc(categories.get(x.category)||x.category||'매장')}</p>${x.address?`<p>${esc(x.address)}</p>`:''}<a href="${href}">매장 상세 보기</a></article></li>`;}).join('');
  return {status:rows.length?200:404,rows,html:`<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${esc(title)}${f.page>1?' '+f.page+'페이지':''} | Bite Boss</title><meta name="description" content="${esc(description)}"><meta name="robots" content="${indexable?'index,follow':'noindex,follow'}"><link rel="canonical" href="${esc(canonical)}"><meta property="og:title" content="${esc(title)} | Bite Boss"><meta property="og:description" content="${esc(description)}"><meta property="og:url" content="${esc(canonical)}"><meta property="og:image" content="${ORIGIN}/brand/share.jpg"><meta name="theme-color" content="#ffffff"><link rel="icon" type="image/png" href="/brand/icon-192.png"><link rel="stylesheet" href="${esc(css)}"></head><body><header><a class="brand" href="/">Bite Boss</a><a href="/partners.html">매장 제휴 안내</a></header><main><nav aria-label="현재 위치">${link({},'전체 제휴 매장')}${f.city?' / '+link({city:f.city},f.city):''}${f.district?' / '+link({city:f.city,district:f.district},f.district):''}</nav><h1>${esc(title)}</h1><p>${esc(description)}</p>${facets.size?`<nav class="facets" aria-label="지역 및 업종">${[...facets.values()].join('')}</nav>`:''}${f.page>1?`<p>${f.page}페이지</p>`:""}${rows.length?`<ul class="stores">${cards}</ul>`:'<p>현재 표시할 제휴 매장이 없습니다.</p>'}<nav class="pagination" aria-label="페이지 이동">${f.page>1?link({...f,page:f.page-1},'이전 페이지'):''}${next?link({...f,page:f.page+1},'다음 페이지'):''}</nav></main><footer><a href="/terms.html">이용약관</a> · <a href="/privacy-policy.html">개인정보 처리방침</a> · <a href="/support.html">고객지원</a></footer></body></html>`};
}

// One RPC for the whole page (biteboss-1.0.1-stabilization.sql). Any failure
// returns an empty map: links then use /store/:uuid, which still resolves.
export async function fetchSlugs(ids, fetchImpl = fetch){
  const list = ids.filter(id => uuid.test(id)).slice(0, 100);
  const out = new Map();
  if(!list.length || !KEY) return out;
  try{
    const response = await fetchImpl(`${SUPABASE}/rest/v1/rpc/biteboss_store_slugs_v101`,{
      method:'POST',
      headers:{...keyHeaders(KEY),'Content-Type':'application/json'},
      body:JSON.stringify({p_ids:list}),
      signal:AbortSignal.timeout(3000)
    });
    if(!response.ok) return out;
    const rows = await response.json();
    if(!Array.isArray(rows)) return out;
    const wanted = new Set(list.map(id => id.toLowerCase()));
    for(const row of rows){
      const id = String(row?.id || '').toLowerCase();
      const slug = String(row?.slug || '').toLowerCase();
      if(wanted.has(id) && SLUG_RE.test(slug)) out.set(id, slug);
    }
  }catch{}
  return out;
}

export default async function handler(req,res){
  if(req.method && !['GET','HEAD'].includes(req.method)){res.setHeader('Allow','GET, HEAD');return res.status(405).send('Method not allowed');}
  res.setHeader('Content-Type','text/html; charset=utf-8');
  const f=parseFilters(req.query);
  if(!f){res.setHeader('X-Robots-Tag','noindex');return res.status(404).send('Not found');}
  try{
    if(!KEY) throw new Error('Missing public API key');
    const [response, version]=await Promise.all([
      fetch(`${SUPABASE}/rest/v1/biteboss_stores?${queryFor(f)}`,{headers:keyHeaders(KEY),signal:AbortSignal.timeout(5000)}),
      loadBuildVersion()
    ]);
    if(!response.ok) throw new Error('Directory unavailable');
    const raw=await response.json();
    if(!Array.isArray(raw)) throw new Error('Invalid directory response');
    const first=renderDirectory(f,raw,{version});
    const slugs=await fetchSlugs(first.rows.map(x=>x.id));
    const page=slugs.size?renderDirectory(f,raw,{version,slugs}):first;
    res.setHeader('Cache-Control','public, s-maxage=60, stale-while-revalidate=120');
    return res.status(page.status).send(page.html);
  }catch{res.setHeader('Cache-Control','no-store');res.setHeader('Retry-After','60');return res.status(503).send('매장 목록을 불러올 수 없습니다. 잠시 후 다시 시도해주세요.');}
}
