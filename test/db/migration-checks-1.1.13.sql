-- 게임마다 따로 저장하는 이미지: PRO만, 자기 매장 이미지만, 다른 매장 설정은 그대로
do $$
declare s uuid:=gen_random_uuid(); u uuid:=gen_random_uuid(); x uuid:=gen_random_uuid(); base text; j jsonb;
begin
  insert into biteboss_stores(id,name,status,partnership_status) values(s,'가게','active','partnered');
  insert into biteboss_store_accounts(store_id,username,pin_hash,role) values(s,'owner1',extensions.crypt('482913',extensions.gen_salt('bf',4)),'owner');
  base:='https://abc.supabase.co/storage/v1/object/public/biteboss-store-images/'||s||'/';
  insert into biteboss_app_config(key,value) values('wait_game_stores',jsonb_build_object('other',jsonb_build_object('game','stack'),s::text,jsonb_build_object('bomb','https://old.test/b.png'))) on conflict(key) do update set value=excluded.value;
  set local role authenticated;
  perform set_config('test.uid',x::text,true); assert biteboss_store_game_save_v1113(s,'mole','{}')->>'error'='NOT_AUTHORIZED';
  perform set_config('test.uid',u::text,true); assert biteboss_store_login('owner1','482913')->>'ok'='true';
  perform set_config('t.pro','',true); assert biteboss_store_game_save_v1113(s,'mole','{}')->>'error'='PRO_REQUIRED';
  perform set_config('t.pro','1',true);
  assert biteboss_store_game_save_v1113(s,'zzz','{}')->>'error'='INVALID_INPUT';
  assert biteboss_store_game_save_v1113(s,'','[]')->>'error'='INVALID_INPUT';
  assert biteboss_store_game_save_v1113(s,'','{"chess":{}}')->>'error'='INVALID_INPUT';
  assert biteboss_store_game_save_v1113(s,'','{"mole":"x"}')->>'error'='INVALID_INPUT';
  assert biteboss_store_game_save_v1113(s,'','{"mole":{"zzz":"x"}}')->>'error'='INVALID_INPUT';
  assert biteboss_store_game_save_v1113(s,'','{"mole":{"bonus":3}}')->>'error'='INVALID_INPUT';
  assert biteboss_store_game_save_v1113(s,'','{"mole":{"bonus":"https://evil.test/a.png"}}')->>'error'='INVALID_IMAGE';
  assert biteboss_store_game_save_v1113(s,'',jsonb_build_object('mole',jsonb_build_object('bonus',replace(base,s::text,x::text)||'a.png')))->>'error'='INVALID_IMAGE';
  assert biteboss_store_game_save_v1113(s,'stack',jsonb_build_object('mole',jsonb_build_object('character',base||'a-1.png','bomb','https://old.test/b.png'),'stack',jsonb_build_object('layer2',base||'c.png'),'runner','{}'::jsonb))->>'ok'='true','old picture is kept';
  reset role; j:=(select to_jsonb(value) from biteboss_app_config where key='wait_game_stores'); if jsonb_typeof(j)='string' then j:=(j#>>'{}')::jsonb; end if;
  assert j#>>'{other,game}'='stack' and j#>>array[s::text,'art','mole','character']=base||'a-1.png' and j#>>array[s::text,'art','stack','layer2']=base||'c.png' and not (j#>array[s::text,'art']) ? 'runner' and not (j->(s::text)) ? 'bomb', j::text;
  set local role authenticated;
  assert biteboss_store_game_save_v1113(s,'',jsonb_build_object('mole',jsonb_build_object('bomb','https://old.test/b.png')))->>'ok'='true','nested one is kept';
  assert biteboss_store_game_save_v1113(s,'',null)->>'ok'='true';
  reset role; j:=(select to_jsonb(value) from biteboss_app_config where key='wait_game_stores'); assert j ? 'other' and not j ? s::text, j::text;
  assert not has_function_privilege('anon','biteboss_store_game_save_v1113(uuid,text,jsonb)','execute');
end $$;
