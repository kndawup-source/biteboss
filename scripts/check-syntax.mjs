// Syntax check for every first-party JavaScript file (node --check).
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { spawnSync } from "node:child_process";

const root = resolve(import.meta.dirname, "..");
const skip = new Set(["node_modules", "www", "ios", "android", "vendor", ".git"]);
const files = [];
const walk = dir => {
  for(const name of readdirSync(dir)){
    if(skip.has(name)) continue;
    const full = join(dir, name);
    if(statSync(full).isDirectory()) walk(full);
    else if(/\.(m?js)$/.test(name)) files.push(full);
  }
};
walk(root);

// Files using ESM syntax (api/*.js with "export default") are additionally
// parsed as modules; plain "node --check" may accept them as scripts.
const isEsm = source => /^\s*(export\s|import\s[^(])/m.test(source);

let failed = 0;
for(const file of files.sort()){
  const source = readFileSync(file, "utf8");
  const args = file.endsWith(".mjs") || isEsm(source)
    ? ["--input-type=module", "--check"]
    : ["--check", file];
  const result = spawnSync(process.execPath, args, { encoding:"utf8", input:args[0] === "--input-type=module" ? source : undefined });
  if(result.status !== 0){
    failed += 1;
    console.error(`SYNTAX ERROR ${relative(root, file)}\n${result.stderr}`);
  }
}
if(failed) process.exit(1);
console.log(`Syntax OK (${files.length} files).`);
