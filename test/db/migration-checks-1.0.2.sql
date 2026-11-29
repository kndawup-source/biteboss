\set ON_ERROR_STOP 1
-- Behaviour checks for sql/biteboss-1.0.2-stabilization.sql on the MOCK schema.
-- Store 5 = 55555555-... (PRO from the old store_plans JSON, no expiry),
-- store 6 = 66666666-... (partner), store 7 = 77777777-... (unclaimed).
-- Super admin = ...a0a0, operator = ...a0a1. App-role blocks only call RPCs.

-- ---------------------------------------------------------------------
-- 0. Existing data preserved, plans migrated
-- ---------------------------------------------------------------------
do $$
declare rec record;
begin
  for rec in
    select s.t, s.h, x.h as now_h from public.__snapshot_102 s
    join (
      select 'receipts' as t, md5(string_agg(to_jsonb(r)::text, '|' order by r.store_id, r.billing_month, r.reference)) as h from public.biteboss_billing_receipts_v880 r
      union all select 'adjustments', md5(string_agg(to_jsonb(a)::text, '|' order by a.store_id, a.billing_month, a.reference, a.sequence)) from public.biteboss_billing_receipt_adjustments_v101 a
      union all select 'months', md5(string_agg(to_jsonb(m)::text, '|' order by m.store_id, m.billing_month)) from public.biteboss_billing_months_v880 m
      union all select 'contracts', md5(string_agg(to_jsonb(c)::text, '|' order by c.store_id)) from public.biteboss_partner_contracts_v860 c
      union all select 'benefit_days', md5(string_agg(to_jsonb(b)::text, '|' order by b.store_id, b.redeemed_day)) from public.biteboss_benefit_days_v850 b
      union all select 'attribution', md5(string_agg(to_jsonb(a)::text, '|' order by a.id)) from public.biteboss_ad_attribution_events a
      union all select 'creative', md5(string_agg(to_jsonb(c)::text, '|' order by c.id)) from public.biteboss_ad_creative_events c
      union all select 'detail_daily', md5(string_agg(to_jsonb(d)::text, '|' order by d.store_id, d.observed_day)) from public.biteboss_store_detail_daily_v101 d
    ) x on x.t = s.t
  loop
    if rec.h is distinct from rec.now_h then raise exception 'FAIL 102-0a: % changed by the migration', rec.t; end if;
  end loop;
  if (select plan || '/' || coalesce(expires_at::text, 'none') from public.biteboss_store_plans_v102
       where store_id = '55555555-5555-5555-5555-555555555555') is distinct from 'pro/none' then
    raise exception 'FAIL 102-0b: store 5 plan not migrated as is';
  end if;
  if exists (select 1 from public.biteboss_app_config where key = 'store_plans') then
    raise exception 'FAIL 102-0c: store_plans still in the public config';
  end if;
  if (select value from public.biteboss_store_plans_legacy_v102) is distinct from
     '[{"store_id":"55555555-5555-5555-5555-555555555555","plan":"pro"}]'::jsonb then
    raise exception 'FAIL 102-0d: legacy backup';
  end if;
  if (select count(*) from public.biteboss_store_plan_history_v102 where source = 'migration') is distinct from 1::bigint then
    raise exception 'FAIL 102-0e: migration history';
  end if;
  if (select count(*) from public.biteboss_partner_contract_history_v102 where source = 'backfill')
     is distinct from (select count(*) from public.biteboss_partner_contracts_v860) then
    raise exception 'FAIL 102-0f: contract history backfill';
  end if;
  if (select count(*) from public.biteboss_billing_month_history_v102 where source = 'backfill')
     is distinct from (select count(*) from public.biteboss_billing_months_v880) then
    raise exception 'FAIL 102-0g: billing history backfill';
  end if;
  begin
    insert into public.biteboss_app_config (key, value) values ('store_plans', '[]');
    raise exception 'FAIL 102-0h: store_plans write accepted';
  exception when insufficient_privilege then null;
  end;
end $$;

-- Invalid / unknown entries in an old JSON: invalid expiry -> not PRO.
do $$
begin
  if public.biteboss_try_timestamptz_v102('2026-13-45') is not null
     or public.biteboss_try_timestamptz_v102('2026-01-02T00:00:00+09:00') is null then
    raise exception 'FAIL 102-0i: timestamp parser';
  end if;
end $$;

-- ---------------------------------------------------------------------
-- 1. PRO is enforced on the server
-- ---------------------------------------------------------------------
-- Public growth RPC: no account counts; source not callable by clients.
begin;
set local role anon;
do $$
declare g jsonb;
begin
  g := public.biteboss_store_public_growth_v63('55555555-5555-5555-5555-555555555555', 30);
  if g->>'visits' is distinct from '12' or g ? 'unique_visitors' or g ? 'repeat_visitors' then
    raise exception 'FAIL 102-1a: public growth exposes private counts: %', g;
  end if;
  begin
    perform public.biteboss_store_public_growth_src_v102('55555555-5555-5555-5555-555555555555', 30);
    raise exception 'FAIL 102-1b: source callable by anon';
  exception when insufficient_privilege then null;
  end;
  if (select array_agg(store_id order by store_id) from public.biteboss_public_pro_stores_v102(array[
        '55555555-5555-5555-5555-555555555555','66666666-6666-6666-6666-666666666666','77777777-7777-7777-7777-777777777777']::uuid[]))
     is distinct from array['55555555-5555-5555-5555-555555555555']::uuid[] then
    raise exception 'FAIL 102-1c: public PRO list';
  end if;
