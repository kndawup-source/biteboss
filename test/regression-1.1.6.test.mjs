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
test('wait game: a store\'s own pictures come first, then everyone\'s', () => {
  const window = {};
  new Function('window', 'Path2D', read('wait-game.js'))(window, class {});
  const { art, pick } = window.BiteBossWaitGame;
  const config = { wait_game_kind:'catch', wait_game_character:'shared', wait_game_bomb:'bomb', wait_game_stores:JSON.stringify({ a:{ character:'own', bonus:'x' } }) };
  assert.deepEqual(art(config, 'a'), { character:'own', bonus:'x', bomb:'bomb' });
  assert.deepEqual(art(config, 'b'), { character:'shared', bonus:'', bomb:'bomb' });
  assert.deepEqual(art(null, 'b'), { character:'', bonus:'', bomb:'' });
  assert.equal(pick(config, 'a'), 'catch', 'pictures alone keep the default game');
  assert.match(read('game-capture.js'), /BiteBossWaitGame\.art\(bridge\.config,storeId\)/);
});
test('admin store editor: every row opens a section and every section has a row', () => {
  const window = {};
  new Function('window', read('admin-store-editor.js'))(window);
  const html = read('admin.html'), keys = [...html.matchAll(/data-edit="([a-z ]+)"/g)].flatMap(found => found[1].split(' '));
  assert.deepEqual([...keys].sort(), Object.keys(window.BiteBossStoreEditor.LABELS).sort());
  const parts = [...html.matchAll(/data-part="([a-z]+)"/g)].map(found => found[1]);
  for(const part of parts) assert.ok(keys.includes(part), part);
  assert.equal((html.match(/class="admin-edit-section/g) || []).length, (html.match(/data-edit="/g) || []).length);
});
test('owners set the wait game on the server only with PRO and only with their own pictures', () => {
  const sql = read('sql/biteboss-1.1.' + 9 + '-store-game-art.sql');
  assert.match(sql, /biteboss_store_plan_active_v102\(p_store_id\) is distinct from 'pro'/);
  assert.match(sql, /biteboss:config-v102:wait_game_stores/);
  assert.match(read('store-admin.html'), /store-game\.js/);
});
