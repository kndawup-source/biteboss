\set ON_ERROR_STOP 1
-- Behaviour checks for sql/biteboss-1.0.1-stabilization.sql on the MOCK schema.
-- Store 5 = 55555555-..., session owner; store 6 = 66666666-...; admin = ...a0a0.

-- ---------------------------------------------------------------------
-- 0. Existing data preserved by the migration
-- ---------------------------------------------------------------------
do $$
declare rec record;
begin
  for rec in
    select s.t, s.h, x.h as now_h from public.__snapshot_101 s
    join (
      select 'receipts' as t, md5(string_agg(to_jsonb(r)::text, '|' order by r.reference)) as h from public.biteboss_billing_receipts_v880 r
      union all select 'months', md5(string_agg(to_jsonb(m)::text, '|' order by m.store_id, m.billing_month)) from public.biteboss_billing_months_v880 m
      union all select 'contracts', md5(string_agg(to_jsonb(c)::text, '|' order by c.store_id)) from public.biteboss_partner_contracts_v860 c
      union all select 'benefit_days', md5(string_agg(to_jsonb(b)::text, '|' order by b.store_id, b.redeemed_day)) from public.biteboss_benefit_days_v850 b
      union all select 'ad_events', md5(string_agg(to_jsonb(e)::text, '|' order by e.id)) from public.biteboss_ad_events e
      union all select 'attribution', md5(string_agg(to_jsonb(a)::text, '|' order by a.id)) from public.biteboss_ad_attribution_events a
      union all select 'detail_raw', md5(string_agg(d.store_id::text || d.user_id::text || d.observed_day::text, '|' order by d.store_id, d.user_id, d.observed_day)) from public.biteboss_store_detail_days_v840 d
    ) x on x.t = s.t
  loop
    if rec.h is distinct from rec.now_h then raise exception 'FAIL 101-0: % changed by the migration', rec.t; end if;
  end loop;
  if (select is_anonymous from public.biteboss_store_detail_days_v840 where user_id = '00000000-0000-0000-0000-0000000000f1' limit 1) is not true
     or (select bool_and(is_anonymous = false) from public.biteboss_store_detail_days_v840 where user_id = '00000000-0000-0000-0000-0000000000d1') is not true then
    raise exception 'FAIL 101-0b: member/guest backfill';
  end if;
  if (select member_account_days || '/' || anonymous_account_days from public.biteboss_store_detail_daily_v101
       where store_id = '55555555-5555-5555-5555-555555555555' and observed_day = (now() at time zone 'Asia/Seoul')::date - 1) is distinct from '2/1' then
    raise exception 'FAIL 101-0c: daily aggregate backfill';
  end if;
end $$;

-- ---------------------------------------------------------------------
-- 1. Benefit redemption
-- ---------------------------------------------------------------------
-- (app-role blocks only call RPCs; table reads happen as the owner)
select set_config('test.days_before', (select coalesce(sum(confirmed_redemptions),0)::text from public.biteboss_benefit_days_v850
                                        where store_id = '55555555-5555-5555-5555-555555555555'), false);
begin;
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000a1';
set local mock.store_id = '55555555-5555-5555-5555-555555555555';
do $$
declare r1 jsonb; r2 jsonb; r3 jsonb; r4 jsonb;
  s5 constant uuid := '55555555-5555-5555-5555-555555555555';
  req constant uuid := '11111111-aaaa-4aaa-8aaa-000000000001';