end $$;
commit;

begin;
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000d1';
do $$
begin
  begin
    perform public.biteboss_store_public_growth_src_v102('55555555-5555-5555-5555-555555555555', 30);
    raise exception 'FAIL 102-1d: source callable by authenticated';
  exception when insufficient_privilege then null;
  end;
  begin
    perform 1 from public.biteboss_store_plans_v102;
    raise exception 'FAIL 102-1e: plan table readable';
  exception when insufficient_privilege then null;
  end;
end $$;
commit;

-- PRO store, own session: metrics returned.
begin;
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000a1';
set local mock.store_id = '55555555-5555-5555-5555-555555555555';
do $$
declare m jsonb; p jsonb; b jsonb; x jsonb;
begin
  m := public.biteboss_store_pro_metrics_v102('55555555-5555-5555-5555-555555555555', 30);
  if m->>'ok' is distinct from 'true' or m->>'game_visit_accounts' is distinct from '7' or m->>'repeat_game_visit_accounts' is distinct from '3' then
    raise exception 'FAIL 102-1f: PRO metrics %', m;
  end if;
  p := public.biteboss_store_plan_v102('55555555-5555-5555-5555-555555555555');
  if p->>'plan' is distinct from 'pro' then raise exception 'FAIL 102-1g: own plan %', p; end if;
  b := public.biteboss_store_benefit_performance_v850('55555555-5555-5555-5555-555555555555', 30);
  if b->>'ok' is distinct from 'true' then raise exception 'FAIL 102-1h: PRO benefit totals %', b; end if;
  -- another store's data with this session
  x := public.biteboss_store_pro_metrics_v102('66666666-6666-6666-6666-666666666666', 30);
  if x->>'error' is distinct from 'NOT_AUTHORIZED' then raise exception 'FAIL 102-1i: other store %', x; end if;
  x := public.biteboss_store_plan_v102('66666666-6666-6666-6666-666666666666');
  if x->>'error' is distinct from 'NOT_AUTHORIZED' then raise exception 'FAIL 102-1j: other store plan %', x; end if;
end $$;
commit;

-- PARTNER store: PRO RPCs refused.
begin;
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000a1';
set local mock.store_id = '66666666-6666-6666-6666-666666666666';
do $$
declare m jsonb; b jsonb;
begin
  m := public.biteboss_store_pro_metrics_v102('66666666-6666-6666-6666-666666666666', 30);
  b := public.biteboss_store_benefit_performance_v850('66666666-6666-6666-6666-666666666666', 30);
  if m->>'error' is distinct from 'PRO_REQUIRED' or b->>'error' is distinct from 'PRO_REQUIRED' then
    raise exception 'FAIL 102-1k: partner got PRO data % %', m, b;
  end if;
end $$;
commit;

-- Expired PRO and inactive store lose PRO (server time).
update public.biteboss_store_plans_v102 set expires_at = now() - interval '1 second' where store_id = '55555555-5555-5555-5555-555555555555';
begin;
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000a1';
set local mock.store_id = '55555555-5555-5555-5555-555555555555';
do $$
declare m jsonb; b jsonb; p jsonb;
begin
  m := public.biteboss_store_pro_metrics_v102('55555555-5555-5555-5555-555555555555', 30);
  b := public.biteboss_store_benefit_performance_v850('55555555-5555-5555-5555-555555555555', 30);
  p := public.biteboss_store_plan_v102('55555555-5555-5555-5555-555555555555');
  if m->>'error' is distinct from 'PRO_REQUIRED' or b->>'error' is distinct from 'PRO_REQUIRED' or p->>'plan' is distinct from 'partner' then
    raise exception 'FAIL 102-1l: expired PRO still served % % %', m, b, p;
  end if;
  if exists (select 1 from public.biteboss_public_pro_stores_v102(array['55555555-5555-5555-5555-555555555555']::uuid[])) then
    raise exception 'FAIL 102-1m: expired PRO listed publicly';
  end if;
end $$;
commit;
update public.biteboss_store_plans_v102 set expires_at = null where store_id = '55555555-5555-5555-5555-555555555555';
update public.biteboss_stores set status = 'inactive' where id = '55555555-5555-5555-5555-555555555555';
do $$ begin
  if public.biteboss_store_plan_active_v102('55555555-5555-5555-5555-555555555555') <> 'partner'
     or exists (select 1 from public.biteboss_public_pro_stores_v102(array['55555555-5555-5555-5555-555555555555']::uuid[])) then
    raise exception 'FAIL 102-1n: inactive store still PRO';
  end if;
