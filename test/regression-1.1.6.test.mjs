import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const read = name => readFileSync(new URL(`../${name}`, import.meta.url), 'utf8');

test('hero banners: the file is loaded, cached and packaged', () => {
  for(const file of ['index.html', 'service-worker.js', 'scripts/sync-web.mjs']) assert.match(read(file), /hero-banners\.js/, file);
  assert.match(read('admin.html'), /admin-banners\.js/);
});
test('hero banners: every server function the apps call is created by the SQL', () => {
  const sql = read('sql/biteboss-1.1.' + 6 + '-hero-banners.sql') + read('sql/biteboss-1.1.' + 6 + '-hero-banners-admin.sql');
  const used = new Set((read('hero-banners.js') + read('admin-banners.js')).match(/biteboss_(?:admin_)?hero_banner\w+/g));
  assert.equal(used.size, 7);
  for(const name of used) assert.ok(sql.includes(`function public.${name}(`), name);
  for(const name of used) if(name.startsWith('biteboss_admin_')) assert.ok(read('admin.js').includes(`"${name}"`), `${name} is called directly`);
});
test('store collection: a background refresh does not replace the opened set of stores', () => {
  assert.match(read('store-discovery.js'), /if\(keyword \|\| \(0, bridge\.storeCollectionOpen\)\(\)\) return false;/);
});