begin
  r1 := public.biteboss_store_redeem_offer_pass_v101(s5, 'aaaa0001', req);
  if r1->>'ok' is distinct from 'true' or r1->>'replayed' is distinct from 'false' or r1->>'player_name' is distinct from 'Player One' then raise exception 'FAIL 101-1a: %', r1; end if;
  -- lost response: same request retried
  r2 := public.biteboss_store_redeem_offer_pass_v101(s5, 'AAAA0001', req);
  if r2->>'ok' is distinct from 'true' or r2->>'replayed' is distinct from 'true' or r2->>'recorded_at' is distinct from r1->>'recorded_at' or r2->>'offer_title' is distinct from 'Free coffee' then
    raise exception 'FAIL 101-1b: retry must return the original result: %', r2;
  end if;
  if r2 ? 'player_name' and r2->>'player_name' is not null then raise exception 'FAIL 101-1b2: player name must not be stored'; end if;
  -- another device / request for the same code
  r3 := public.biteboss_store_redeem_offer_pass_v101(s5, 'AAAA0001', '11111111-aaaa-4aaa-8aaa-000000000002');
  if r3->>'error' is distinct from 'ALREADY_REDEEMED' or r3->>'redeemed_here' is distinct from 'true' or r3->>'recent' is distinct from 'true' or r3->>'redeemed_at' is distinct from r1->>'recorded_at' then
    raise exception 'FAIL 101-1c: %', r3;
  end if;
  -- 1.0.0 client path (v850 wrapper, no request id)
  r4 := public.biteboss_store_redeem_offer_pass_v850(s5, 'AAAA0001');
  if r4->>'error' is distinct from 'ALREADY_REDEEMED' or r4->>'redeemed_at' is distinct from r1->>'recorded_at' then raise exception 'FAIL 101-1d: %', r4; end if;
  -- v850 wrapper still redeems and counts once
  r4 := public.biteboss_store_redeem_offer_pass_v850(s5, 'AAAA0002');
  if r4->>'ok' is distinct from 'true' or r4->>'recorded' is distinct from 'true' then raise exception 'FAIL 101-1f: %', r4; end if;
end $$;
commit;
do $$ begin
  if (select coalesce(sum(confirmed_redemptions),0) from public.biteboss_benefit_days_v850 where store_id = '55555555-5555-5555-5555-555555555555')
     is distinct from current_setting('test.days_before')::bigint + 2 then
    raise exception 'FAIL 101-1e: AAAA0001 (redeem, retry, other device, v850) and AAAA0002 must count exactly 2';
  end if;
end $$;

-- Old redemption (outside 15 minutes) is "used earlier", not "just now".
update public.biteboss_benefit_token_guard_v850 set used_at = used_at - interval '2 hours'
 where store_id = '55555555-5555-5555-5555-555555555555';
begin;
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000a1';
set local mock.store_id = '55555555-5555-5555-5555-555555555555';
do $$ declare r jsonb; begin
  r := public.biteboss_store_redeem_offer_pass_v101('55555555-5555-5555-5555-555555555555', 'AAAA0001', '11111111-aaaa-4aaa-8aaa-000000000003');
  if r->>'error' is distinct from 'ALREADY_REDEEMED' or r->>'recent' is distinct from 'false' or r->>'redeemed_here' is distinct from 'true' then raise exception 'FAIL 101-1g: %', r; end if;
end $$;
commit;

-- Legacy RPC error: the attempt is counted, its partial write rolls back.
select set_config('test.attempts_before', (select coalesce(sum(attempts),0)::text from public.biteboss_benefit_attempts_v850
                                            where store_id = '55555555-5555-5555-5555-555555555555'), false);
begin;
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000a1';
set local mock.store_id = '55555555-5555-5555-5555-555555555555';
set local mock.legacy_raise = '1';
do $$ declare r jsonb; begin
  r := public.biteboss_store_redeem_offer_pass_v101('55555555-5555-5555-5555-555555555555', 'AAAA0003', null);
  if r->>'error' is distinct from 'REDEEM_FAILED' then raise exception 'FAIL 101-1h: %', r; end if;
  r := public.biteboss_store_redeem_offer_pass_v101('55555555-5555-5555-5555-555555555555', 'AAAA0003', null);
  if r->>'error' is distinct from 'REDEEM_FAILED' then raise exception 'FAIL 101-1h2: %', r; end if;
end $$;
commit;
do $$ begin
  if (select coalesce(sum(attempts),0) from public.biteboss_benefit_attempts_v850 where store_id = '55555555-5555-5555-5555-555555555555')
     is distinct from current_setting('test.attempts_before')::integer + 2 then
    raise exception 'FAIL 101-1i: failed legacy calls must still be counted as attempts';
  end if;
  if (select used from public.mock_offer_passes where token = 'AAAA0003') then raise exception 'FAIL 101-1j: legacy partial write not rolled back'; end if;
end $$;

