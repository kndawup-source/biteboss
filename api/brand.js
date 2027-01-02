// Public brand assets managed in the admin ("브랜드·회사 정보").
//   /brand/icon-192.png, icon-512.png, icon-maskable.png, apple-touch-icon.png
//   /brand/share.jpg, /brand/manifest.webmanifest, /brand/company.json
// Stable addresses: crawlers and phones keep working when the picture changes.

const SUPABASE_URL = String(process.env.SUPABASE_URL || "https://gxwdnnrrtjvrphxpeiuq.supabase.co").replace(/\/+$/, "");
const KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_ANON_KEY || "";
const PUBLIC_PREFIX = `${SUPABASE_URL}/storage/v1/object/public/biteboss-assets/`;
const MAX_BYTES = 6 * 1024 * 1024;
const IMAGES = {
  "icon-192.png":["icon_192", "/icon-default-192.png"],
  "icon-512.png":["icon_512", "/icon-default-512.png"],
  "icon-maskable.png":["icon_maskable", "/icon-default-512.png"],
  "apple-touch-icon.png":["icon_180", "/icon-default-192.png"],
  "share.jpg":["share", ""] // 올린 이미지가 없으면 그림 없이 공유한다
};
const COMPANY_FIELDS = ["operator", "representative", "business_number", "mail_order_number", "email", "phone", "address", "privacy_officer", "location_officer", "data_region", "price_partner", "price_pro"];
const DEFAULT_COMPANY = { operator:"DASAFT", representative:"강찬희", email:"aufdass@gmail.com", data_region:"싱가포르(Supabase), 싱가포르·미국(Vercel), 미국(Apple)" };

async function loadBrand(){
  if(!KEY) return {};
  const headers = /^sb_/.test(KEY) ? { apikey:KEY } : { apikey:KEY, Authorization:`Bearer ${KEY}` };
  const response = await fetch(`${SUPABASE_URL}/rest/v1/biteboss_app_config?key=eq.brand_settings&select=value`, { headers, signal:AbortSignal.timeout(4000) });
  if(!response.ok) throw new Error(`BRAND_CONFIG_${response.status}`);
  const value = (await response.json())?.[0]?.value;
  return value && typeof value === "object" && !Array.isArray(value) ? value : {};
}

function companyFrom(brand){
  const out = { ...DEFAULT_COMPANY };
  for(const key of COMPANY_FIELDS){
    const value = String(brand?.company?.[key] ?? "").replace(/\s+/g, " ").trim().slice(0, 120);
    if(value) out[key] = value;
  }
  return out;
}

function manifestFrom(){
  return {
    name:"Bite Boss", short_name:"Bite Boss", lang:"ko", id:"/", start_url:"/", scope:"/", display:"standalone",
    background_color:"#f1f1f3", theme_color:"#000000", description:"찍고, 점령하고, 보스가 돼.",
    icons:[
      { src:"/brand/icon-192.png", sizes:"192x192", type:"image/png", purpose:"any" },
      { src:"/brand/icon-512.png", sizes:"512x512", type:"image/png", purpose:"any" },
      { src:"/brand/icon-maskable.png", sizes:"512x512", type:"image/png", purpose:"maskable" }
    ]
  };
}

module.exports = async function handler(req, res){
  if(!["GET", "HEAD"].includes(req.method || "GET")){ res.setHeader("Allow", "GET, HEAD"); return res.status(405).send("Method not allowed"); }
  const file = String(req.query?.file || "");
  const fresh = "public, max-age=300, s-maxage=300, stale-while-revalidate=600";

  if(file === "manifest.webmanifest"){
    res.setHeader("Content-Type", "application/manifest+json; charset=utf-8");
    res.setHeader("Cache-Control", fresh);
    return res.status(200).send(JSON.stringify(manifestFrom()));
  }
  if(file !== "company.json" && !Object.hasOwn(IMAGES, file)) return res.status(404).send("Not found");

  let brand = {}, cache = fresh;
  try{ brand = await loadBrand(); }
  catch(error){ console.error("BiteBoss brand:", String(error?.message || error)); cache = "public, max-age=30, s-maxage=30"; }

  if(file === "company.json"){
    res.setHeader("Access-Control-Allow-Origin", "*"); // public business information
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.setHeader("Cache-Control", cache);
    return res.status(200).send(JSON.stringify(companyFrom(brand)));
  }

  const [key, fallback] = IMAGES[file];
  const url = String(brand[key] || "");
  // Only pictures from this project's own public bucket are ever fetched.
  if(url.startsWith(PUBLIC_PREFIX) && !url.includes("..")){
    try{
      const image = await fetch(url, { signal:AbortSignal.timeout(6000) });
      const type = String(image.headers.get("content-type") || "").split(";")[0];
      if(image.ok && ["image/png", "image/jpeg", "image/webp"].includes(type)){
        const body = Buffer.from(await image.arrayBuffer());
        if(body.length && body.length <= MAX_BYTES){
          res.setHeader("Content-Type", type);
          res.setHeader("Cache-Control", cache);
          return res.status(200).send(body);
        }
      }
    }catch(error){ console.error("BiteBoss brand image:", String(error?.message || error)); }
  }
  res.setHeader("Cache-Control", "public, max-age=60, s-maxage=60");
  if(!fallback) return res.status(404).send("Not found");
  return res.redirect(302, fallback);
};
module.exports.__test = { companyFrom, manifestFrom };
