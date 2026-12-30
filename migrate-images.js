// One-time copy of BiteBoss images from the shared project to the dedicated one.
// Source, destination and buckets are fixed. Files that already open in the new
// project are never overwritten, so calling this again is harmless.
// Remove this file once every image is reported as copied.

const OLD_ORIGIN = "https://imumpyumchvctrpmfngr.supabase.co";
const NEW_REF = "gxwdnnrrtjvrphxpeiuq";
const BUCKETS = ["biteboss-assets", "biteboss-avatars", "biteboss-store-images"];
const MAX_FILES = 200;

const encodePath = path => path.split("/").map(encodeURIComponent).join("/");
const publicUrl = (origin, bucket, path) => `${origin}/storage/v1/object/public/${bucket}/${encodePath(path)}`;

module.exports = async function handler(req, res){
  res.setHeader("Cache-Control", "no-store");
  if(req.method !== "GET") return res.status(405).json({ error:"METHOD_NOT_ALLOWED" });

  const origin = String(process.env.SUPABASE_URL || "").replace(/\/+$/, "");
  const key = String(process.env.SUPABASE_SERVICE_ROLE_KEY || "");
  if(!origin.includes(NEW_REF)) return res.status(500).json({ "결과":"Vercel의 SUPABASE_URL이 새 프로젝트가 아닙니다." });
  if(!key) return res.status(500).json({ "결과":"Vercel에 SUPABASE_SERVICE_ROLE_KEY가 없습니다." });

  const storage = async (path, options = {}) => {
    const send = headers => fetch(`${origin}/storage/v1${path}`, {
      ...options, headers:{ ...(options.headers || {}), ...headers }, signal:AbortSignal.timeout(15000)
    });
    const legacy = !/^sb_/.test(key);
    const response = await send(legacy ? { apikey:key, Authorization:`Bearer ${key}` } : { apikey:key });
    if(legacy || ![400, 401, 403].includes(response.status)) return response;
    return send({ apikey:key, Authorization:`Bearer ${key}` });
  };

  const list = async (bucket, prefix = "") => {
    const response = await storage(`/object/list/${bucket}`, {
      method:"POST", headers:{ "Content-Type":"application/json" },
      body:JSON.stringify({ prefix, limit:1000, offset:0 })
    });
    if(!response.ok) throw new Error(`LIST_${bucket}_${response.status}`);
    const files = [];
    for(const item of await response.json()){
      const path = prefix ? `${prefix}/${item.name}` : item.name;
      if(item.id) files.push(path);
      else files.push(...await list(bucket, path));
    }
    return files;
  };

  const report = { copied:0, already:0, failed:[] };
  try{
    const jobs = [];
    for(const bucket of BUCKETS) for(const path of await list(bucket)) jobs.push({ bucket, path });

    for(const { bucket, path } of jobs.slice(0, MAX_FILES)){
      try{
        const current = await fetch(publicUrl(origin, bucket, path), { cache:"no-store", signal:AbortSignal.timeout(15000) });
        if(current.ok){ report.already += 1; continue; }

        const source = await fetch(publicUrl(OLD_ORIGIN, bucket, path), { signal:AbortSignal.timeout(15000) });
        if(!source.ok) throw new Error(`SOURCE_${source.status}`);
        const type = source.headers.get("content-type") || "application/octet-stream";
        const uploaded = await storage(`/object/${bucket}/${encodePath(path)}`, {
          method:"POST",
          headers:{ "Content-Type":type, "cache-control":"max-age=86400", "x-upsert":"true" },
          body:Buffer.from(await source.arrayBuffer())
        });
        if(!uploaded.ok) throw new Error(`UPLOAD_${uploaded.status}`);
        report.copied += 1;
      }catch(error){
        report.failed.push(`${bucket}/${path}: ${String(error?.message || error).slice(0, 80)}`);
      }
    }
    return res.status(200).json({
      "결과":report.failed.length || jobs.length > MAX_FILES ? "일부 실패" : "모두 완료",
      "전체":jobs.length, "이번에_복사":report.copied, "이미_있음":report.already, "실패":report.failed
    });
  }catch(error){
    console.error("BiteBoss image migration:", String(error?.message || error));
    return res.status(500).json({ "결과":"실패", "원인":String(error?.message || error).slice(0, 80) });
  }
};