end $$;
update public.biteboss_stores set status = 'active' where id = '55555555-5555-5555-5555-555555555555';

-- ---------------------------------------------------------------------
-- 2. Plan administration
-- ---------------------------------------------------------------------
begin;
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-00000000a0a1';
do $$
declare r jsonb;
begin
  r := public.biteboss_admin_store_plan_save_v102('66666666-6666-6666-6666-666666666666', 'pro', current_date + 30, '운영자 시도', 0);
  if r->>'error' is distinct from 'NOT_AUTHORIZED' then raise exception 'FAIL 102-2a: operator saved a plan %', r; end if;
end $$;
commit;

begin;
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-00000000a0a0';
do $$
declare r jsonb; g jsonb;
  s6 constant uuid := '66666666-6666-6666-6666-666666666666';
begin
  r := public.biteboss_admin_store_plan_save_v102(s6, 'pro', current_date + 30, '', 0);
  if r->>'error' is distinct from 'REASON_REQUIRED' then raise exception 'FAIL 102-2b: %', r; end if;
  r := public.biteboss_admin_store_plan_save_v102(s6, 'pro', null, '계약 체결', 0);
  if r->>'error' is distinct from 'EXPIRY_REQUIRED' then raise exception 'FAIL 102-2c: open-ended PRO accepted %', r; end if;
  r := public.biteboss_admin_store_plan_save_v102(s6, 'pro', current_date - 1, '계약 체결', 0);
  if r->>'error' is distinct from 'INVALID_EXPIRY' then raise exception 'FAIL 102-2d: %', r; end if;
  r := public.biteboss_admin_store_plan_save_v102('77777777-7777-7777-7777-777777777777', 'pro', current_date + 30, '계약 체결', 0);
  if r->>'error' is distinct from 'PARTNER_REQUIRED' then raise exception 'FAIL 102-2e: %', r; end if;
  r := public.biteboss_admin_store_plan_save_v102(s6, 'pro', current_date + 30, '계약 체결', 0);
  if r->>'ok' is distinct from 'true' or r->>'revision' is distinct from '1' or r->>'effective' is distinct from 'pro' then raise exception 'FAIL 102-2f: %', r; end if;
  r := public.biteboss_admin_store_plan_save_v102(s6, 'partner', null, '해지', 0);
  if r->>'error' is distinct from 'REVISION_CONFLICT' or r->>'revision' is distinct from '1' then raise exception 'FAIL 102-2g: stale revision accepted %', r; end if;
  r := public.biteboss_admin_store_plan_save_v102(s6, 'pro', current_date + 60, '연장', 1);
  if r->>'revision' is distinct from '2' then raise exception 'FAIL 102-2h: %', r; end if;
  g := public.biteboss_admin_store_plan_get_v102(s6);
  if jsonb_array_length(g->'history') <> 2
     or g->'history'->0->>'reason' is distinct from '연장'
     or g->'history'->0->>'old_expires_at' is distinct from g->'history'->1->>'new_expires_at'
     or g->'history'->0 ? 'changed_by' then
    raise exception 'FAIL 102-2i: plan history %', g;
  end if;
  -- expiry covers the whole day in Korea
  if ((g->'plan'->>'expires_at')::timestamptz at time zone 'Asia/Seoul')::date is distinct from current_date + 61 then
    raise exception 'FAIL 102-2j: expiry boundary %', g->'plan'->>'expires_at';
  end if;
end $$;
commit;

-- ---------------------------------------------------------------------
-- 3. Contracts: history, reason, renewal keeps earlier terms
-- ---------------------------------------------------------------------
begin;
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-00000000a0a0';
do $$
declare r jsonb; h jsonb;
  s6 constant uuid := '66666666-6666-6666-6666-666666666666';
begin
  r := public.biteboss_admin_contract_save_v102(s6, 'pro', current_date - 5, current_date + 25, 50000, 'signed', 0, '');
  if r->>'error' is distinct from 'REASON_REQUIRED' then raise exception 'FAIL 102-3a: %', r; end if;
  r := public.biteboss_admin_contract_save_v102(s6, 'pro', current_date - 5, current_date + 25, 50000, 'signed', 0, '신규 계약');
  if r->>'ok' is distinct from 'true' then raise exception 'FAIL 102-3b: %', r; end if;
  r := public.biteboss_admin_contract_save_v102(s6, 'pro', current_date - 5, current_date + 390, 60000, 'signed', 1, '1년 갱신, 금액 변경');
  if r->>'ok' is distinct from 'true' then raise exception 'FAIL 102-3c: %', r; end if;
  -- old RPC still works and is recorded (without reason)
  r := public.biteboss_admin_contract_save_v860(s6, 'pro', current_date - 5, current_date + 390, 60000, 'signed', 2);
  if r->>'ok' is distinct from 'true' then raise exception 'FAIL 102-3d: %', r; end if;
  h := public.biteboss_admin_contract_history_v102(s6);
  if jsonb_array_length(h->'history') <> 3
     or h->'history'->2->>'monthly_krw' is distinct from '50000'
     or (h->'history'->2->>'ends_on')::date is distinct from current_date + 25
     or h->'history'->1->>'reason' is distinct from '1년 갱신, 금액 변경'
     or h->'history'->0->>'reason' is not null then
    raise exception 'FAIL 102-3e: contract history %', h;
  end if;
