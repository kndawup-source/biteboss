-- 매장 스태프: 권한은 혜택 확인과 최근 목록뿐, 나머지는 모두 거절
do $$
declare s uuid:=gen_random_uuid(); s2 uuid:=gen_random_uuid(); owner_u uuid:=gen_random_uuid(); staff_u uuid:=gen_random_uuid(); other_u uuid:=gen_random_uuid(); cust uuid:=gen_random_uuid();
  o uuid:=gen_random_uuid(); r jsonb; pin text; sid uuid; i int; rq uuid:=gen_random_uuid();
begin
  insert into biteboss_stores(id,name,status,partnership_status) values(s,'가게','active','partnered'),(s2,'다른 가게','active','partnered');
  insert into biteboss_store_accounts(store_id,username,pin_hash,role) values(s,'owner1',extensions.crypt('482913',extensions.gen_salt('bf',4)),'owner'),(s2,'owner2',extensions.crypt('482913',extensions.gen_salt('bf',4)),'owner');
  insert into biteboss_offers(id,store_id,title,minimum_role,status) values(o,s,'음료 1잔','visitor','active');
  insert into biteboss_offer_passes(offer_id,store_id,user_id,token,expires_at) values(o,s,cust,'AAAA1111',now()+interval '1 hour'),(o,s,cust,'AAAA2222',now()+interval '1 hour'),(o,s,cust,'AAAA3333',now()+interval '1 hour');
  set local role authenticated;
  -- 로그인 안 한 사람
  perform set_config('test.uid',other_u::text,true);
  r:=biteboss_store_staff_add_v114(s,'민지','minji'); assert r->>'error'='NOT_AUTHORIZED', r::text;
  assert biteboss_store_staff_redeem_v114('AAAA1111')->>'error'='NOT_AUTHORIZED';
  -- 사장님: 같은 로그인 창
  perform set_config('test.uid',owner_u::text,true);
  r:=biteboss_store_enter_v114('Owner1','482913'); assert r->>'ok'='true' and r->>'role'='owner', r::text;
  r:=biteboss_store_staff_add_v114(s2,'민지','minji'); assert r->>'error'='NOT_AUTHORIZED', 'other store '||r::text;
  r:=biteboss_store_staff_add_v114(s,'','minji'); assert r->>'error'='INVALID_NAME', r::text;
  r:=biteboss_store_staff_add_v114(s,'민지','한글'); assert r->>'error'='INVALID_USERNAME', r::text;
  r:=biteboss_store_staff_add_v114(s,'민지','OWNER2'); assert r->>'error'='USERNAME_TAKEN', r::text;
  r:=biteboss_store_staff_add_v114(s,' 민  지 ','Minji'); assert r->>'ok'='true' and r->>'name'='민 지' and r->>'username'='minji' and r->>'pin'~'^[0-9]{6}$', r::text; pin:=r->>'pin';
  r:=biteboss_store_staff_add_v114(s,'둘','MINJI'); assert r->>'error'='USERNAME_TAKEN', r::text;
  for i in 1..4 loop r:=biteboss_store_staff_add_v114(s,'직원'||i,'crew'||i||'x'); assert r->>'ok'='true', r::text; end loop;
  r:=biteboss_store_staff_add_v114(s,'여섯','crew6x'); assert r->>'error'='STAFF_LIMIT', r::text;
  r:=biteboss_store_staff_list_v114(s); assert jsonb_array_length(r->'items')=5 and r::text !~ 'pin_hash', r::text;
  select (x->>'id')::uuid into sid from jsonb_array_elements(r->'items') x where x->>'username'='minji' and x->>'name'='민 지' and (x->>'waiting')::boolean; assert sid is not null, r::text;
  assert biteboss_store_staff_list_v114(s2)->>'error'='NOT_AUTHORIZED';
  -- 표는 직접 읽을 수 없다
  begin perform 1 from biteboss_store_staff; raise exception 'READABLE'; exception when insufficient_privilege then null; end;
  begin perform 1 from biteboss_store_staff_sessions; raise exception 'READABLE'; exception when insufficient_privilege then null; end;
  begin perform biteboss_store_staff_new_pin_v114(); raise exception 'CALLABLE'; exception when insufficient_privilege then null; end;
  begin perform biteboss_store_staff_me_v114(); raise exception 'CALLABLE'; exception when insufficient_privilege then null; end;
  -- 사장님 ID를 스태프 ID와 같게 만들 수 없다
  reset role;
  begin update biteboss_store_accounts set username='minji' where store_id=s2; raise exception 'DUPLICATE'; exception when unique_violation then null; end;
  set local role authenticated;
  -- 스태프 첫 로그인: 비밀번호부터 바꾼다
  perform set_config('test.uid',staff_u::text,true);
  assert biteboss_store_enter_v114('minji','000000')->>'error'='INVALID_CREDENTIALS';
  r:=biteboss_store_enter_v114('minji',pin); assert r->>'role'='staff', r::text;
  r:=biteboss_store_staff_session_v114(); assert (r->>'pin_required')::boolean and r->>'store_name'='가게', r::text;
  assert biteboss_store_staff_redeem_v114('AAAA1111')->>'error'='PIN_REQUIRED';
  assert biteboss_store_staff_recent_v114()->>'error'='NOT_AUTHORIZED';
  assert biteboss_store_staff_pin_v114(null,'111111')->>'error'='WEAK_PIN';
  assert biteboss_store_staff_pin_v114(null,pin)->>'error'='SAME_PIN';
  assert biteboss_store_staff_pin_v114(null,'739201')->>'ok'='true';
  assert biteboss_store_staff_pin_v114('000000','739202')->>'error'='INVALID_PIN';
  -- 사장님 기능은 전부 막힌다
  assert not biteboss_can_manage_store(s,staff_u) and not biteboss_is_store_owner(s,staff_u), 'gates';
  assert biteboss_store_session()->>'authenticated'='false';
  assert biteboss_store_staff_list_v114(s)->>'error'='NOT_AUTHORIZED';
  assert biteboss_store_staff_add_v114(s,'x','xxxx')->>'error'='NOT_AUTHORIZED';
  assert biteboss_store_staff_reset_v114(sid)->>'error'='NOT_AUTHORIZED';
  assert biteboss_store_staff_remove_v114(sid)->>'error'='NOT_AUTHORIZED';
  assert biteboss_store_redeem_offer_pass_v101(s,'AAAA1111')->>'error'='NOT_AUTHORIZED';
  assert biteboss_store_recent_redemptions_v102(s)->>'error'='NOT_AUTHORIZED';
  -- 혜택 확인은 된다, 빌린 권한은 남지 않는다
  r:=biteboss_store_staff_redeem_v114('aaaa1111',rq); assert r->>'ok'='true' and r->>'offer_title'='음료 1잔', r::text;
  assert not biteboss_can_manage_store(s,staff_u), 'borrowed session left';
  assert biteboss_store_staff_session_v114()->>'authenticated'='true', 'staff session kept';
  r:=biteboss_store_staff_redeem_v114('AAAA1111',rq); assert r->>'replayed'='true', r::text;
  r:=biteboss_store_staff_redeem_v114('AAAA1111'); assert r->>'error'='ALREADY_REDEEMED', r::text;
  r:=biteboss_store_staff_redeem_v114('FFFF0000'); assert r->>'error'='PASS_NOT_FOUND', r::text;
  assert not biteboss_can_manage_store(s,staff_u), 'borrowed session left after refusal';
  r:=biteboss_store_staff_recent_v114(); assert jsonb_array_length(r->'items')=1 and r#>>'{items,0,handled_by}'='민 지', r::text;
  -- 사장님 목록에는 처리한 사람, 사장님이 처리하면 빈칸
  perform set_config('test.uid',owner_u::text,true);
  r:=biteboss_store_redeem_offer_pass_v101(s,'AAAA2222'); assert r->>'ok'='true', r::text;
  r:=biteboss_store_recent_redemptions_v102(s); assert jsonb_array_length(r->'items')=2 and r#>'{items,0,handled_by}'='null'::jsonb and r#>>'{items,1,handled_by}'='민 지', r::text;
  -- 비밀번호 초기화와 삭제는 바로 로그아웃
  r:=biteboss_store_staff_reset_v114(sid); pin:=r->>'pin'; assert r->>'ok'='true', r::text;
  perform set_config('test.uid',staff_u::text,true); assert biteboss_store_staff_session_v114()->>'authenticated'='false';
  assert biteboss_store_enter_v114('minji',pin)->>'ok'='true'; assert biteboss_store_staff_pin_v114(null,'739203')->>'ok'='true';
  -- 같은 기기에서 사장님으로 로그인하면 스태프 로그인은 끝난다, 반대도 같다
  assert biteboss_store_enter_v114('owner1','482913')->>'role'='owner'; assert biteboss_store_staff_session_v114()->>'authenticated'='false';
  assert biteboss_store_enter_v114('minji','739203')->>'role'='staff'; assert biteboss_store_session()->>'authenticated'='false';
  -- 제휴가 끝나면 멈춘다
  reset role; update biteboss_stores set partnership_status='unclaimed' where id=s; set local role authenticated;
  assert biteboss_store_staff_redeem_v114('AAAA3333')->>'error'='NOT_AUTHORIZED';
  reset role; update biteboss_stores set partnership_status='partnered' where id=s; set local role authenticated;
  assert biteboss_store_staff_session_v114()->>'authenticated'='true';
  perform set_config('test.uid',owner_u::text,true); assert biteboss_store_enter_v114('owner1','482913')->>'ok'='true';
  assert biteboss_store_staff_remove_v114(sid)->>'ok'='true';
  perform set_config('test.uid',staff_u::text,true); assert biteboss_store_staff_session_v114()->>'authenticated'='false';
  assert biteboss_store_staff_redeem_v114('AAAA3333')->>'error'='NOT_AUTHORIZED';
  assert biteboss_store_enter_v114('minji','739203')->>'error'='INVALID_CREDENTIALS';
  -- 다섯 번 틀리면 잠긴다
  perform set_config('test.uid',other_u::text,true);
  for i in 1..5 loop r:=biteboss_store_enter_v114('crew1x','000000'); end loop; assert r->>'error'='LOCKED', r::text;
  reset role;
end $$;
