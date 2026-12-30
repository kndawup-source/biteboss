import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import vm from 'node:vm';

const read = path => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

test('distance: unknown is blank, a real zero stays 0m', () => {
  const context = { Intl }; context.window = context;
  vm.runInNewContext(read('core-utils.js'), context);
  const f = context.BiteBossCore.formatDistance;
  for(const value of [null, undefined, '']) assert.equal(f(value), '');
  assert.equal(f(0), '0m'); assert.equal(f(350), '350m'); assert.equal(f(1500), '1.5km');
});

test('image migration: copies missing files once, keeps existing ones, never leaks the key', async () => {
  const handler = createRequire(import.meta.url)('../api/migrate-images.js');
  const NEW = 'https://gxwdnnrrtjvrphxpeiuq.supabase.co';
  const present = new Set(['biteboss-avatars/u1/new.jpg']), uploads = [];
  const files = { 'biteboss-assets':[{ id:'1', name:'a b.jpg' }], 'biteboss-avatars':[{ id:null, name:'u1' }], 'biteboss-avatars/u1':[{ id:'2', name:'new.jpg' }], 'biteboss-store-images':[{ id:'3', name:'gone.jpg' }] };
  const original = globalThis.fetch;
  globalThis.fetch = async (url, options = {}) => {
    const u = decodeURIComponent(String(url));
    if(u.includes('/object/list/')){
      assert.equal(options.headers.apikey, 'sb_secret_x'); assert.equal(options.headers.Authorization, undefined);
      const prefix = JSON.parse(options.body).prefix;
      return Response.json(files[u.split('/list/')[1] + (prefix ? `/${prefix}` : '')] || []);
    }
    const path = u.split('/public/')[1];
    if(u.startsWith(NEW) && path) return new Response('x', { status:present.has(path) ? 200 : 400 });
    if(path) return path.includes('gone') ? new Response('', { status:404 }) : new Response('img', { headers:{ 'content-type':'image/jpeg' } });
    const target = u.split('/object/')[1]; uploads.push(target); present.add(target);
    return Response.json({});
  };
  process.env.SUPABASE_URL = NEW; process.env.SUPABASE_SERVICE_ROLE_KEY = 'sb_secret_x';
  const call = async () => { const res = { setHeader(){}, status(code){ this.code = code; return this; }, json(body){ this.body = body; return this; } }; await handler({ method:'GET' }, res); return res; };
  try{
    const first = await call();
    assert.deepEqual([first.body['전체'], first.body['이번에_복사'], first.body['이미_있음'], first.body['실패'].length], [3, 1, 1, 1]);
    assert.deepEqual(uploads, ['biteboss-assets/a b.jpg']);
    assert.doesNotMatch(JSON.stringify(first.body), /sb_secret/);
    const second = await call();
    assert.equal(second.body['이번에_복사'], 0);
    process.env.SUPABASE_URL = 'https://imumpyumchvctrpmfngr.supabase.co';
    assert.equal((await call()).code, 500, 'refuses to write into the old project');
  }finally{
    globalThis.fetch = original; delete process.env.SUPABASE_URL; delete process.env.SUPABASE_SERVICE_ROLE_KEY;
  }
});