end $$;
commit;

begin;
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-00000000a0a1';
do $$ begin
  if public.biteboss_admin_contract_history_v102('66666666-6666-6666-6666-666666666666')->>'error' is distinct from 'NOT_AUTHORIZED' then
    raise exception 'FAIL 102-3f: operator read contract history';
  end if;
end $$;
commit;

do $$ begin
  if (select confdeltype from pg_constraint where conrelid = 'public.biteboss_partner_contracts_v860'::regclass
       and confrelid = 'public.biteboss_stores'::regclass and contype = 'f') not in ('r','a') then
    raise exception 'FAIL 102-3g: contract FK still cascades';
  end if;
  begin
    update public.biteboss_partner_contract_history_v102 set reason = 'x';
    raise exception 'FAIL 102-3h: contract history mutable';
  exception when insufficient_privilege then null;
  end;
end $$;

-- ---------------------------------------------------------------------
-- 4. Store deletion keeps business data
-- ---------------------------------------------------------------------
do $$
begin
  begin
    delete from public.biteboss_stores where id = '55555555-5555-5555-5555-555555555555';
    raise exception 'FAIL 102-4a: store with contract/billing deleted';
  exception when raise_exception then
    if sqlerrm not like 'STORE_HAS_BUSINESS_HISTORY:%' then raise; end if;
  end;
  if not exists (select 1 from public.biteboss_partner_contracts_v860 where store_id = '55555555-5555-5555-5555-555555555555') then
    raise exception 'FAIL 102-4b: contract lost';
  end if;
end $$;
begin;
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-00000000a0a1';
do $$
declare a jsonb; b jsonb; q jsonb;
begin
  a := public.biteboss_admin_store_delete_check_v102('55555555-5555-5555-5555-555555555555');
  b := public.biteboss_admin_store_delete_check_v102('77777777-7777-7777-7777-777777777777');
  if a->>'deletable' is distinct from 'false' or not (a->'reasons' ? 'contract') or not (a->'reasons' ? 'billing')
     or b->>'deletable' is distinct from 'true' then
    raise exception 'FAIL 102-4c: delete check % %', a, b;
  end if;
  q := public.biteboss_admin_storage_cleanup_v102('enqueue', array['stores/7/a.jpg','stores/7/b.jpg'], '77777777-7777-7777-7777-777777777777', 'network');
  if jsonb_array_length(q->'pending') <> 2 then raise exception 'FAIL 102-4d: %', q; end if;
  q := public.biteboss_admin_storage_cleanup_v102('done', array['stores/7/a.jpg']);
  if jsonb_array_length(q->'pending') <> 1 or q->'pending'->0->>'path' is distinct from 'stores/7/b.jpg' then raise exception 'FAIL 102-4e: %', q; end if;
end $$;
commit;
begin;
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000d1';
do $$ begin
  if public.biteboss_admin_storage_cleanup_v102('list', null)->>'error' is distinct from 'NOT_AUTHORIZED'
     or public.biteboss_admin_store_delete_check_v102('77777777-7777-7777-7777-777777777777')->>'error' is distinct from 'NOT_AUTHORIZED' then
    raise exception 'FAIL 102-4f: non-admin';
  end if;
end $$;
commit;
-- A store without business history can still be deleted.
insert into public.biteboss_stores (id, name, status, partnership_status) values ('88888888-8888-8888-8888-888888888888', 'Mistake', 'active', 'unclaimed');
delete from public.biteboss_stores where id = '88888888-8888-8888-8888-888888888888';

-- ---------------------------------------------------------------------
-- 5. Ad conversions: contact before the game event, once per window
-- ---------------------------------------------------------------------
-- user d2, store 6, campaign c102. A visit logged 10 minutes ago, then an
-- impression: the impression came after the visit -> not a conversion.
insert into public.biteboss_event_logs (store_id, user_id, event_type, created_at)
values ('66666666-6666-6666-6666-666666666666', '00000000-0000-0000-0000-0000000000d2', 'store_visit', now() - interval '10 minutes');
begin;
-- (mock: client roles have no INSERT grant on ad tables; the trigger keys on the JWT)
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000d2';
insert into public.biteboss_ad_attribution_events (campaign_id, event_type, session_key, store_id, placement)
values ('c102', 'impression', '9a1c2b9a-8d7e-4c6b-9a5f-1e2d3c4b5a69:takeover:66666666-6666-6666-6666-666666666666', '66666666-6666-6666-6666-666666666666', 'takeover');
commit;
begin;
-- (mock: client roles have no INSERT grant on ad tables; the trigger keys on the JWT)
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000d2';
insert into public.biteboss_ad_attribution_events (campaign_id, event_type, session_key, store_id, placement)
values ('c102', 'visit', '9a1c2b9a-8d7e-4c6b-9a5f-1e2d3c4b5a69:conversion:66666666-6666-6666-6666-666666666666', '66666666-6666-6666-6666-666666666666', 'conversion');
commit;
do $$ begin
  if exists (select 1 from public.biteboss_ad_attribution_events where campaign_id = 'c102' and event_type = 'visit') then
    raise exception 'FAIL 102-5a: visit before the ad contact counted';
  end if;