-- Direct legacy path is closed; store isolation holds.
begin;
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000a2';
set local mock.store_id = '66666666-6666-6666-6666-666666666666';
do $$ declare r jsonb; begin
  begin
    perform public.biteboss_store_redeem_offer_pass('66666666-6666-6666-6666-666666666666', 'BBBB0001');
    raise exception 'FAIL 101-1k: legacy redeem RPC still callable';
  exception when insufficient_privilege then null; end;
  r := public.biteboss_store_redeem_offer_pass_v101('55555555-5555-5555-5555-555555555555', 'AAAA0004', null);
  if r->>'error' is distinct from 'NOT_AUTHORIZED' then raise exception 'FAIL 101-1l: cross-store redeem %', r; end if;
  r := public.biteboss_store_redeem_offer_pass_v101('66666666-6666-6666-6666-666666666666', 'AAAA0004', null);
  if r->>'error' is distinct from 'PASS_NOT_FOUND' then raise exception 'FAIL 101-1m: other store code %', r; end if;
  if (public.biteboss_store_performance_v841('55555555-5555-5555-5555-555555555555', 30))->>'error' is distinct from 'NOT_AUTHORIZED'
     or (public.biteboss_store_month_report_v900('55555555-5555-5555-5555-555555555555', date_trunc('month', now() at time zone 'Asia/Seoul')::date))->>'error' is distinct from 'NOT_AUTHORIZED'
     or (public.biteboss_store_benefit_performance_v850('55555555-5555-5555-5555-555555555555', 30))->>'error' is distinct from 'NOT_AUTHORIZED' then
    raise exception 'FAIL 101-1o: store 6 session read store 5 metrics';
  end if;
end $$;
commit;
do $$ begin
  if exists (select 1 from public.biteboss_benefit_token_guard_v850 where store_id = '66666666-6666-6666-6666-666666666666') then
    raise exception 'FAIL 101-1n: guard written for a failed redemption';
  end if;
end $$;

-- ---------------------------------------------------------------------
-- 2. Advertising
-- ---------------------------------------------------------------------
do $$
declare
  base constant text := '3f1c2b9a-8d7e-4c6b-9a5f-1e2d3c4b5a69';
  st constant text := '55555555-5555-5555-5555-555555555555';
begin
  -- formats produced by ads.js
  if not public.biteboss_ad_session_key_valid_v101(base, 'impression')
     or not public.biteboss_ad_session_key_valid_v101('1764400000000-k3j4h5g6', 'click')
     or not public.biteboss_ad_session_key_valid_v101(base || ':store-list:3', 'impression')
     or not public.biteboss_ad_session_key_valid_v101(base || ':takeover:' || st, 'impression')
     or not public.biteboss_ad_session_key_valid_v101(base || ':conversion:' || st, 'visit')
     or not public.biteboss_ad_session_key_valid_v101(base || ':conversion:' || st, 'capture') then
    raise exception 'FAIL 101-2a: client session key rejected';
  end if;
  if length(base || ':takeover:' || st) <= 64 then raise exception 'FAIL 101-2a2: takeover key must exceed the old 64 limit'; end if;
  if public.biteboss_ad_session_key_valid_v101(base || ':conversion:' || st, 'impression')
     or public.biteboss_ad_session_key_valid_v101(base, 'visit')
     or public.biteboss_ad_session_key_valid_v101('short', 'impression')
     or public.biteboss_ad_session_key_valid_v101(base || ':takeover:not-a-store', 'impression')
     or public.biteboss_ad_session_key_valid_v101(repeat('x', 201), 'impression')
     or public.biteboss_ad_session_key_valid_v101(base || '<script>', 'impression')
     or public.biteboss_ad_session_key_valid_v101(null, 'impression') then
    raise exception 'FAIL 101-2b: invalid session key accepted';
  end if;
end $$;

-- Legacy ad table: the 82-char takeover impression is now recorded.
begin;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000d1';
insert into public.biteboss_ad_events (campaign_id, event_type, session_key, store_id)
values ('c101', 'impression', '3f1c2b9a-8d7e-4c6b-9a5f-1e2d3c4b5a69:takeover:55555555-5555-5555-5555-555555555555', '55555555-5555-5555-5555-555555555555'),
       ('c101', 'impression', repeat('z', 70), '55555555-5555-5555-5555-555555555555');
