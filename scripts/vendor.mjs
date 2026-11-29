import { existsSync, mkdirSync, cpSync, readFileSync, writeFileSync } from "node:fs";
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

// Validate upstream package bytes against the CDN pins, then validate the
// deterministic Leaflet production variant separately.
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
  // Verify the original npm bytes above. Strip only the trailing debug-map
  // directive from Leaflet for production web/native, then verify its own pin.
  let bytes = readFileSync(src);
  if(name === "leaflet.js"){
    const suffix = Buffer.from("\n//# sourceMappingURL=leaflet.js.map");
    if(!bytes.subarray(-suffix.length).equals(suffix)) throw new Error("Unexpected Leaflet source map directive");
    bytes = bytes.subarray(0, -suffix.length);
    const localPin = bootstrap.match(/const LOCAL_LEAFLET_SRI = "(sha384-[^"]+)"/)?.[1];
    if(`sha384-${createHash("sha384").update(bytes).digest("base64")}` !== localPin) throw new Error("Local Leaflet integrity mismatch");
  }
  writeFileSync(dst,bytes);
  // Same production bytes for web and native.
  const web = resolve(root, dstRel.replace(/^www\//, ""));
  mkdirSync(dirname(web), { recursive:true });
  writeFileSync(web,bytes);
}

const leafletImages = resolve(root, "node_modules/leaflet/dist/images");
if(existsSync(leafletImages)){
  cpSync(leafletImages, resolve(vendor,"images"), { recursive:true });
  cpSync(leafletImages, resolve(root,"vendor","images"), { recursive:true });
}

console.log("BiteBoss vendor files prepared.");