end $$;

-- A new visit after the impression counts once, however often it is sent.
insert into public.biteboss_event_logs (store_id, user_id, event_type, created_at)
values ('66666666-6666-6666-6666-666666666666', '00000000-0000-0000-0000-0000000000d2', 'store_visit', clock_timestamp());
begin;
-- (mock: client roles have no INSERT grant on ad tables; the trigger keys on the JWT)
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000d2';
insert into public.biteboss_ad_attribution_events (campaign_id, event_type, session_key, store_id, placement)
select 'c102', 'visit', '9a1c2b9a-8d7e-4c6b-9a5f-1e2d3c4b5a69:conversion:66666666-6666-6666-6666-666666666666', '66666666-6666-6666-6666-666666666666', 'conversion'
  from generate_series(1, 3);
commit;
begin;
-- (mock: client roles have no INSERT grant on ad tables; the trigger keys on the JWT)
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000d2';
insert into public.biteboss_ad_attribution_events (campaign_id, event_type, session_key, store_id, placement)
values ('c102', 'visit', '9a1c2b9a-8d7e-4c6b-9a5f-1e2d3c4b5a69:conversion:66666666-6666-6666-6666-666666666666', '66666666-6666-6666-6666-666666666666', 'conversion');
-- a visit event does not prove a capture
insert into public.biteboss_ad_attribution_events (campaign_id, event_type, session_key, store_id, placement)
values ('c102', 'capture', '9a1c2b9a-8d7e-4c6b-9a5f-1e2d3c4b5a69:conversion:66666666-6666-6666-6666-666666666666', '66666666-6666-6666-6666-666666666666', 'conversion');
commit;
do $$ begin
  if (select count(*) from public.biteboss_ad_attribution_events where campaign_id = 'c102' and event_type = 'visit') is distinct from 1::bigint
     or exists (select 1 from public.biteboss_ad_attribution_events where campaign_id = 'c102' and event_type = 'capture') then
    raise exception 'FAIL 102-5b: repeated conversion requests counted';
  end if;
  if (select count(*) from public.biteboss_ad_conversion_claims_v102 where campaign_id = 'c102' and source = 'attribution') is distinct from 1::bigint
     or exists (select 1 from public.biteboss_ad_conversion_claims_v102 where contact_at > game_event_at) then
    raise exception 'FAIL 102-5c: claims';
  end if;
end $$;

-- Capture: needs its own game event; counts once.
insert into public.biteboss_event_logs (store_id, user_id, event_type, created_at)
values ('66666666-6666-6666-6666-666666666666', '00000000-0000-0000-0000-0000000000d2', 'boss_claimed', clock_timestamp());
begin;
-- (mock: client roles have no INSERT grant on ad tables; the trigger keys on the JWT)
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000d2';
insert into public.biteboss_ad_attribution_events (campaign_id, event_type, session_key, store_id, placement)
select 'c102', 'capture', '9a1c2b9a-8d7e-4c6b-9a5f-1e2d3c4b5a69:conversion:66666666-6666-6666-6666-666666666666', '66666666-6666-6666-6666-666666666666', 'conversion'
  from generate_series(1, 2);
-- creative table: impression, then capture, twice
select public.biteboss_track_ad_creative_event_v8211('c102','k1','impression','9a1c2b9a-8d7e-4c6b-9a5f-1e2d3c4b5a69:takeover:66666666-6666-6666-6666-666666666666','66666666-6666-6666-6666-666666666666','takeover');
commit;
insert into public.biteboss_event_logs (store_id, user_id, event_type, created_at)
values ('66666666-6666-6666-6666-666666666666', '00000000-0000-0000-0000-0000000000d2', 'boss_claimed', clock_timestamp());
begin;
-- (mock: client roles have no INSERT grant on ad tables; the trigger keys on the JWT)
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000d2';
select public.biteboss_track_ad_creative_event_v8211('c102','k1','capture','9a1c2b9a-8d7e-4c6b-9a5f-1e2d3c4b5a69:conversion:66666666-6666-6666-6666-666666666666','66666666-6666-6666-6666-666666666666','conversion');
select public.biteboss_track_ad_creative_event_v8211('c102','k1','capture','9a1c2b9a-8d7e-4c6b-9a5f-1e2d3c4b5a69:conversion:66666666-6666-6666-6666-666666666666','66666666-6666-6666-6666-666666666666','conversion');
commit;
do $$ begin
  if (select count(*) from public.biteboss_ad_attribution_events where campaign_id = 'c102' and event_type = 'capture') is distinct from 1::bigint
     or (select count(*) from public.biteboss_ad_creative_events where campaign_id = 'c102' and event_type = 'capture') is distinct from 1::bigint then
    raise exception 'FAIL 102-5d: capture conversions';
  end if;
