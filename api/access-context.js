const clean = (value, max = 80) => String(value || "").trim().slice(0, max);

const DEFAULT_ALLOWED_ORIGINS = [
  "https://biteboss.dasaft.com",
  "capacitor://localhost",
  "ionic://localhost",
  "https://localhost",
  "http://localhost"
];

function allowedOrigin(origin){
  if(!origin) return "";
  const extra = String(process.env.BITEBOSS_ALLOWED_ORIGINS || "")
    .split(",")
    .map(value => value.trim().replace(/\/+$/, ""))
    .filter(Boolean);
  const normalized = String(origin).replace(/\/+$/, "");
  return [...DEFAULT_ALLOWED_ORIGINS, ...extra].includes(normalized) ? normalized : "";
}

export default function handler(req, res){
  // Vercel resolves coarse geography from the request before this function runs.
  // BiteBoss intentionally does not read, return, log, or persist the client IP.
  const origin = clean(req.headers.origin, 200);
  const allowed = allowedOrigin(origin);
  if(allowed){
    res.setHeader("Access-Control-Allow-Origin", allowed);
    res.setHeader("Vary", "Origin");
    res.setHeader("Access-Control-Allow-Methods", "GET, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Accept, Content-Type");
  }
  res.setHeader("Cache-Control", "private, no-store, max-age=0");

  if(req.method === "OPTIONS"){
    return res.status(origin && !allowed ? 403 : 204).end();
  }
  if(origin && !allowed){
    return res.status(403).json({ error:"ORIGIN_NOT_ALLOWED" });
  }

  const country = clean(req.headers["x-vercel-ip-country"], 2).toUpperCase();
  const region = clean(req.headers["x-vercel-ip-country-region"], 32).toUpperCase();
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  return res.status(200).json({
    country_code: /^[A-Z]{2}$/.test(country) ? country : "",
    region_code: region
  });
}