commit;
do $$ begin
  if (select count(*) from public.biteboss_ad_events where campaign_id = 'c101') is distinct from 1
     or not exists (select 1 from public.biteboss_ad_events where campaign_id = 'c101' and length(session_key) = 82) then
    raise exception 'FAIL 101-2c: takeover key not recorded or junk key accepted';
  end if;
end $$;

-- Conversions need prior contact (same campaign + store) and a game event.
begin;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000d1';
-- 1) visit without any prior contact -> dropped
insert into public.biteboss_ad_attribution_events (campaign_id, event_type, session_key, store_id, placement)
values ('c101', 'visit', '3f1c2b9a-8d7e-4c6b-9a5f-1e2d3c4b5a69:conversion:55555555-5555-5555-5555-555555555555', '55555555-5555-5555-5555-555555555555', 'conversion');
-- 2) impression for the target store
insert into public.biteboss_ad_attribution_events (campaign_id, event_type, session_key, store_id, placement)
values ('c101', 'impression', '3f1c2b9a-8d7e-4c6b-9a5f-1e2d3c4b5a69:takeover:55555555-5555-5555-5555-555555555555', '55555555-5555-5555-5555-555555555555', 'takeover');
-- 3) visit after impression but no game event -> dropped
insert into public.biteboss_ad_attribution_events (campaign_id, event_type, session_key, store_id, placement)
values ('c101', 'visit', '3f1c2b9a-8d7e-4c6b-9a5f-1e2d3c4b5a69:conversion:55555555-5555-5555-5555-555555555555', '55555555-5555-5555-5555-555555555555', 'conversion');
commit;
do $$ begin
  if exists (select 1 from public.biteboss_ad_attribution_events where campaign_id = 'c101' and event_type = 'visit') then
    raise exception 'FAIL 101-2d: unverified visit recorded';
  end if;
  if not exists (select 1 from public.biteboss_ad_attribution_events where campaign_id = 'c101' and event_type = 'impression') then
    raise exception 'FAIL 101-2e: valid impression dropped';
  end if;
end $$;
insert into public.biteboss_event_logs (store_id, user_id, event_type) values
  ('55555555-5555-5555-5555-555555555555', '00000000-0000-0000-0000-0000000000d1', 'store_visit');
begin;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000d1';
-- 4) store_visit logged: visit accepted, capture still rejected
insert into public.biteboss_ad_attribution_events (campaign_id, event_type, session_key, store_id, placement)
values ('c101', 'visit', '3f1c2b9a-8d7e-4c6b-9a5f-1e2d3c4b5a69:conversion:55555555-5555-5555-5555-555555555555', '55555555-5555-5555-5555-555555555555', 'conversion'),
       ('c101', 'capture', '3f1c2b9a-8d7e-4c6b-9a5f-1e2d3c4b5a69:conversion:55555555-5555-5555-5555-555555555555', '55555555-5555-5555-5555-555555555555', 'conversion'),
-- 5) other store: no prior contact for it -> dropped
       ('c101', 'visit', '3f1c2b9a-8d7e-4c6b-9a5f-1e2d3c4b5a69:conversion:66666666-6666-6666-6666-666666666666', '66666666-6666-6666-6666-666666666666', 'conversion');
commit;
do $$ begin
  if (select string_agg(event_type || '@' || left(store_id::text, 1), ',' order by event_type) from public.biteboss_ad_attribution_events
       where campaign_id = 'c101' and event_type in ('visit','capture')) is distinct from 'visit@5' then
    raise exception 'FAIL 101-2f: verified conversions';
  end if;
end $$;
insert into public.biteboss_event_logs (store_id, user_id, event_type) values
  ('55555555-5555-5555-5555-555555555555', '00000000-0000-0000-0000-0000000000d1', 'boss_claimed');
