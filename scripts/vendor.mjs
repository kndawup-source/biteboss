import { existsSync, mkdirSync, copyFileSync, cpSync, readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { dirname, resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const vendor = resolve(root, "www/vendor");
mkdirSync(resolve(vendor, "images"), { recursive:true });

const files = [
  ["node_modules/@supabase/supabase-js/dist/umd/supabase.js", "www/vendor/supabase.js"],
  ["node_modules/html5-qrcode/html5-qrcode.min.js", "www/vendor/html5-qrcode.min.js"],
  ["node_modules/qrcodejs/qrcode.min.js", "www/vendor/qrcode.min.js"],
  ["node_modules/leaflet/dist/leaflet.js", "www/vendor/leaflet.js"],
  ["node_modules/leaflet/dist/leaflet.css", "www/vendor/leaflet.css"]
];

// The native bundle must contain exactly the bytes the web build loads from
// the CDN. bootstrap.js holds the SRI hashes; any mismatch stops the build.
const bootstrap = readFileSync(resolve(root, "bootstrap.js"), "utf8");
const expectedIntegrity = Object.fromEntries(
  [...bootstrap.matchAll(/url:"https:\/\/[^"]+\/([^"/]+)", integrity:"(sha384-[^"]+)"/g)].map(m => [m[1], m[2]])
);
const sri = file => `sha384-${createHash("sha384").update(readFileSync(file)).digest("base64")}`;

for(const [srcRel,dstRel] of files){
  const src = resolve(root, srcRel);
  const dst = resolve(root, dstRel);
  if(!existsSync(src)){
    throw new Error(`Missing dependency file: ${srcRel}. Run npm ci first.`);
  }
  const name = srcRel.split("/").pop();
  const expected = expectedIntegrity[name];
  if(!expected) throw new Error(`No pinned integrity in bootstrap.js for ${name}`);
  const actual = sri(src);
  if(actual !== expected){
    throw new Error(`Integrity mismatch for ${srcRel}: ${actual} != ${expected}. Run npm ci with package-lock.json.`);
  }
  mkdirSync(dirname(dst), { recursive:true });
  copyFileSync(src,dst);
  // Same bytes for the web build: /vendor is committed and served by Vercel.
  const web = resolve(root, dstRel.replace(/^www\//, ""));
  mkdirSync(dirname(web), { recursive:true });
  copyFileSync(src,web);
}

const leafletImages = resolve(root, "node_modules/leaflet/dist/images");
if(existsSync(leafletImages)){
  cpSync(leafletImages, resolve(vendor,"images"), { recursive:true });
  cpSync(leafletImages, resolve(root,"vendor","images"), { recursive:true });
}

console.log("BiteBoss vendor files prepared.");