end $$;

-- After the 7-day window the same user can convert again.
update public.biteboss_ad_conversion_claims_v102 set claimed_at = claimed_at - interval '8 days'
 where campaign_id = 'c102' and conversion_type = 'visit';
begin;
-- (mock: client roles have no INSERT grant on ad tables; the trigger keys on the JWT)
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000d2';
insert into public.biteboss_ad_attribution_events (campaign_id, event_type, session_key, store_id, placement)
values ('c102', 'visit', '9a1c2b9a-8d7e-4c6b-9a5f-1e2d3c4b5a69:conversion:66666666-6666-6666-6666-666666666666', '66666666-6666-6666-6666-666666666666', 'conversion');
commit;
do $$ begin
  if (select count(*) from public.biteboss_ad_attribution_events where campaign_id = 'c102' and event_type = 'visit') is distinct from 2::bigint then
    raise exception 'FAIL 102-5e: new attribution window';
  end if;
end $$;

-- A contact older than 7 days before the event does not count.
begin;
set local request.jwt.claim.role = 'service_role';
insert into public.biteboss_ad_attribution_events (campaign_id, event_type, session_key, store_id, placement, actor_user_id, created_at)
values ('c102-old', 'impression', 'old-key-0001', '66666666-6666-6666-6666-666666666666', 'takeover', '00000000-0000-0000-0000-0000000000d2', now() - interval '8 days');
commit;
do $$ begin
  if public.biteboss_ad_contact_before_v102(null, '00000000-0000-0000-0000-0000000000d2', 'c102-old', '66666666-6666-6666-6666-666666666666', clock_timestamp()) is not null then
    raise exception 'FAIL 102-5f: contact older than 7 days accepted';
  end if;
end $$;

-- ---------------------------------------------------------------------
-- 6. Recent redemptions for staff
-- ---------------------------------------------------------------------
insert into public.biteboss_benefit_token_guard_v850 (store_id, token_hash, used_at, offer_title, player_role)
values ('55555555-5555-5555-5555-555555555555', sha256('seed-102'::bytea), clock_timestamp() - interval '3 minutes', 'Seed offer', 'crew')
on conflict do nothing;
begin;
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000a1';
set local mock.store_id = '55555555-5555-5555-5555-555555555555';
do $$
declare r jsonb; x jsonb;
begin
  r := public.biteboss_store_recent_redemptions_v102('55555555-5555-5555-5555-555555555555', 20);
  if r->>'ok' is distinct from 'true' or jsonb_array_length(r->'items') < 1 or r->'items'->0 ? 'token_hash'
     or r->'items'->0->>'offer_title' is null then
    raise exception 'FAIL 102-6a: %', r;
  end if;
  x := public.biteboss_store_recent_redemptions_v102('66666666-6666-6666-6666-666666666666', 20);
  if x->>'error' is distinct from 'NOT_AUTHORIZED' then raise exception 'FAIL 102-6b: other store list %', x; end if;
end $$;
commit;

-- ---------------------------------------------------------------------
-- 7. Billing
-- ---------------------------------------------------------------------
select set_config('test.month', date_trunc('month', now() at time zone 'Asia/Seoul')::date::text, false);
select set_config('test.prev', (date_trunc('month', now() at time zone 'Asia/Seoul') - interval '1 month')::date::text, false);
begin;
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-00000000a0a0';
do $$
declare r jsonb; g jsonb;
  s5 constant uuid := '55555555-5555-5555-5555-555555555555';
  s6 constant uuid := '66666666-6666-6666-6666-666666666666';
  m constant date := current_setting('test.month')::date;
  pm constant date := current_setting('test.prev')::date;
begin
  -- amount change needs a reason and is recorded
  r := public.biteboss_admin_billing_save_v102(s5, m, 120000, 1, null);
  if r->>'error' is distinct from 'REASON_REQUIRED' then raise exception 'FAIL 102-7a: %', r; end if;
  r := public.biteboss_admin_billing_save_v102(s5, m, 120000, 1, '계약 금액 변경 반영');
  if r->>'ok' is distinct from 'true' then raise exception 'FAIL 102-7b: %', r; end if;
  g := public.biteboss_admin_billing_get_v102(s5, m);
  if g->'history'->0->>'old_amount_krw' is distinct from '100000' or g->'history'->0->>'new_amount_krw' is distinct from '120000'
     or g->'history'->0->>'reason' is distinct from '계약 금액 변경 반영' or jsonb_array_length(g->'history') <> 2 then
    raise exception 'FAIL 102-7c: amount history %', g->'history';
  end if;
  -- same bank reference in another billing month is refused (any case)
  r := public.biteboss_admin_billing_save_v102(s5, pm, 100000, 0, null);
  if r->>'ok' is distinct from 'true' then raise exception 'FAIL 102-7d: %', r; end if;
  r := public.biteboss_admin_billing_receipt_v102(s5, pm, 'tx-1', 60000, pm);
  if r->>'error' is distinct from 'REFERENCE_USED_IN_OTHER_MONTH' or (r->>'billing_month')::date is distinct from m then
    raise exception 'FAIL 102-7e: reference reused %', r;
  end if;
  -- previous month's bill paid this month: billing-month vs deposit-date totals
  r := public.biteboss_admin_billing_receipt_v102(s5, pm, 'TX-PREV', 100000, m);
  if r->>'ok' is distinct from 'true' then raise exception 'FAIL 102-7f: %', r; end if;
  r := public.biteboss_admin_billing_receipt_v102(s5, pm, 'TX-PREV', 100000, m);
  if r->>'duplicate' is distinct from 'true' then raise exception 'FAIL 102-7g: retry %', r; end if;
  -- store 6: bill, then the partnership ends; the open amount can still be received
  r := public.biteboss_admin_billing_save_v102(s6, m, 50000, 0, null);
  if r->>'ok' is distinct from 'true' then raise exception 'FAIL 102-7h: %', r; end if;