begin;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000d1';
insert into public.biteboss_ad_attribution_events (campaign_id, event_type, session_key, store_id, placement)
values ('c101', 'capture', '3f1c2b9a-8d7e-4c6b-9a5f-1e2d3c4b5a69:conversion:55555555-5555-5555-5555-555555555555', '55555555-5555-5555-5555-555555555555', 'conversion');
-- creative table: impression, then a verified capture
select public.biteboss_track_ad_creative_event_v8211('c101','k1','impression','3f1c2b9a-8d7e-4c6b-9a5f-1e2d3c4b5a69:takeover:55555555-5555-5555-5555-555555555555','55555555-5555-5555-5555-555555555555','takeover');
select public.biteboss_track_ad_creative_event_v8211('c101','k1','capture','3f1c2b9a-8d7e-4c6b-9a5f-1e2d3c4b5a69:conversion:55555555-5555-5555-5555-555555555555','55555555-5555-5555-5555-555555555555','conversion');
select public.biteboss_track_ad_creative_event_v8211('c101','k1','visit','3f1c2b9a-8d7e-4c6b-9a5f-1e2d3c4b5a69:conversion:66666666-6666-6666-6666-666666666666','66666666-6666-6666-6666-666666666666','conversion');
commit;
-- a user without any game event cannot convert even with contact
begin;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000d2';
select public.biteboss_track_ad_creative_event_v8211('c101','k1','impression','8a1c2b9a-8d7e-4c6b-9a5f-1e2d3c4b5a69:store-list:1','55555555-5555-5555-5555-555555555555','list');
select public.biteboss_track_ad_creative_event_v8211('c101','k1','capture','8a1c2b9a-8d7e-4c6b-9a5f-1e2d3c4b5a69:conversion:55555555-5555-5555-5555-555555555555','55555555-5555-5555-5555-555555555555','conversion');
commit;
do $$ begin
  if not exists (select 1 from public.biteboss_ad_attribution_events where campaign_id = 'c101' and event_type = 'capture') then
    raise exception 'FAIL 101-2g: verified capture dropped';
  end if;
  if (select string_agg(event_type || ':' || right(user_id::text, 2), ',' order by event_type, user_id)
        from public.biteboss_ad_creative_events where campaign_id = 'c101') is distinct from 'capture:d1,impression:d1,impression:d2' then
    raise exception 'FAIL 101-2h: creative conversions %', (select string_agg(event_type || ':' || right(user_id::text, 2), ',') from public.biteboss_ad_creative_events where campaign_id = 'c101');
  end if;
end $$;

-- A game event alone is not enough: no ad contact for this campaign.
begin;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000d1';
insert into public.biteboss_ad_attribution_events (campaign_id, event_type, session_key, store_id, placement)
values ('c-noad', 'visit', '3f1c2b9a-8d7e-4c6b-9a5f-1e2d3c4b5a69:conversion:55555555-5555-5555-5555-555555555555', '55555555-5555-5555-5555-555555555555', 'conversion'),
       ('c-noad', 'capture', '3f1c2b9a-8d7e-4c6b-9a5f-1e2d3c4b5a69:conversion:55555555-5555-5555-5555-555555555555', '55555555-5555-5555-5555-555555555555', 'conversion');
select public.biteboss_track_ad_creative_event_v8211('c-noad','k1','capture','3f1c2b9a-8d7e-4c6b-9a5f-1e2d3c4b5a69:conversion:55555555-5555-5555-5555-555555555555','55555555-5555-5555-5555-555555555555','conversion');
-- contact with a different store of the same campaign does not count either
select public.biteboss_track_ad_creative_event_v8211('c-other','k1','impression','3f1c2b9a-8d7e-4c6b-9a5f-1e2d3c4b5a69:takeover:66666666-6666-6666-6666-666666666666','66666666-6666-6666-6666-666666666666','takeover');
select public.biteboss_track_ad_creative_event_v8211('c-other','k1','capture','3f1c2b9a-8d7e-4c6b-9a5f-1e2d3c4b5a69:conversion:55555555-5555-5555-5555-555555555555','55555555-5555-5555-5555-555555555555','conversion');
commit;
do $$ begin
  if exists (select 1 from public.biteboss_ad_attribution_events where campaign_id = 'c-noad')
     or exists (select 1 from public.biteboss_ad_creative_events where campaign_id in ('c-noad','c-other') and event_type in ('visit','capture')) then
    raise exception 'FAIL 101-2i: conversion without prior ad contact for that campaign and store';
  end if;
end $$;

