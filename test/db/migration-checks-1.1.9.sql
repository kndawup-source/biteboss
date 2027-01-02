-- 사장님의 게임 이미지: PRO만, 자기 매장 이미지만, 다른 매장 설정은 그대로
do $$
declare s uuid:=gen_random_uuid(); u uuid:=gen_random_uuid(); x uuid:=gen_random_uuid(); r jsonb; base text; j jsonb;
begin
  insert into biteboss_stores(id,name,status,partnership_status) values(s,'가게','active','partnered');
  insert into biteboss_store_accounts(store_id,username,pin_hash,role) values(s,'owner1',extensions.crypt('482913',extensions.gen_salt('bf',4)),'owner');
  insert into biteboss_app_config(key,value) values('wait_game_stores','{"other":{"game":"stack","name":"남"}}') on conflict(key) do update set value=excluded.value;
  base:='https://abc.supabase.co/storage/v1/object/public/biteboss-store-images/'||s||'/';
  set local role authenticated;
  perform set_config('test.uid',x::text,true); assert biteboss_store_game_save_v119(s,'mole','','','')->>'error'='NOT_AUTHORIZED';
  perform set_config('test.uid',u::text,true); assert biteboss_store_login('owner1','482913')->>'ok'='true';
  perform set_config('t.pro','',true); assert biteboss_store_game_save_v119(s,'mole','','','')->>'error'='PRO_REQUIRED';
  perform set_config('t.pro','1',true);
  assert biteboss_store_game_save_v119(s,'zzz','','','')->>'error'='INVALID_INPUT';
  assert biteboss_store_game_save_v119(s,'','https://evil.test/a.png','','')->>'error'='INVALID_IMAGE';
  assert biteboss_store_game_save_v119(s,'',replace(base,s::text,x::text)||'a.png','','')->>'error'='INVALID_IMAGE';
  assert biteboss_store_game_save_v119(s,'','javascript:1','','')->>'error'='INVALID_IMAGE';
  assert biteboss_store_game_save_v119(s,'catch',base||'a-1.png','',base||'b.png')->>'ok'='true';
  reset role; j:=(select to_jsonb(value) from biteboss_app_config where key='wait_game_stores'); if jsonb_typeof(j)='string' then j:=(j#>>'{}')::jsonb; end if;
  assert j#>>'{other,game}'='stack' and j#>>array[s::text,'character']=base||'a-1.png' and j#>>array[s::text,'name']='가게' and not (j->(s::text)) ? 'bonus', j::text;
  update biteboss_app_config set value=replace(value::text,base||'b.png','💣')::jsonb where key='wait_game_stores';
  set local role authenticated; assert biteboss_store_game_save_v119(s,'','','','💣')->>'ok'='true','keeps what the operator set';
  assert biteboss_store_game_save_v119(s,'','','','')->>'ok'='true';
  reset role; j:=(select to_jsonb(value) from biteboss_app_config where key='wait_game_stores'); assert j ? 'other' and not j ? s::text, j::text;
end $$;
