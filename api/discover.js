// Public, server-rendered directory. Uses only the existing public store fields.
const ORIGIN = 'https://biteboss.dasaft.com';
const SUPABASE = process.env.SUPABASE_URL || 'https://imumpyumchvctrpmfngr.supabase.co';
const KEY = process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY || '';
const PAGE = 24;
const MAX_PAGE = 1000;
const categories = new Map([['restaurant','음식점'],['cafe','카페'],['dessert','디저트'],['bakery','베이커리'],['fastfood','패스트푸드'],['pub','펍']]);
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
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
const link=(f,label)=>`<a href="${esc(directoryPath(f))}">${esc(label)}</a>`;
export function renderDirectory(f,raw){
  const valid=raw.filter(x=>x && uuid.test(x.id) && x.status==='active' && x.partnership_status==='partnered' && typeof x.name==='string' && x.name.trim() && (!f.city||x.city===f.city) && (!f.district||x.district===f.district) && (!f.category||x.category===f.category));
  const rows=valid.slice(0,PAGE), next=valid.length>PAGE && f.page<MAX_PAGE;
  const title=[f.city,f.district,categories.get(f.category)||'제휴 매장'].filter(Boolean).join(' ');
  const canonical=ORIGIN+directoryPath(f);
  const description=`${title} 목록입니다. BiteBoss에서 공개된 매장명, 주소와 매장 상세 정보를 확인하세요.`;
  const indexable=rows.length>=2 || (rows.length>0 && !f.city && !f.category && f.page===1);
  const facets=new Map();
  for(const x of rows){
    if(!f.city && region(x.city)) facets.set('city:'+x.city,link({city:x.city,category:f.category},x.city));
    if(f.city && !f.district && region(x.district)) facets.set('district:'+x.district,link({city:f.city,district:x.district,category:f.category},x.district));
    if(!f.category && categories.has(x.category)) facets.set('category:'+x.category,link({city:f.city,district:f.district,category:x.category},categories.get(x.category)));
  }
  const cards=rows.map(x=>`<li><article><h2><a href="/store/${esc(x.id)}">${esc(x.name)}</a></h2><p>${esc(categories.get(x.category)||x.category||'매장')}</p>${x.address?`<p>${esc(x.address)}</p>`:''}<a href="/store/${esc(x.id)}">매장 상세 보기</a></article></li>`).join('');
  return {status:rows.length?200:404,html:`<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${esc(title)}${f.page>1?' '+f.page+'페이지':''} | BiteBoss</title><meta name="description" content="${esc(description)}"><meta name="robots" content="${indexable?'index,follow':'noindex,follow'}"><link rel="canonical" href="${esc(canonical)}"><meta property="og:title" content="${esc(title)} | BiteBoss"><meta property="og:description" content="${esc(description)}"><meta property="og:url" content="${esc(canonical)}"><link rel="stylesheet" href="/discover.css?v=1.0.0"></head><body><header><a class="brand" href="/">BiteBoss</a><a href="/stores">게임 매장 지도</a></header><main><nav aria-label="현재 위치">${link({},'전체 제휴 매장')}${f.city?' / '+link({city:f.city},f.city):''}${f.district?' / '+link({city:f.city,district:f.district},f.district):''}</nav><h1>${esc(title)}</h1><p>${esc(description)}</p>${facets.size?`<nav class="facets" aria-label="지역 및 업종">${[...facets.values()].join('')}</nav>`:''}<p>${f.page}페이지 · ${rows.length}개 매장 표시</p>${rows.length?`<ul class="stores">${cards}</ul>`:'<p>현재 표시할 제휴 매장이 없습니다.</p>'}<nav class="pagination" aria-label="페이지 이동">${f.page>1?link({...f,page:f.page-1},'이전 페이지'):''}${next?link({...f,page:f.page+1},'다음 페이지'):''}</nav></main><footer><a href="/privacy-policy.html">개인정보처리방침</a> · <a href="/support.html">고객지원</a></footer></body></html>`};
}
export default async function handler(req,res){
  if(req.method && !['GET','HEAD'].includes(req.method)){res.setHeader('Allow','GET, HEAD');return res.status(405).send('Method not allowed');}
  res.setHeader('Content-Type','text/html; charset=utf-8');
  const f=parseFilters(req.query);
  if(!f){res.setHeader('X-Robots-Tag','noindex');return res.status(404).send('Not found');}
  try{
    if(!KEY) throw new Error('Missing public API key');
    const response=await fetch(`${SUPABASE}/rest/v1/biteboss_stores?${queryFor(f)}`,{headers:{apikey:KEY,Authorization:`Bearer ${KEY}`},signal:AbortSignal.timeout(5000)});
    if(!response.ok) throw new Error('Directory unavailable');
    const raw=await response.json();
    if(!Array.isArray(raw)) throw new Error('Invalid directory response');
    const page=renderDirectory(f,raw);
    res.setHeader('Cache-Control','public, s-maxage=60, stale-while-revalidate=120');
    return res.status(page.status).send(page.html);
  }catch{res.setHeader('Cache-Control','no-store');res.setHeader('Retry-After','60');return res.status(503).send('매장 목록을 불러올 수 없습니다. 잠시 후 다시 시도해주세요.');}
}