-- ---------------------------------------------------------------------
-- 3. Billing receipt void / correct
-- ---------------------------------------------------------------------
begin;
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-00000000a0a0';
do $$
declare
  s5 constant uuid := '55555555-5555-5555-5555-555555555555';
  m constant date := date_trunc('month', now() at time zone 'Asia/Seoul')::date;
  r jsonb; g jsonb; d jsonb;
begin
  r := public.biteboss_admin_billing_receipt_adjust_v101(s5, m, 'TX-1', 'correct', 50000, '금액 오입력', 0);
  if r->>'ok' is distinct from 'true' or (r->>'effective_amount_krw')::bigint is distinct from 50000 then raise exception 'FAIL 101-3a: %', r; end if;
  g := public.biteboss_admin_billing_get_v880(s5, m);
  if (g->>'received')::bigint is distinct from 60000 or (g->'overall'->>'outstanding')::bigint is distinct from 40000 then raise exception 'FAIL 101-3b: %', g; end if;
  if (select x->>'status' from jsonb_array_elements(g->'receipts') x where x->>'reference' = 'TX-1') is distinct from 'corrected'
     or (select (x->>'amount_krw')::bigint from jsonb_array_elements(g->'receipts') x where x->>'reference' = 'TX-1') is distinct from 60000 then
    raise exception 'FAIL 101-3c: receipt list must keep the original and show the correction';
  end if;
  -- lost response, same request again -> duplicate, not a second adjustment
  r := public.biteboss_admin_billing_receipt_adjust_v101(s5, m, 'TX-1', 'correct', 50000, '금액 오입력', 0);
  if r->>'ok' is distinct from 'true' or r->>'duplicate' is distinct from 'true' then raise exception 'FAIL 101-3d: %', r; end if;
  -- stale view of the receipt
  r := public.biteboss_admin_billing_receipt_adjust_v101(s5, m, 'TX-1', 'correct', 40000, '다른 정정', 0);
  if r->>'error' is distinct from 'ADJUSTMENT_CONFLICT' then raise exception 'FAIL 101-3e: %', r; end if;
  r := public.biteboss_admin_billing_receipt_adjust_v101(s5, m, 'TX-1', 'correct', 50000, '변경 없음', 1);
  if r->>'error' is distinct from 'NO_CHANGE' then raise exception 'FAIL 101-3f: %', r; end if;
  r := public.biteboss_admin_billing_receipt_adjust_v101(s5, m, 'TX-1', 'void', null, '중복 입금 기록', 1);
  if r->>'ok' is distinct from 'true' or (r->>'effective_amount_krw')::bigint is distinct from 0 then raise exception 'FAIL 101-3g: %', r; end if;
  r := public.biteboss_admin_billing_receipt_adjust_v101(s5, m, 'TX-1', 'void', null, '두 번째 취소', 2);
  if r->>'error' is distinct from 'ALREADY_VOIDED' then raise exception 'FAIL 101-3h: %', r; end if;
  r := public.biteboss_admin_billing_receipt_adjust_v101(s5, m, 'TX-1', 'correct', 1000, '취소 후 정정', 2);
  if r->>'error' is distinct from 'ALREADY_VOIDED' then raise exception 'FAIL 101-3i: %', r; end if;
  r := public.biteboss_admin_billing_receipt_adjust_v101(s5, m, 'TX-1', 'void', null, 'x', 2);
  if r->>'error' is distinct from 'INVALID_INPUT' then raise exception 'FAIL 101-3j: reason is required'; end if;
  r := public.biteboss_admin_billing_receipt_adjust_v101(s5, m, 'NOPE', 'void', null, '없는 기록', 0);
  if r->>'error' is distinct from 'RECEIPT_NOT_FOUND' then raise exception 'FAIL 101-3k: %', r; end if;
  g := public.biteboss_admin_billing_get_v880(s5, m);
  if (g->>'received')::bigint is distinct from 10000 or (g->'overall'->>'outstanding')::bigint is distinct from 90000 then raise exception 'FAIL 101-3l: %', g; end if;
  d := public.biteboss_admin_business_dashboard_v890(m);
  if (d->'billing'->>'received')::bigint is distinct from 10000 or (d->'billing'->>'outstanding')::bigint is distinct from 90000 then raise exception 'FAIL 101-3m: dashboard %', d->'billing'; end if;
