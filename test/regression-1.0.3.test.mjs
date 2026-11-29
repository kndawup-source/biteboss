import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read = p=>readFileSync(new URL(`../${p}`,import.meta.url),'utf8');
const security=read('sql/biteboss-1.0.3-security.sql');
const push=read('sql/biteboss-1.0.3-emergency-push.sql');
test('security SQL: atomic, no destructive data operations, no public helper regrant',()=>{
  for (const sql of [security,push]){
    assert.match(sql,/BEGIN;/);assert.match(sql,/COMMIT;/);
    assert.doesNotMatch(sql,/\b(?:truncate|drop table|delete from)\b/i);
    assert.doesNotMatch(sql,/grant execute[^;]*to (?:public|anon|authenticated)\b/i);
  }
  assert.match(push,/REVOKE EXECUTE ON FUNCTION public\.biteboss_claim_push_batch_v627\(integer\) FROM PUBLIC, anon, authenticated/);
  assert.match(push,/GRANT EXECUTE ON FUNCTION public\.biteboss_claim_push_batch_v627\(integer\) TO service_role/);
  assert.match(security,/DEFINER_CALLER_WOULD_BREAK/);
  assert.match(security,/INVOKER_CALLER_REVIEW_REQUIRED/);
  assert.match(security,/INHERITED_EXECUTE_REMAINS/);
});
test('security SQL: exact guarded source anchors, server checks and preservation of existing rules',()=>{
  for(const marker of ['CORE_LOCATION_ANCHOR_MISMATCH','ADMIN_LOGIN_ANCHOR_MISMATCH','MEMBER_PIN_ANCHOR_MISMATCH','STORE_PIN_ANCHOR_MISMATCH','DELETE_PIN_ANCHOR_MISMATCH']) assert.ok(security.includes(marker));
  assert.match(security,/p_lat between -90\.0 and 90\.0 and p_lng between -180\.0 and 180\.0/);
  assert.match(security,/p_accuracy_m >= 0 and p_accuracy_m < 'Infinity'/);
  assert.match(security,/q\.store_id=v_store\.id and q\.is_active=true/);
  assert.match(security,/v_failed >= 5 then now\(\) \+ interval '15 minutes'/);
  assert.match(security,/v_admin\.pin_hash is null or extensions\.crypt/);
  assert.match(security,/v_member\.pin_hash is null or extensions\.crypt/);
  assert.match(security,/v_account\.pin_hash is null or crypt/);
  assert.match(security,/v_pin_hash is null or crypt/);
  assert.match(security,/\('capture','boss_won',true\),\('visit','boss_won',true\),\('visit','became_crew',true\)/);
  assert.match(security,/ON CONFLICT \(conversion_type,source_event_type\) DO NOTHING/);
});
test('security preflight and verification are read only',()=>{
  for(const name of ['preflight','verification','remaining-review']){
    const sql=read(`sql/biteboss-1.0.3-${name}.sql`).replace(/--[^\n]*/g,'');
    assert.doesNotMatch(sql,/\b(?:INSERT INTO|UPDATE\s+public\.|DELETE FROM|CREATE TABLE|ALTER TABLE|DROP TABLE|REVOKE EXECUTE|GRANT EXECUTE)\b/i);
  }
});
test('web and native release use the same build version',()=>{
  const pkg=JSON.parse(read('package.json')), lock=JSON.parse(read('package-lock.json'));
  assert.equal(pkg.version,'1.0.3');assert.equal(lock.version,pkg.version);assert.equal(lock.packages[''].version,pkg.version);
  assert.ok(read('index.html').includes(`content="${pkg.version}"`));
  assert.ok(read('service-worker.js').includes(`const BUILD = "${pkg.version}"`));
  assert.ok(read('app.js').includes(`BITEBOSS_BUILD = "${pkg.version}"`));
  assert.match(read('scripts/sync-web.mjs'),/"bootstrap\.js"/);
  assert.match(read('scripts/vendor.mjs'),/LOCAL_LEAFLET_SRI/);
});

import {mkdtempSync,mkdirSync,copyFileSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
test('iOS permission patch inserts real XML keys and remains idempotent',()=>{
  const root=mkdtempSync(join(tmpdir(),'biteboss-ios-'));
  try{
    mkdirSync(join(root,'scripts')); mkdirSync(join(root,'ios/App/App'),{recursive:true});
    copyFileSync(new URL('../scripts/patch-ios.mjs',import.meta.url),join(root,'scripts/patch-ios.mjs'));
    const plist=join(root,'ios/App/App/Info.plist');
    writeFileSync(plist,'<?xml version="1.0"?>\r\n<plist version="1.0">\r\n<dict>\r\n  <key>CFBundleName</key><string>BiteBoss</string>\r\n</dict>\r\n</plist>\r\n');
    const run=()=>spawnSync(process.execPath,[join(root,'scripts/patch-ios.mjs')],{encoding:'utf8'});
    const first=run();assert.equal(first.status,0,first.stderr);
    const xml=readFileSync(plist,'utf8');
    for(const key of ['NSCameraUsageDescription','NSLocationWhenInUseUsageDescription','NSPhotoLibraryUsageDescription','ITSAppUsesNonExemptEncryption']) assert.equal(xml.split(`<key>${key}</key>`).length,2);
    assert.doesNotMatch(xml,/\\n\\t<key>/);
    assert.match(xml,/<key>CFBundleName<\/key><string>BiteBoss<\/string>/);
    const second=run();assert.equal(second.status,0,second.stderr);assert.equal(readFileSync(plist,'utf8'),xml);
    writeFileSync(plist,'<plist><dict>');assert.notEqual(run().status,0,'malformed plist must not silently pass');
  }finally{rmSync(root,{recursive:true,force:true});}
});