end $$;
commit;
update public.biteboss_stores set partnership_status = 'unclaimed' where id = '66666666-6666-6666-6666-666666666666';
select set_config('test.recv5', (select coalesce(sum(effective_amount_krw),0)::text from public.biteboss_billing_receipts_effective_v101
                                  where store_id = '55555555-5555-5555-5555-555555555555' and billing_month = current_setting('test.month')::date), false);
begin;
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-00000000a0a0';
do $$
declare r jsonb; old jsonb; d jsonb; g jsonb;
  s6 constant uuid := '66666666-6666-6666-6666-666666666666';
  m constant date := current_setting('test.month')::date;
  pm constant date := current_setting('test.prev')::date;
begin
  old := public.biteboss_admin_billing_receipt_v880(s6, m, 'BANK-77', 50000, m);
  if old->>'error' is distinct from 'PARTNER_REQUIRED' then raise exception 'FAIL 102-7i: precondition %', old; end if;
  r := public.biteboss_admin_billing_receipt_v102(s6, m, 'BANK-77', 50000, m);
  if r->>'ok' is distinct from 'true' then raise exception 'FAIL 102-7j: ended partner receipt %', r; end if;
  r := public.biteboss_admin_billing_save_v102(s6, (m + interval '1 month')::date, 50000, 0, null);
  if r->>'error' is distinct from 'PARTNER_REQUIRED' then raise exception 'FAIL 102-7k: new bill for ended partner %', r; end if;
  g := public.biteboss_admin_billing_get_v102(s6, m);
  if g->>'received' is distinct from '50000' or g->>'partnered' is distinct from 'false' then raise exception 'FAIL 102-7l: %', g; end if;
  d := public.biteboss_admin_business_dashboard_v102(m);
  -- billing-month basis: store 5 120,000 billed / recv5 received; store 6 50,000 / 50,000
  if d->'billing'->>'billed' is distinct from '170000'
     or (d->'billing'->>'received')::bigint is distinct from current_setting('test.recv5')::bigint + 50000
     or (d->'billing'->>'outstanding')::bigint is distinct from greatest(120000 - current_setting('test.recv5')::bigint, 0) then
    raise exception 'FAIL 102-7m: billing-month totals %', d->'billing';
  end if;
  -- deposit-date basis includes the previous month's bill paid this month
  if (d->'billing'->>'received_by_deposit_date')::bigint is distinct from (d->'billing'->>'received')::bigint + 100000 then
    raise exception 'FAIL 102-7n: deposit-date total %', d->'billing';
  end if;
end $$;
commit;

-- ---------------------------------------------------------------------
-- 8. Dashboard consistency issues
-- ---------------------------------------------------------------------
-- store 5: PRO plan without expiry, signed PRO contract (seed).
-- store 6: signed PRO contract, PRO plan (section 2) -> consistent;
--          make it partner to create the mismatch.
update public.biteboss_stores set partnership_status = 'partnered' where id = '66666666-6666-6666-6666-666666666666';
update public.biteboss_store_plans_v102 set plan = 'partner', expires_at = null where store_id = '66666666-6666-6666-6666-666666666666';
-- store 7 gets a PRO plan row with no contract (direct table write = old data)
update public.biteboss_stores set partnership_status = 'partnered' where id = '77777777-7777-7777-7777-777777777777';
insert into public.biteboss_store_plans_v102 (store_id, plan, expires_at) values ('77777777-7777-7777-7777-777777777777', 'pro', now() + interval '10 days');
insert into public.biteboss_partner_contracts_v860 (store_id, product, starts_on, ends_on, monthly_krw, state, updated_by)
values ('77777777-7777-7777-7777-777777777777', 'pro', current_date - 60, current_date - 1, 30000, 'ended', '00000000-0000-0000-0000-00000000a0a0');
begin;
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-00000000a0a0';
do $$
declare d jsonb; kinds text;
begin
  d := public.biteboss_admin_business_dashboard_v102(current_setting('test.month')::date);
  select string_agg(left(i->>'store_id', 1) || ':' || (i->>'kind'), ',' order by i->>'store_id', i->>'kind') into kinds
    from jsonb_array_elements(d->'issues') i;
  if kinds is distinct from '5:pro_without_expiry,6:pro_contract_without_pro_plan,7:pro_after_contract_end' then
    raise exception 'FAIL 102-8a: issues %', kinds;
  end if;