end $$;
commit;
do $$ declare a record; begin
  select * into a from public.biteboss_billing_receipt_adjustments_v101 where reference = 'TX-1' and action = 'void';
  if a.processed_by is distinct from '00000000-0000-0000-0000-00000000a0a0' or a.reason is distinct from '중복 입금 기록' or a.processed_at is null then
    raise exception 'FAIL 101-3n: audit fields';
  end if;
  if (select amount_krw from public.biteboss_billing_receipts_v880 where reference = 'TX-1') is distinct from 60000 then raise exception 'FAIL 101-3o: original changed'; end if;
  begin
    update public.biteboss_billing_receipts_v880 set amount_krw = 1 where reference = 'TX-1';
    raise exception 'FAIL 101-3p: original receipt updatable';
  exception when insufficient_privilege then null; end;
  begin
    delete from public.biteboss_billing_receipts_v880 where reference = 'TX-1';
    raise exception 'FAIL 101-3q: original receipt deletable';
  exception when insufficient_privilege then null; end;
  begin
    delete from public.biteboss_billing_receipt_adjustments_v101 where reference = 'TX-1';
    raise exception 'FAIL 101-3r: adjustment deletable';
  exception when insufficient_privilege then null; end;
end $$;
begin;
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-00000000a0a1';  -- operator, not super admin
do $$ begin
  if (public.biteboss_admin_billing_receipt_adjust_v101('55555555-5555-5555-5555-555555555555', date_trunc('month', now() at time zone 'Asia/Seoul')::date, 'TX-2', 'void', null, '권한 없음', 0))->>'error' is distinct from 'NOT_AUTHORIZED' then
    raise exception 'FAIL 101-3s: non-super-admin adjusted';
  end if;
  begin
    perform 1 from public.biteboss_billing_receipt_adjustments_v101;
    raise exception 'FAIL 101-3t: adjustments readable by app role';
  exception when insufficient_privilege then null; end;
end $$;
commit;

-- ---------------------------------------------------------------------
-- 4. Store-detail privacy, member/guest split, retention
-- ---------------------------------------------------------------------
begin;
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000d1';
set local request.jwt.claims = '{"is_anonymous": false}';
select public.biteboss_track_store_detail_v840('55555555-5555-5555-5555-555555555555');
commit;
begin;
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000f2';
set local request.jwt.claims = '{"is_anonymous": true}';
select public.biteboss_track_store_detail_v840('55555555-5555-5555-5555-555555555555');
select public.biteboss_track_store_detail_v840('55555555-5555-5555-5555-555555555555');
commit;
begin;
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000f3';  -- no claim: auth.users says guest
select public.biteboss_track_store_detail_v840('55555555-5555-5555-5555-555555555555');
commit;
do $$ begin
  if (select member_account_days || '/' || anonymous_account_days from public.biteboss_store_detail_daily_v101
       where store_id = '55555555-5555-5555-5555-555555555555' and observed_day = (now() at time zone 'Asia/Seoul')::date) is distinct from '1/2' then
    raise exception 'FAIL 101-4a: today aggregate %', (select member_account_days || '/' || anonymous_account_days from public.biteboss_store_detail_daily_v101 where store_id = '55555555-5555-5555-5555-555555555555' and observed_day = (now() at time zone 'Asia/Seoul')::date);
  end if;
end $$;

begin;
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000a1';
set local mock.store_id = '55555555-5555-5555-5555-555555555555';
do $$ declare p jsonb; begin
  p := public.biteboss_store_performance_v841('55555555-5555-5555-5555-555555555555', 7);
  -- members: d1 (3 days), d2 (1 day); guests f1 (2), f2, f3 (1 each)
  if p->>'metric_scope' is distinct from 'members' or (p->>'account_days')::int is distinct from 4 or (p->>'unique_accounts')::int is distinct from 2
     or (p->>'repeat_accounts')::int is distinct from 1 or (p->>'anonymous_account_days')::int is distinct from 4 then
    raise exception 'FAIL 101-4b: %', p;
  end if;
end $$;
commit;

