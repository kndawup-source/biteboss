-- 넘기는 배너: 노출 조건, 매장 모음, 집계, 권한
do $$
declare u uuid:=gen_random_uuid(); a uuid:=gen_random_uuid(); b uuid:=gen_random_uuid(); s1 uuid:=gen_random_uuid(); s2 uuid:=gen_random_uuid(); s3 uuid:=gen_random_uuid(); g uuid; r jsonb; n int;
begin
  insert into biteboss_stores(id,name,status,partnership_status,city,district,category,latitude,longitude) values
    (s1,'가','active','partnered','시험시','강남구','cafe',37.5,127),(s2,'나','active','unclaimed','시험시','강남구','restaurant',37.5,127),(s3,'다','active','unclaimed','시험시','서초구','cafe',37.5,127);
  g:=(select id from biteboss_hero_banners where kind='goal'); assert g is not null;
  perform set_config('test.uid',u::text,true);
  set local role authenticated;
  begin perform 1 from biteboss_hero_banners; raise exception 'READABLE'; exception when insufficient_privilege then null; end;
  perform set_config('t.admin','1',true);
  assert biteboss_admin_hero_banner_save_v116(a,'{}')->>'error'='EMPTY_BANNER';
  assert biteboss_admin_hero_banner_save_v116(g,'{"headline":"x"}')->>'error'='INVALID_INPUT','goal row is fixed';
  assert biteboss_admin_hero_banner_save_v116(a,'{"headline":"x","image_url":"javascript:1"}')->>'error'='INVALID_INPUT';
  assert biteboss_admin_hero_banner_save_v116(a,'{"headline":"x","link_type":"url","link":{"url":"javascript:alert(1)"}}')->>'error'='INVALID_LINK';
  assert biteboss_admin_hero_banner_save_v116(a,'{"headline":"x","link_type":"area","link":{}}')->>'error'='INVALID_LINK';
  assert biteboss_admin_hero_banner_save_v116(a,'{"headline":"x","link_type":"weird"}')->>'error'='INVALID_LINK';
  assert biteboss_admin_hero_banner_save_v116(a,'{"headline":"x","starts_at":"2027-02-01T00:00:00Z","ends_at":"2027-01-01T00:00:00Z"}')->>'error'='INVALID_PERIOD';
  assert biteboss_admin_hero_banner_save_v116(a,'{"headline":"강남 카페","link_type":"area","link":{"city":"시험시","district":"강남구","category":"cafe","x":1}}')->>'ok'='true';
  assert biteboss_admin_hero_banner_save_v116(b,jsonb_build_object('headline','매장','link_type','store','link',jsonb_build_object('store_id',s2)))->>'ok'='true';
  r:=biteboss_hero_banners_v116(); assert jsonb_array_length(r)=3 and r#>>'{0,kind}'='goal' and r#>'{1,link}' ? 'city' and not r#>'{1,link}' ? 'x', r::text;
  perform biteboss_admin_hero_banner_order_v116(array[b,a,g]); r:=biteboss_hero_banners_v116(); assert r#>>'{2,kind}'='goal' and r#>>'{0,id}'=b::text, r::text;
  perform biteboss_admin_hero_banner_order_v116('{}',g,false); assert jsonb_array_length(biteboss_hero_banners_v116())=2;
  n:=(select count(*) from biteboss_hero_banner_stores_v116(a)); assert n=1, n::text;
  perform biteboss_admin_hero_banner_save_v116(a,'{"headline":"강남","link_type":"area","link":{"city":"시험시","district":"강남구"}}'); assert (select count(*) from biteboss_hero_banner_stores_v116(a))=2;
  assert (select name from biteboss_hero_banner_stores_v116(a) limit 1)='가';
  perform biteboss_admin_hero_banner_save_v116(a,'{"headline":"시험시","link_type":"area","link":{"city":"시험시","only":"partner"}}'); assert (select count(*) from biteboss_hero_banner_stores_v116(a))=1;
  assert (select count(*) from biteboss_hero_banner_stores_v116(b))=0;
  -- 하루 한 번만 센다
  perform biteboss_hero_banner_hit_v116(a); perform biteboss_hero_banner_hit_v116(a); perform biteboss_hero_banner_hit_v116(a,true); perform biteboss_hero_banner_hit_v116(a,true);
  r:=biteboss_admin_hero_banners_v116(); assert (select (x->>'views')::int=1 and (x->>'clicks')::int=1 from jsonb_array_elements(r->'banners') x where x->>'id'=a::text), r::text;
  assert not biteboss_hero_banner_hit_v116(g);
  -- 기간과 내린 매장
  perform biteboss_admin_hero_banner_save_v116(a,'{"headline":"끝","ends_at":"2020-01-01T00:00:00Z"}'); reset role; update biteboss_stores set status='inactive' where id=s2; set local role authenticated;
  assert jsonb_array_length(biteboss_hero_banners_v116())=0;
  assert biteboss_admin_hero_banner_delete_v116(g)->>'ok'='false'; assert biteboss_admin_hero_banner_delete_v116(a)->>'ok'='true';
  perform set_config('t.admin','',true);
  begin perform biteboss_admin_hero_banner_delete_v116(b); raise exception 'NO_GATE'; exception when others then if sqlerrm='NO_GATE' then raise; end if; end;
  reset role;
end $$;