end $$;
commit;
-- contract without this month's bill
update public.biteboss_partner_contracts_v860 set state = 'signed', ends_on = current_date + 30 where store_id = '77777777-7777-7777-7777-777777777777';
begin;
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-00000000a0a0';
do $$
declare d jsonb;
begin
  d := public.biteboss_admin_business_dashboard_v102(current_setting('test.month')::date);
  if not exists (select 1 from jsonb_array_elements(d->'issues') i where i->>'kind' = 'contract_without_bill' and i->>'store_id' = '77777777-7777-7777-7777-777777777777')
     or exists (select 1 from jsonb_array_elements(d->'issues') i where i->>'kind' = 'contract_without_bill' and i->>'store_id' = '55555555-5555-5555-5555-555555555555') then
    raise exception 'FAIL 102-8b: contract_without_bill %', d->'issues';
  end if;
end $$;
commit;
begin;
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-00000000a0a1';
do $$ begin
  if public.biteboss_admin_business_dashboard_v102(current_setting('test.month')::date)->>'error' is distinct from 'NOT_AUTHORIZED' then
    raise exception 'FAIL 102-8c: operator read the business dashboard';
  end if;
end $$;
commit;

-- ---------------------------------------------------------------------
-- 9. Retention status
-- ---------------------------------------------------------------------
select public.biteboss_store_detail_retention_v101();
do $$
declare s jsonb; v_job bigint;
begin
  s := public.biteboss_retention_status_v102();
  if s->>'last_success_at' is null or s->>'stale' is distinct from 'false' or s->>'job_count' is distinct from '1'
     or s->'jobs'->0->>'jobname' is distinct from 'biteboss-retention-v101' or s->'jobs'->0->>'schedule' is distinct from '0 18 * * *' then
    raise exception 'FAIL 102-9a: %', s;
  end if;
  select jobid into v_job from cron.job where jobname = 'biteboss-retention-v101';
  insert into cron.job_run_details (jobid, status, start_time, end_time, return_message)
  values (v_job, 'failed', now(), now(), 'ERROR: simulated');
  s := public.biteboss_retention_status_v102();
  if s->'last_run'->>'status' is distinct from 'failed' or s->'last_run'->>'message' is distinct from 'ERROR: simulated' then
    raise exception 'FAIL 102-9b: failed run not reported %', s;
  end if;
  update public.biteboss_retention_runs_v101 set ran_at = ran_at - interval '3 days' where ran_at > now() - interval '1 day';
  if (public.biteboss_retention_status_v102()->>'stale') is distinct from 'true' then raise exception 'FAIL 102-9c: stale flag'; end if;
end $$;

-- ---------------------------------------------------------------------
-- 10. Config compare-and-set
-- ---------------------------------------------------------------------
begin;
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-00000000a0a0';
do $$
declare r jsonb;
begin
  r := public.biteboss_admin_config_cas_v102('[{"key":"ad_campaign_settings","value":{"a":1},"expected":null}]');
  if r->>'ok' is distinct from 'true' then raise exception 'FAIL 102-10a: %', r; end if;
  -- a second page that loaded the old (empty) value
  r := public.biteboss_admin_config_cas_v102('[{"key":"ad_campaign_settings","value":{"b":2},"expected":null}]');
  if r->>'error' is distinct from 'CONFIG_CONFLICT' or not (r->'keys' ? 'ad_campaign_settings') then raise exception 'FAIL 102-10b: %', r; end if;
  r := public.biteboss_admin_config_cas_v102('[{"key":"ad_campaign_settings","value":{"a":1,"b":2},"expected":{"a":1}}]');
  if r->>'ok' is distinct from 'true' then raise exception 'FAIL 102-10c: %', r; end if;
  begin
    r := public.biteboss_admin_config_cas_v102('[{"key":"store_plans","value":[]}]');
    raise exception 'FAIL 102-10d: store_plans written through CAS';
  exception when insufficient_privilege then null;
  end;
end $$;
commit;
do $$ begin
  if (select value from public.biteboss_app_config where key = 'ad_campaign_settings') is distinct from '{"a":1,"b":2}'::jsonb then
    raise exception 'FAIL 102-10e: config value';
  end if;
end $$;
begin;
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000d1';
do $$ begin
  if public.biteboss_admin_config_cas_v102('[{"key":"ad_campaign_settings","value":{},"expected":{"a":1,"b":2}}]')->>'error' is distinct from 'NOT_AUTHORIZED' then
    raise exception 'FAIL 102-10f: non-admin config write';
  end if;
end $$;
commit;

select 'ALL 1.0.2 MIGRATION CHECKS PASSED' as result;