-- Account deletion keeps de-identified monthly counts (no account id).
delete from auth.users where id = '00000000-0000-0000-0000-0000000000d2';
do $$ begin
  if exists (select 1 from public.biteboss_store_detail_days_v840 where user_id = '00000000-0000-0000-0000-0000000000d2') then
    raise exception 'FAIL 101-4c: personal rows survived account deletion';
  end if;
  if not exists (select 1 from public.biteboss_store_detail_monthly_residual_v101
                  where store_id = '55555555-5555-5555-5555-555555555555' and member_unique_accounts = 1) then
    raise exception 'FAIL 101-4d: residual aggregate missing after account deletion';
  end if;
end $$;

-- Retention: rows older than 180 days go, aggregates stay, the run is logged.
select public.biteboss_store_detail_retention_v101();
do $$
declare
  old_day date := (now() at time zone 'Asia/Seoul')::date - 200;
  old_month date := date_trunc('month', ((now() at time zone 'Asia/Seoul')::date - 200)::timestamp)::date;
begin
  if exists (select 1 from public.biteboss_store_detail_days_v840 where observed_day < (now() at time zone 'Asia/Seoul')::date - 179) then
    raise exception 'FAIL 101-4e: raw rows past retention remain';
  end if;
  if (select member_account_days from public.biteboss_store_detail_daily_v101
       where store_id = '55555555-5555-5555-5555-555555555555' and observed_day = old_day) is distinct from 2 then
    raise exception 'FAIL 101-4f: daily aggregate lost';
  end if;
  if not exists (select 1 from public.biteboss_store_detail_monthly_v101
                  where store_id = '55555555-5555-5555-5555-555555555555' and month = old_month and member_unique_accounts >= 2) then
    raise exception 'FAIL 101-4g: monthly snapshot missing';
  end if;
  if (select count(*) from public.biteboss_retention_runs_v101) < 1 then raise exception 'FAIL 101-4h: run not logged'; end if;
end $$;

begin;
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000a1';
set local mock.store_id = '55555555-5555-5555-5555-555555555555';
do $$ declare r jsonb; cur jsonb; begin
  r := public.biteboss_store_month_report_v900('55555555-5555-5555-5555-555555555555',
         date_trunc('month', ((now() at time zone 'Asia/Seoul')::date - 200)::timestamp)::date);
  if r->>'ok' is distinct from 'true' or (r->>'unique_accounts')::int < 2 or (r->>'account_days')::int < 2 then
    raise exception 'FAIL 101-4i: report for a month past raw retention %', r;
  end if;
  cur := public.biteboss_store_month_report_v900('55555555-5555-5555-5555-555555555555', date_trunc('month', now() at time zone 'Asia/Seoul')::date);
  if cur->>'ok' is distinct from 'true' or cur->>'metric_scope' is distinct from 'members' or (cur->>'anonymous_account_days') is null then
    raise exception 'FAIL 101-4j: %', cur;
  end if;
end $$;
commit;

begin;
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-00000000a0a0';
do $$ declare d jsonb; begin
  d := public.biteboss_admin_business_dashboard_v890(date_trunc('month', now() at time zone 'Asia/Seoul')::date);
  if d->'retention'->>'last_run_at' is null or (d->'retention'->>'retention_days')::int is distinct from 180 then raise exception 'FAIL 101-4k: %', d->'retention'; end if;
  if (select (x->>'anonymous_account_days')::int from jsonb_array_elements(d->'activity') x where x->>'store_id' = '55555555-5555-5555-5555-555555555555') < 1 then
    raise exception 'FAIL 101-4l: dashboard must report guests separately';
  end if;
end $$;
commit;

-- ---------------------------------------------------------------------
-- 5. /discover slugs: active partnered only
-- ---------------------------------------------------------------------
set role anon;
do $$ begin
  if (select string_agg(left(id, 1), ',' order by id) from public.biteboss_store_slugs_v101(array[
        '55555555-5555-5555-5555-555555555555','66666666-6666-6666-6666-666666666666','77777777-7777-7777-7777-777777777777']::uuid[])) is distinct from '5,6' then
    raise exception 'FAIL 101-5: slug lookup scope';
  end if;
end $$;
reset role;

\echo 'ALL 1.0.1 MIGRATION CHECKS PASSED'
