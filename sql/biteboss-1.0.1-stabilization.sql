-- =====================================================================
-- BiteBoss 1.0.1 stabilization migration
-- =====================================================================
-- Apply AFTER 82.91 and 84.0 - 90.0 (already in production).
-- Additive and data-preserving: no existing row is updated or deleted
-- except (a) the one-time backfill of the new nullable column
-- biteboss_store_detail_days_v840.is_anonymous and (b) the retention job,
-- which only deletes raw store-detail rows older than the published
-- retention period after aggregating them. Re-running is safe.
--
-- Sections
--   0. Preconditions
--   A. Benefit redemption v101 (idempotent retry, attempt counting,
--      legacy RPC lockdown, v850 kept as a compatible wrapper)
--   B. Advertising guards v101 (client session-key formats, prior ad
--      contact and server-verified visit/capture for conversions)
--   C. Billing receipt void/correct ledger (originals immutable)
--   D. Store-detail retention, member/guest split, privacy-safe aggregates
--   E. Canonical slug lookup for /discover
--
-- Preflight: sql/biteboss-1.0.1-preflight.sql (read only)
-- Rollback:  sql/biteboss-1.0.1-rollback.sql
-- Verify:    sql/biteboss-1.0.1-verification.sql
-- =====================================================================

begin;

-- ---------------------------------------------------------------------
-- 0. Preconditions
-- ---------------------------------------------------------------------
do $$
declare
  v_missing text;
begin
  select string_agg(name, ', ') into v_missing
    from (values
      ('public.biteboss_store_redeem_offer_pass(uuid,text)'),
      ('public.biteboss_store_redeem_offer_pass_v850(uuid,text)'),
      ('public.biteboss_benefit_store_allowed_v850(uuid)'),
      ('public.biteboss_store_session()'),
      ('public.biteboss_admin_session()'),
      ('public.biteboss_contract_admin_v860()'),
      ('public.biteboss_track_store_detail_v840(uuid)'),
      ('public.biteboss_store_performance_v840(uuid,integer)'),
      ('public.biteboss_store_performance_v841(uuid,integer)'),
      ('public.biteboss_store_benefit_performance_v850(uuid,integer)'),
      ('public.biteboss_store_month_report_v900(uuid,date)'),
      ('public.biteboss_admin_billing_get_v880(uuid,date)'),
      ('public.biteboss_admin_business_dashboard_v890(date)'),
      ('public.biteboss_ad_events_guard_v8291()'),
      ('public.biteboss_ad_attr_guard_v8291()'),
      ('public.biteboss_ad_creative_events_guard_v8289()'),
      ('public.biteboss_player_user_id()')
    ) v(name)
   where to_regprocedure(name) is null;
  if v_missing is not null then
    raise exception 'BiteBoss 1.0.1: missing prerequisite functions: %', v_missing;
  end if;
  select string_agg(name, ', ') into v_missing
    from (values
      ('public.biteboss_benefit_token_guard_v850'),('public.biteboss_benefit_days_v850'),
      ('public.biteboss_benefit_attempts_v850'),('public.biteboss_billing_months_v880'),
      ('public.biteboss_billing_receipts_v880'),('public.biteboss_partner_contracts_v860'),
      ('public.biteboss_store_detail_days_v840'),('public.biteboss_ad_events'),
      ('public.biteboss_ad_attribution_events'),('public.biteboss_ad_creative_events')
    ) v(name)
   where to_regclass(name) is null;
  if v_missing is not null then
    raise exception 'BiteBoss 1.0.1: missing prerequisite tables: %', v_missing;
  end if;
end $$;

-- =====================================================================
-- A. Benefit redemption v101
-- =====================================================================
-- Same-request retry (same p_request_id) returns the original result and
-- time instead of ALREADY_REDEEMED. A different request for a code that
-- this store already redeemed returns ALREADY_REDEEMED with the original
-- time (redeemed_here=true, recent=true within 15 minutes), so staff can
-- tell "processed just now" from "used earlier". Neither path counts again.
alter table public.biteboss_benefit_token_guard_v850
  add column if not exists offer_title text,
  add column if not exists player_role text,
  add column if not exists request_hash bytea;

do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'biteboss_benefit_guard_v101_lengths') then
    alter table public.biteboss_benefit_token_guard_v850
      add constraint biteboss_benefit_guard_v101_lengths check (
        (offer_title is null or length(offer_title) <= 200)
        and (player_role is null or length(player_role) <= 20)
        and (request_hash is null or octet_length(request_hash) = 32)
      );
  end if;
end $$;

create or replace function public.biteboss_store_redeem_offer_pass_v101(
  p_store_id uuid,
  p_token text,
  p_request_id uuid default null
) returns jsonb
language plpgsql volatile security definer
set search_path = pg_catalog, public
as $$
declare
  v_token text;
  v_now timestamptz;
  v_bucket bigint;
  v_hash bytea;
  v_request bytea;
  v_attempts integer;
  v_result jsonb;
  v_failed boolean := false;
  v_used_at timestamptz;
  v_title text;
  v_role text;
  v_request_hash bytea;
begin
  if not public.biteboss_benefit_store_allowed_v850(p_store_id) then
    return jsonb_build_object('ok',false,'error','NOT_AUTHORIZED');
  end if;
  if p_token is null or octet_length(p_token) > 64 then
    return jsonb_build_object('ok',false,'error','INVALID_TOKEN');
  end if;
  v_token := upper(btrim(p_token));
  if v_token !~ '^[A-F0-9]{8}$' then
    return jsonb_build_object('ok',false,'error','INVALID_TOKEN');
  end if;
  if current_setting('transaction_isolation') <> 'read committed' then
    return jsonb_build_object('ok',false,'error','RETRY_REQUIRED');
  end if;

  -- One in-flight redemption per store (same key as v850).
  perform pg_advisory_xact_lock(hashtextextended('biteboss:offer-redeem-v850:' || p_store_id::text, 0));
  if not public.biteboss_benefit_store_allowed_v850(p_store_id) then
    return jsonb_build_object('ok',false,'error','NOT_AUTHORIZED');
  end if;

  v_now := clock_timestamp();
  v_bucket := floor(extract(epoch from v_now) / 600)::bigint;
  v_hash := sha256(convert_to(p_store_id::text || ':' || v_token, 'UTF8'));
  v_request := case when p_request_id is null then null
                    else sha256(convert_to(p_store_id::text || ':' || p_request_id::text, 'UTF8')) end;

  -- Every attempt is counted before anything else can fail.
  delete from public.biteboss_benefit_attempts_v850
   where store_id = p_store_id and bucket_start < v_bucket;
  insert into public.biteboss_benefit_attempts_v850 as a (store_id, bucket_start, attempts)
  values (p_store_id, v_bucket, 1)
  on conflict (store_id, bucket_start) do update set attempts = a.attempts + 1
   where a.attempts < 120
  returning attempts into v_attempts;
  if v_attempts is null then
    return jsonb_build_object('ok',false,'error','RATE_LIMITED');
  end if;

  delete from public.biteboss_benefit_token_guard_v850
   where store_id = p_store_id and used_at <= v_now - interval '7 days';

  select g.used_at, g.offer_title, g.player_role, g.request_hash
    into v_used_at, v_title, v_role, v_request_hash
    from public.biteboss_benefit_token_guard_v850 g
   where g.store_id = p_store_id and g.token_hash = v_hash;

  if found then
    if v_request is not null and v_request_hash = v_request then
      -- Same request retried after a lost response: return the original result.
      return jsonb_build_object('ok',true,'recorded',true,'replayed',true,
        'recorded_at',v_used_at,'offer_title',v_title,'player_role',v_role);
    end if;
    return jsonb_build_object('ok',false,'error','ALREADY_REDEEMED',
      'redeemed_here',true,'redeemed_at',v_used_at,
      'recent',v_used_at > v_now - interval '15 minutes');
  end if;

  -- The legacy RPC enforces eligibility, expiry and single use. Any error it
  -- raises is contained in a subtransaction: its partial writes roll back,
  -- the attempt counted above is kept.
  begin
    v_result := to_jsonb(public.biteboss_store_redeem_offer_pass(p_store_id, v_token));
    if v_result is null or jsonb_typeof(v_result) <> 'object' then
      raise exception 'UNEXPECTED_LEGACY_RESPONSE';
    end if;
  exception when others then
    v_failed := true;
  end;

  if v_failed then
    return jsonb_build_object('ok',false,'error','REDEEM_FAILED');
  end if;
  if v_result->>'ok' is distinct from 'true' then
    if v_result->>'error' = 'ALREADY_REDEEMED' then
      return jsonb_build_object('ok',false,'error','ALREADY_REDEEMED','redeemed_here',false,'redeemed_at',null,'recent',false);
    end if;
    return jsonb_build_object('ok',false,'error',case
      when v_result->>'error' in ('PASS_NOT_FOUND','PASS_EXPIRED','OFFER_NOT_ACTIVE','ROLE_CHANGED',
                                  'INVALID_TOKEN','NOT_AUTHORIZED','RATE_LIMITED')
      then v_result->>'error' else 'REDEEM_FAILED' end);
  end if;
  if coalesce(v_result->>'deduped','false') = 'true'
     or coalesce(v_result->>'already_redeemed','false') = 'true' then
    return jsonb_build_object('ok',false,'error','ALREADY_REDEEMED','redeemed_here',false,'redeemed_at',null,'recent',false);
  end if;

  v_now := clock_timestamp();
  insert into public.biteboss_benefit_token_guard_v850 (store_id, token_hash, used_at, offer_title, player_role, request_hash)
  values (p_store_id, v_hash, v_now, left(v_result->>'offer_title', 200), left(v_result->>'player_role', 20), v_request);
  insert into public.biteboss_benefit_days_v850 as d (store_id, redeemed_day, confirmed_redemptions)
  values (p_store_id, (v_now at time zone 'Asia/Seoul')::date, 1)
  on conflict (store_id, redeemed_day) do update set confirmed_redemptions = d.confirmed_redemptions + 1;

  return jsonb_build_object('ok',true,'recorded',true,'replayed',false,'recorded_at',v_now,
    'offer_title',v_result->>'offer_title','player_name',v_result->>'player_name',
    'player_role',v_result->>'player_role');
end;
$$;

revoke all on function public.biteboss_store_redeem_offer_pass_v101(uuid,text,uuid) from public, anon, authenticated;
grant execute on function public.biteboss_store_redeem_offer_pass_v101(uuid,text,uuid) to authenticated;

-- 1.0.0 store-admin clients keep calling v850: it now delegates to v101, so
-- they get the same counting, attempt and replay-safety guarantees.
create or replace function public.biteboss_store_redeem_offer_pass_v850(p_store_id uuid, p_token text)
returns jsonb
language plpgsql volatile security definer
set search_path = pg_catalog, public
as $$
begin
  return public.biteboss_store_redeem_offer_pass_v101(p_store_id, p_token, null);
end;
$$;
revoke all on function public.biteboss_store_redeem_offer_pass_v850(uuid,text) from public, anon, authenticated;
grant execute on function public.biteboss_store_redeem_offer_pass_v850(uuid,text) to authenticated;

-- Close the direct legacy path (it bypassed attempt limits and counting).
-- Revoked only when no SECURITY INVOKER function still calls it, because
-- such a function would break for app users.
do $$
declare
  v_dependents text;
begin
  select string_agg(p.oid::regprocedure::text, ', ')
    into v_dependents
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public'
     and not p.prosecdef
     and p.prosrc ilike '%biteboss_store_redeem_offer_pass(%'
     and p.proname <> 'biteboss_store_redeem_offer_pass';
  if v_dependents is not null then
    raise warning 'BiteBoss 1.0.1: legacy redeem RPC NOT revoked; invoker functions depend on it: %', v_dependents;
  else
    revoke execute on function public.biteboss_store_redeem_offer_pass(uuid,text) from public, anon, authenticated;
  end if;
end $$;

-- =====================================================================
-- B. Advertising guards v101
-- =====================================================================
-- Session keys produced by ads.js (getAdSessionKey + call sites):
--   impression/click : <base>  |  <base>:store-list:<page>  |  <base>:takeover:<store uuid>
--   visit/capture    : <base>:conversion:<store uuid>
-- <base> = crypto.randomUUID() or `${Date.now()}-${random base36}`.
create or replace function public.biteboss_ad_session_key_valid_v101(p_key text, p_event text)
returns boolean
language sql immutable
as $$
  select p_key is not null and length(p_key) <= 200 and case
    when p_event in ('impression','click') then
      p_key ~ '^[A-Za-z0-9-]{8,64}(:store-list:[0-9]{1,6}|:takeover:[0-9A-Fa-f]{8}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{12})?$'
    when p_event in ('visit','capture') then
      p_key ~ '^[A-Za-z0-9-]{8,64}:conversion:[0-9A-Fa-f]{8}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{12}$'
    else false
  end
$$;

revoke all on function public.biteboss_ad_session_key_valid_v101(text,text) from public, anon, authenticated;

-- Prior ad contact: impression/click of the same campaign for the same
-- target store by the same user within 7 days.
create or replace function public.biteboss_ad_prior_contact_v101(p_uid uuid, p_actor uuid, p_campaign text, p_store text)
returns boolean
language sql stable security definer
set search_path = public
as $$
  select coalesce(p_store, '') <> '' and (
    exists (
      select 1 from public.biteboss_ad_creative_events e
       where p_uid is not null and e.user_id = p_uid
         and e.campaign_id::text = p_campaign
         and e.event_type in ('impression','click')
         and e.store_id::text = p_store
         and e.created_at > clock_timestamp() - interval '7 days')
    or exists (
      select 1 from public.biteboss_ad_attribution_events a
       where p_actor is not null and a.actor_user_id = p_actor
         and a.campaign_id::text = p_campaign
         and a.event_type in ('impression','click')
         and a.store_id::text = p_store
         and a.created_at > clock_timestamp() - interval '7 days')
  )
$$;
revoke all on function public.biteboss_ad_prior_contact_v101(uuid,uuid,text,text) from public, anon, authenticated;

-- Which game events prove a visit / capture. Editable without code changes.
create table if not exists public.biteboss_ad_conversion_rules_v101 (
  conversion_type text not null check (conversion_type in ('visit','capture')),
  source_event_type text not null check (length(source_event_type) between 1 and 60),
  enabled boolean not null default true,
  primary key (conversion_type, source_event_type)
);
alter table public.biteboss_ad_conversion_rules_v101 enable row level security;
revoke all on table public.biteboss_ad_conversion_rules_v101 from anon, authenticated;
insert into public.biteboss_ad_conversion_rules_v101 (conversion_type, source_event_type)
-- Event types written to biteboss_event_logs by the game (see admin.js logLabel).
values ('capture','boss_claimed'), ('capture','boss_reclaim'), ('capture','crew_claimed'), ('capture','capture_completed'),
       ('visit','store_visit'), ('visit','boss_claimed'), ('visit','boss_reclaim'), ('visit','crew_claimed'), ('visit','capture_completed')
on conflict do nothing;

create table if not exists public.biteboss_ad_conversion_source_v101 (
  id boolean primary key default true check (id),
  source_table text,
  user_column text,
  detected_at timestamptz not null default now()
);
alter table public.biteboss_ad_conversion_source_v101 enable row level security;
revoke all on table public.biteboss_ad_conversion_source_v101 from anon, authenticated;

-- A conversion counts only if the game itself logged a matching event for
-- this user and store within 30 minutes. The source is detected from the
-- production schema; without a usable source every conversion is rejected
-- (fail closed) and the verification SQL reports it.
do $$
declare
  v_user_col text;
begin
  select c.column_name into v_user_col
    from information_schema.columns c
   where c.table_schema = 'public' and c.table_name = 'biteboss_event_logs'
     and c.column_name in ('user_id','player_user_id','actor_user_id')
     and c.data_type = 'uuid'
     and exists (select 1 from information_schema.columns s where s.table_schema='public' and s.table_name='biteboss_event_logs' and s.column_name='store_id')
     and exists (select 1 from information_schema.columns s where s.table_schema='public' and s.table_name='biteboss_event_logs' and s.column_name='event_type')
     and exists (select 1 from information_schema.columns s where s.table_schema='public' and s.table_name='biteboss_event_logs' and s.column_name='created_at')
   order by array_position(array['user_id','player_user_id','actor_user_id'], c.column_name::text)
   limit 1;

  if v_user_col is null then
    execute $f$
      create or replace function public.biteboss_ad_conversion_verified_v101(p_uid uuid, p_store text, p_event text)
      returns boolean language sql stable security definer set search_path = public
      as $body$ select false $body$
    $f$;
    insert into public.biteboss_ad_conversion_source_v101 (id, source_table, user_column, detected_at)
    values (true, null, null, now())
    on conflict (id) do update set source_table = null, user_column = null, detected_at = now();
    raise warning 'BiteBoss 1.0.1: no conversion verification source found; visit/capture ad conversions are rejected until biteboss_ad_conversion_verified_v101 is configured.';
  else
    execute format($f$
      create or replace function public.biteboss_ad_conversion_verified_v101(p_uid uuid, p_store text, p_event text)
      returns boolean language sql stable security definer set search_path = public
      as $body$
        select p_uid is not null and coalesce(p_store,'') <> '' and exists (
          select 1
            from public.biteboss_event_logs l
            join public.biteboss_ad_conversion_rules_v101 r
              on r.conversion_type = p_event and r.enabled and r.source_event_type = l.event_type
           where l.%1$I = p_uid
             and l.store_id::text = p_store
             and l.created_at > clock_timestamp() - interval '30 minutes')
      $body$
    $f$, v_user_col);
    insert into public.biteboss_ad_conversion_source_v101 (id, source_table, user_column, detected_at)
    values (true, 'biteboss_event_logs', v_user_col, now())
    on conflict (id) do update set source_table = excluded.source_table, user_column = excluded.user_column, detected_at = now();
  end if;
end $$;
revoke all on function public.biteboss_ad_conversion_verified_v101(uuid,text,text) from public, anon, authenticated;

-- Legacy ad events (biteboss_ad_events): 82.91 rules + exact key formats.
create or replace function public.biteboss_ad_events_guard_v101()
returns trigger language plpgsql security definer set search_path to 'public'
as $function$
declare
  v_uid uuid := auth.uid();
  v_cap integer;
begin
  if v_uid is null then
    if coalesce(auth.role(), '') = 'service_role' then return new; end if;
    return null;
  end if;
  if new.campaign_id is null
     or new.event_type is null
     or new.event_type not in ('impression', 'click')
     or not public.biteboss_ad_session_key_valid_v101(new.session_key, new.event_type)
  then return null; end if;
  if current_setting('transaction_isolation') <> 'read committed' then
    raise exception 'AD_EVENT_REQUIRES_READ_COMMITTED' using errcode = '40001';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('biteboss:ad-legacy-user:' || v_uid::text, 0));
  new.user_id := v_uid;
  new.created_at := clock_timestamp();
  if (select count(*) from public.biteboss_ad_events e
       where e.user_id = v_uid and e.created_at > clock_timestamp() - interval '10 minutes') >= 120
  then return null; end if;
  v_cap := case new.event_type when 'impression' then 30 when 'click' then 10 end;
  if (select count(*) from public.biteboss_ad_events e
       where e.user_id = v_uid and e.campaign_id = new.campaign_id
         and e.event_type = new.event_type
         and e.created_at > clock_timestamp() - interval '1 day') >= v_cap
  then return null; end if;
  return new;
end;
$function$;

-- Attribution events: 82.91 rules + key formats + verified conversions.
create or replace function public.biteboss_ad_attr_guard_v101()
returns trigger language plpgsql security definer set search_path to 'public'
as $function$
declare
  v_uid uuid := auth.uid();
  v_actor uuid;
  v_cap integer;
begin
  if v_uid is null then
    if coalesce(auth.role(), '') = 'service_role' then return new; end if;
    return null;
  end if;
  v_actor := public.biteboss_player_user_id();
  if v_actor is null then return null; end if;
  if new.campaign_id is null or new.event_type is null
     or new.event_type not in ('impression', 'click', 'visit', 'capture')
     or not public.biteboss_ad_session_key_valid_v101(new.session_key, new.event_type)
     or length(coalesce(new.placement, '')) > 40
  then return null; end if;
  if current_setting('transaction_isolation') <> 'read committed' then
    raise exception 'AD_EVENT_REQUIRES_READ_COMMITTED' using errcode = '40001';
  end if;
  if new.event_type in ('impression', 'click') then
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
      'biteboss:ad-attr-session:' || new.campaign_id::text || ':' || new.event_type || ':' ||
      new.session_key || ':' || coalesce(new.store_id::text, ''), 0));
    if exists (select 1 from public.biteboss_ad_attribution_events e
                where e.campaign_id = new.campaign_id and e.event_type = new.event_type
                  and e.session_key = new.session_key and e.store_id is not distinct from new.store_id)
    then return null; end if;
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('biteboss:ad-attr-actor:' || v_actor::text, 0));
  new.actor_user_id := v_actor;
  new.created_at := clock_timestamp();
  if (select count(*) from public.biteboss_ad_attribution_events e
       where e.actor_user_id = v_actor and e.created_at > clock_timestamp() - interval '10 minutes') >= 120
  then return null; end if;
  v_cap := case new.event_type when 'impression' then 30 when 'click' then 10 else 5 end;
  if (select count(*) from public.biteboss_ad_attribution_events e
       where e.actor_user_id = v_actor and e.campaign_id = new.campaign_id
         and e.event_type = new.event_type
         and e.created_at > clock_timestamp() - interval '1 day') >= v_cap
  then return null; end if;
  if new.event_type in ('visit','capture') then
    if not public.biteboss_ad_prior_contact_v101(v_uid, v_actor, new.campaign_id::text, new.store_id::text) then
      return null;
    end if;
    if not (public.biteboss_ad_conversion_verified_v101(v_uid, new.store_id::text, new.event_type)
            or (v_actor <> v_uid and public.biteboss_ad_conversion_verified_v101(v_actor, new.store_id::text, new.event_type))) then
      return null;
    end if;
  end if;
  return new;
end;
$function$;

-- Creative events: 82.90 rules + key formats + store-matched prior contact
-- + verified conversions.
create or replace function public.biteboss_ad_creative_events_guard_v101()
returns trigger language plpgsql security definer set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_cap integer;
begin
  if v_uid is null then
    if coalesce(auth.role(),'') = 'service_role' then return new; end if;
    return null;
  end if;
  if length(coalesce(new.campaign_id,'')) > 80
     or length(coalesce(new.creative_id,'')) > 120
     or length(coalesce(new.store_id,'')) > 64
     or length(coalesce(new.placement,'')) > 40
     or not public.biteboss_ad_session_key_valid_v101(new.session_key, new.event_type) then
    return null;
  end if;
  if current_setting('transaction_isolation') <> 'read committed' then
    raise exception 'AD_EVENT_REQUIRES_READ_COMMITTED' using errcode = '40001';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('biteboss:ad-user:' || v_uid::text, 0));
  new.user_id := v_uid;
  new.created_at := clock_timestamp();
  if (select count(*) from public.biteboss_ad_creative_events e
       where e.user_id = v_uid and e.created_at > clock_timestamp() - interval '10 minutes') >= 120 then
    return null;
  end if;
  v_cap := case new.event_type when 'impression' then 30 when 'click' then 10 else 5 end;
  if (select count(*) from public.biteboss_ad_creative_events e
       where e.user_id = v_uid and e.campaign_id = new.campaign_id and e.creative_id = new.creative_id
         and e.event_type = new.event_type and e.created_at > clock_timestamp() - interval '1 day') >= v_cap then
    return null;
  end if;
  if new.event_type = 'click' and not exists (
    select 1 from public.biteboss_ad_creative_events e
     where e.user_id = v_uid and e.campaign_id = new.campaign_id and e.creative_id = new.creative_id
       and e.event_type = 'impression' and e.created_at > clock_timestamp() - interval '1 day') then
    return null;
  end if;
  if new.event_type in ('visit','capture') then
    if not public.biteboss_ad_prior_contact_v101(v_uid, null, new.campaign_id, new.store_id) then
      return null;
    end if;
    if not public.biteboss_ad_conversion_verified_v101(v_uid, new.store_id, new.event_type) then
      return null;
    end if;
  end if;
  return new;
end;
$$;

revoke all on function public.biteboss_ad_events_guard_v101() from public, anon, authenticated;
revoke all on function public.biteboss_ad_attr_guard_v101() from public, anon, authenticated;
revoke all on function public.biteboss_ad_creative_events_guard_v101() from public, anon, authenticated;

-- Swap triggers (old functions stay for rollback; existing rows untouched).
drop trigger if exists biteboss_ad_events_guard_v8291 on public.biteboss_ad_events;
drop trigger if exists biteboss_ad_events_guard_v101 on public.biteboss_ad_events;
create trigger biteboss_ad_events_guard_v101 before insert on public.biteboss_ad_events
  for each row execute function public.biteboss_ad_events_guard_v101();

drop trigger if exists biteboss_ad_attr_guard_v8291 on public.biteboss_ad_attribution_events;
drop trigger if exists biteboss_ad_creative_events_guard_v8289 on public.biteboss_ad_creative_events;
-- A later release (1.0.2) replaces these guards; a re-run of this file keeps it.
do $$ begin
  if not exists (select 1 from pg_trigger where tgname = 'biteboss_ad_attr_guard_v102') then
    drop trigger if exists biteboss_ad_attr_guard_v101 on public.biteboss_ad_attribution_events;
    create trigger biteboss_ad_attr_guard_v101 before insert on public.biteboss_ad_attribution_events
      for each row execute function public.biteboss_ad_attr_guard_v101();
  end if;
  if not exists (select 1 from pg_trigger where tgname = 'biteboss_ad_creative_events_guard_v102') then
    drop trigger if exists biteboss_ad_creative_events_guard_v101 on public.biteboss_ad_creative_events;
    create trigger biteboss_ad_creative_events_guard_v101 before insert on public.biteboss_ad_creative_events
      for each row execute function public.biteboss_ad_creative_events_guard_v101();
  end if;
end $$;

-- =====================================================================
-- C. Billing receipt void / correct ledger
-- =====================================================================
create table if not exists public.biteboss_billing_receipt_adjustments_v101 (
  store_id uuid not null,
  billing_month date not null,
  reference text not null,
  sequence integer not null check (sequence >= 1),
  action text not null check (action in ('void','correct')),
  corrected_amount_krw bigint check (corrected_amount_krw between 1 and 1000000000),
  reason text not null check (length(btrim(reason)) between 2 and 200),
  processed_by uuid not null,
  processed_at timestamptz not null default clock_timestamp(),
  primary key (store_id, billing_month, reference, sequence),
  foreign key (store_id, billing_month, reference)
    references public.biteboss_billing_receipts_v880 (store_id, billing_month, reference) on delete restrict,
  check ((action = 'void' and corrected_amount_krw is null) or (action = 'correct' and corrected_amount_krw is not null))
);
create unique index if not exists biteboss_billing_receipt_one_void_v101
  on public.biteboss_billing_receipt_adjustments_v101 (store_id, billing_month, reference)
  where action = 'void';
alter table public.biteboss_billing_receipt_adjustments_v101 enable row level security;
revoke all on table public.biteboss_billing_receipt_adjustments_v101 from public, anon, authenticated;

-- Original receipts and adjustments are append-only.
create or replace function public.biteboss_billing_append_only_v101()
returns trigger language plpgsql
as $$
begin
  raise exception 'BILLING_LEDGER_APPEND_ONLY: % on % is not allowed', tg_op, tg_table_name
    using errcode = '42501';
end;
$$;
revoke all on function public.biteboss_billing_append_only_v101() from public, anon, authenticated;
drop trigger if exists biteboss_billing_receipts_append_only_v101 on public.biteboss_billing_receipts_v880;
create trigger biteboss_billing_receipts_append_only_v101
  before update or delete on public.biteboss_billing_receipts_v880
  for each row execute function public.biteboss_billing_append_only_v101();
drop trigger if exists biteboss_billing_receipts_no_truncate_v101 on public.biteboss_billing_receipts_v880;
create trigger biteboss_billing_receipts_no_truncate_v101
  before truncate on public.biteboss_billing_receipts_v880
  for each statement execute function public.biteboss_billing_append_only_v101();
drop trigger if exists biteboss_billing_adjustments_append_only_v101 on public.biteboss_billing_receipt_adjustments_v101;
create trigger biteboss_billing_adjustments_append_only_v101
  before update or delete on public.biteboss_billing_receipt_adjustments_v101
  for each row execute function public.biteboss_billing_append_only_v101();
drop trigger if exists biteboss_billing_adjustments_no_truncate_v101 on public.biteboss_billing_receipt_adjustments_v101;
create trigger biteboss_billing_adjustments_no_truncate_v101
  before truncate on public.biteboss_billing_receipt_adjustments_v101
  for each statement execute function public.biteboss_billing_append_only_v101();

create or replace view public.biteboss_billing_receipts_effective_v101
with (security_invoker = true) as
select r.store_id, r.billing_month, r.reference, r.amount_krw, r.received_on, r.recorded_at,
       coalesce(c.adjustment_count, 0)::integer as adjustment_count,
       case when l.action = 'void' then 0
            when l.action = 'correct' then l.corrected_amount_krw
            else r.amount_krw end as effective_amount_krw,
       case when l.action = 'void' then 'voided'
            when l.action = 'correct' then 'corrected'
            else 'active' end as status,
       l.action as last_action, l.reason as last_reason,
       l.processed_at as last_processed_at, l.processed_by as last_processed_by
  from public.biteboss_billing_receipts_v880 r
  left join lateral (
    select count(*) as adjustment_count from public.biteboss_billing_receipt_adjustments_v101 a
     where a.store_id = r.store_id and a.billing_month = r.billing_month and a.reference = r.reference
  ) c on true
  left join lateral (
    select a.* from public.biteboss_billing_receipt_adjustments_v101 a
     where a.store_id = r.store_id and a.billing_month = r.billing_month and a.reference = r.reference
     order by a.sequence desc limit 1
  ) l on true;
revoke all on table public.biteboss_billing_receipts_effective_v101 from public, anon, authenticated;

create or replace function public.biteboss_admin_billing_receipt_adjust_v101(
  p_store_id uuid,
  p_month date,
  p_reference text,
  p_action text,
  p_amount bigint,
  p_reason text,
  p_expected_count integer
) returns jsonb
language plpgsql security definer set search_path = pg_catalog, public
as $$
declare
  v_ref text := btrim(coalesce(p_reference, ''));
  v_reason text := btrim(coalesce(p_reason, ''));
  v_original bigint;
  v_count integer;
  v_last public.biteboss_billing_receipt_adjustments_v101%rowtype;
  v_effective bigint;
begin
  if not public.biteboss_contract_admin_v860() then
    return jsonb_build_object('ok',false,'error','NOT_AUTHORIZED');
  end if;
  if p_store_id is null or p_month is null or extract(day from p_month) <> 1
     or length(v_ref) not between 1 and 80
     or p_action is null or p_action not in ('void','correct')
     or length(v_reason) not between 2 and 200
     or p_expected_count is null or p_expected_count < 0
     or (p_action = 'correct' and (p_amount is null or p_amount not between 1 and 1000000000)) then
    return jsonb_build_object('ok',false,'error','INVALID_INPUT');
  end if;
  if current_setting('transaction_isolation') <> 'read committed' then
    return jsonb_build_object('ok',false,'error','RETRY_REQUIRED');
  end if;

  -- Serializes all adjustments of one receipt.
  select r.amount_krw into v_original
    from public.biteboss_billing_receipts_v880 r
   where r.store_id = p_store_id and r.billing_month = p_month and r.reference = v_ref
   for update;
  if not found then
    return jsonb_build_object('ok',false,'error','RECEIPT_NOT_FOUND');
  end if;

  select count(*) into v_count
    from public.biteboss_billing_receipt_adjustments_v101 a
   where a.store_id = p_store_id and a.billing_month = p_month and a.reference = v_ref;
  select * into v_last
    from public.biteboss_billing_receipt_adjustments_v101 a
   where a.store_id = p_store_id and a.billing_month = p_month and a.reference = v_ref
   order by a.sequence desc limit 1;
  v_effective := case when v_last.action = 'void' then 0
                      when v_last.action = 'correct' then v_last.corrected_amount_krw
                      else v_original end;

  -- Same request retried after a lost response: report the stored result.
  if v_count = p_expected_count + 1
     and v_last.processed_by = auth.uid()
     and v_last.action = p_action
     and v_last.reason = v_reason
     and (p_action = 'void' or v_last.corrected_amount_krw = p_amount)
     and v_last.processed_at > clock_timestamp() - interval '10 minutes' then
    return jsonb_build_object('ok',true,'duplicate',true,'effective_amount_krw',v_effective,
      'status',case when v_last.action = 'void' then 'voided' else 'corrected' end,
      'adjustment_count',v_count);
  end if;
  if v_count <> p_expected_count then
    return jsonb_build_object('ok',false,'error','ADJUSTMENT_CONFLICT','adjustment_count',v_count);
  end if;
  if v_last.action = 'void' then
    return jsonb_build_object('ok',false,'error','ALREADY_VOIDED');
  end if;
  if p_action = 'correct' and p_amount = v_effective then
    return jsonb_build_object('ok',false,'error','NO_CHANGE');
  end if;

  insert into public.biteboss_billing_receipt_adjustments_v101
    (store_id, billing_month, reference, sequence, action, corrected_amount_krw, reason, processed_by, processed_at)
  values
    (p_store_id, p_month, v_ref, v_count + 1, p_action,
     case when p_action = 'correct' then p_amount end, v_reason, auth.uid(), clock_timestamp());

  return jsonb_build_object('ok',true,'duplicate',false,
    'effective_amount_krw',case when p_action = 'void' then 0 else p_amount end,
    'status',case when p_action = 'void' then 'voided' else 'corrected' end,
    'adjustment_count',v_count + 1);
end;
$$;
revoke all on function public.biteboss_admin_billing_receipt_adjust_v101(uuid,date,text,text,bigint,text,integer) from public, anon, authenticated;
grant execute on function public.biteboss_admin_billing_receipt_adjust_v101(uuid,date,text,text,bigint,text,integer) to authenticated;

-- Billing view for one store/month (same signature as 88.0): received and
-- totals now use effective amounts; receipts carry their status history.
create or replace function public.biteboss_admin_billing_get_v880(p_store_id uuid, p_month date)
returns jsonb
language plpgsql security definer set search_path = pg_catalog, public
as $$
declare
  b jsonb; r jsonb; total bigint; overall jsonb;
begin
  if not public.biteboss_contract_admin_v860() then
    return jsonb_build_object('ok',false,'error','NOT_AUTHORIZED');
  end if;
  if p_store_id is null or p_month is null or extract(day from p_month) <> 1
     or p_month not between date '2000-01-01' and date '2100-12-01' then
    return jsonb_build_object('ok',false,'error','INVALID_MONTH');
  end if;
  with monthly as (
    select m.store_id, m.billed_krw, coalesce(sum(e.effective_amount_krw), 0) as received
      from public.biteboss_billing_months_v880 m
      left join public.biteboss_billing_receipts_effective_v101 e using (store_id, billing_month)
     where m.billing_month = p_month
     group by m.store_id, m.billed_krw
  ), recent as (
    select reference, amount_krw, effective_amount_krw, status, adjustment_count,
           last_action, last_reason, last_processed_at, received_on, recorded_at
      from public.biteboss_billing_receipts_effective_v101
     where store_id = p_store_id and billing_month = p_month
     order by received_on desc, recorded_at desc, reference
     limit 50
  )
  select (select to_jsonb(m) - 'updated_by' from public.biteboss_billing_months_v880 m
           where store_id = p_store_id and billing_month = p_month),
         coalesce((select received from monthly where store_id = p_store_id), 0),
         (select coalesce(jsonb_agg(to_jsonb(x) order by x.received_on desc, x.recorded_at desc, x.reference), '[]'::jsonb) from recent x),
         (select jsonb_build_object('billed',coalesce(sum(billed_krw),0),'received',coalesce(sum(received),0),
                 'outstanding',coalesce(sum(greatest(billed_krw-received,0)),0),
                 'overpaid',coalesce(sum(greatest(received-billed_krw,0)),0),'stores',count(*)) from monthly)
    into b, total, r, overall;
  return jsonb_build_object('ok',true,'bill',b,'received',total,'receipts',r,'overall',overall);
end;
$$;

-- =====================================================================
-- D. Store-detail retention, member/guest split, privacy-safe aggregates
-- =====================================================================
-- Raw rows (account id + store + day) are kept for 180 days, then deleted
-- by biteboss_store_detail_retention_v101() after aggregation. Only
-- per-store daily counts and per-store monthly member counts remain.
-- Guest (anonymous) accounts are counted separately and never as people.
create or replace function public.biteboss_store_detail_retention_days_v101()
returns integer language sql immutable as $$ select 180 $$;
revoke all on function public.biteboss_store_detail_retention_days_v101() from public, anon, authenticated;

alter table public.biteboss_store_detail_days_v840 add column if not exists is_anonymous boolean;

-- One-time backfill of guest/member for existing rows (NULL = unknown,
-- treated as guest so it is never reported as a person).
do $$
begin
  if exists (select 1 from information_schema.columns
              where table_schema = 'auth' and table_name = 'users' and column_name = 'is_anonymous') then
    execute $q$
      update public.biteboss_store_detail_days_v840 d
         set is_anonymous = coalesce(u.is_anonymous, true)
        from auth.users u
       where u.id = d.user_id and d.is_anonymous is null
    $q$;
  else
    raise warning 'BiteBoss 1.0.1: auth.users.is_anonymous not found; existing detail rows stay unknown (counted as guests).';
  end if;
end $$;

create table if not exists public.biteboss_store_detail_daily_v101 (
  store_id uuid not null references public.biteboss_stores(id) on delete cascade,
  observed_day date not null,
  member_account_days integer not null default 0 check (member_account_days >= 0),
  anonymous_account_days integer not null default 0 check (anonymous_account_days >= 0),
  primary key (store_id, observed_day)
);
create table if not exists public.biteboss_store_detail_monthly_v101 (
  store_id uuid not null references public.biteboss_stores(id) on delete cascade,
  month date not null check (extract(day from month) = 1),
  member_unique_accounts integer not null check (member_unique_accounts >= 0),
  member_repeat_accounts integer not null check (member_repeat_accounts >= 0),
  snapshotted_at timestamptz not null default clock_timestamp(),
  primary key (store_id, month)
);
-- Accounts deleted before their month was snapshotted (no account ids).
create table if not exists public.biteboss_store_detail_monthly_residual_v101 (
  store_id uuid not null,
  month date not null check (extract(day from month) = 1),
  member_unique_accounts integer not null default 0 check (member_unique_accounts >= 0),
  member_repeat_accounts integer not null default 0 check (member_repeat_accounts >= 0),
  primary key (store_id, month)
);
create table if not exists public.biteboss_retention_runs_v101 (
  id bigint generated always as identity primary key,
  job text not null,
  ran_at timestamptz not null default clock_timestamp(),
  cutoff_day date not null,
  deleted_detail_rows bigint not null,
  snapshotted_months integer not null,
  pruned_benefit_guards bigint not null,
  pruned_benefit_attempts bigint not null
);
alter table public.biteboss_store_detail_daily_v101 enable row level security;
alter table public.biteboss_store_detail_monthly_v101 enable row level security;
alter table public.biteboss_store_detail_monthly_residual_v101 enable row level security;
alter table public.biteboss_retention_runs_v101 enable row level security;
revoke all on table public.biteboss_store_detail_daily_v101, public.biteboss_store_detail_monthly_v101,
  public.biteboss_store_detail_monthly_residual_v101, public.biteboss_retention_runs_v101
  from public, anon, authenticated;

-- Backfill daily counts from existing raw rows (existing days only once).
insert into public.biteboss_store_detail_daily_v101 (store_id, observed_day, member_account_days, anonymous_account_days)
select d.store_id, d.observed_day,
       count(*) filter (where d.is_anonymous is false),
       count(*) filter (where d.is_anonymous is not false)
  from public.biteboss_store_detail_days_v840 d
 group by d.store_id, d.observed_day
on conflict (store_id, observed_day) do nothing;

-- Tracking (same signature as 84.0): records guest/member and keeps the
-- daily aggregate in the same transaction.
do $$
declare
  v_lookup text;
begin
  if exists (select 1 from information_schema.columns
              where table_schema = 'auth' and table_name = 'users' and column_name = 'is_anonymous') then
    v_lookup := '(select u.is_anonymous from auth.users u where u.id = v_uid)';
  else
    v_lookup := 'null::boolean';
  end if;
  execute format($f$
    create or replace function public.biteboss_track_store_detail_v840(p_store_id uuid)
    returns jsonb language plpgsql volatile security definer set search_path = pg_catalog, public
    as $body$
    declare
      v_uid uuid := auth.uid();
      v_day date := (clock_timestamp() at time zone 'Asia/Seoul')::date;
      v_claim text;
      v_anon boolean;
      v_inserted integer;
    begin
      if v_uid is null or p_store_id is null then
        return jsonb_build_object('ok',false,'error','AUTH_REQUIRED');
      end if;
      if current_setting('transaction_isolation') <> 'read committed' then
        return jsonb_build_object('ok',false,'error','RETRY_REQUIRED');
      end if;
      perform pg_advisory_xact_lock(hashtextextended('biteboss:store-detail:' || v_uid::text, 0));
      if not exists (select 1 from public.biteboss_stores s where s.id = p_store_id and s.status = 'active' and s.partnership_status = 'partnered') then
        return jsonb_build_object('ok',false,'error','STORE_UNAVAILABLE');
      end if;
      if exists (select 1 from public.biteboss_store_detail_days_v840 where store_id = p_store_id and user_id = v_uid and observed_day = v_day) then
        return jsonb_build_object('ok',true,'deduped',true);
      end if;
      if (select count(*) from public.biteboss_store_detail_days_v840 where user_id = v_uid and observed_day = v_day) >= 300 then
        return jsonb_build_object('ok',false,'error','RATE_LIMITED');
      end if;
      begin
        v_claim := auth.jwt() ->> 'is_anonymous';
      exception when others then
        v_claim := null;
      end;
      v_anon := coalesce(case when v_claim in ('true','false') then v_claim::boolean end, %s, true);
      insert into public.biteboss_store_detail_days_v840 (store_id, user_id, observed_day, is_anonymous)
      values (p_store_id, v_uid, v_day, v_anon)
      on conflict do nothing;
      get diagnostics v_inserted = row_count;
      if v_inserted > 0 then
        insert into public.biteboss_store_detail_daily_v101 as a (store_id, observed_day, member_account_days, anonymous_account_days)
        values (p_store_id, v_day, case when v_anon then 0 else 1 end, case when v_anon then 1 else 0 end)
        on conflict (store_id, observed_day) do update
          set member_account_days = a.member_account_days + excluded.member_account_days,
              anonymous_account_days = a.anonymous_account_days + excluded.anonymous_account_days;
      end if;
      return jsonb_build_object('ok',true);
    end;
    $body$
  $f$, v_lookup);
end $$;
revoke all on function public.biteboss_track_store_detail_v840(uuid) from public, anon, authenticated;
grant execute on function public.biteboss_track_store_detail_v840(uuid) to authenticated;

-- Account deletion (auth.users cascade) keeps de-identified monthly member
-- counts for months that are not snapshotted yet. Retention deletes skip it.
create or replace function public.biteboss_store_detail_removed_v101()
returns trigger language plpgsql security definer set search_path = pg_catalog, public
as $$
begin
  if coalesce(current_setting('biteboss.retention_job', true), '') = 'on' then
    return null;
  end if;
  insert into public.biteboss_store_detail_monthly_residual_v101 as r (store_id, month, member_unique_accounts, member_repeat_accounts)
  select x.store_id, x.month, count(*), count(*) filter (where x.days >= 2)
    from (
      select o.store_id, date_trunc('month', o.observed_day)::date as month, o.user_id, count(*) as days
        from removed_rows o
       where o.is_anonymous is false
       group by 1, 2, 3
    ) x
   where exists (select 1 from public.biteboss_stores s where s.id = x.store_id)
     and not exists (select 1 from public.biteboss_store_detail_monthly_v101 m
                      where m.store_id = x.store_id and m.month = x.month)
   group by x.store_id, x.month
  on conflict (store_id, month) do update
    set member_unique_accounts = r.member_unique_accounts + excluded.member_unique_accounts,
        member_repeat_accounts = r.member_repeat_accounts + excluded.member_repeat_accounts;
  return null;
end;
$$;
revoke all on function public.biteboss_store_detail_removed_v101() from public, anon, authenticated;
drop trigger if exists biteboss_store_detail_removed_v101 on public.biteboss_store_detail_days_v840;
create trigger biteboss_store_detail_removed_v101
  after delete on public.biteboss_store_detail_days_v840
  referencing old table as removed_rows
  for each statement execute function public.biteboss_store_detail_removed_v101();

-- Monthly member uniques: snapshot when present, otherwise raw + residual.
create or replace function public.biteboss_store_detail_month_members_v101(p_store_id uuid, p_month date)
returns table(unique_accounts bigint, repeat_accounts bigint)
language sql stable security definer set search_path = pg_catalog, public
as $$
  select m.member_unique_accounts::bigint, m.member_repeat_accounts::bigint
    from public.biteboss_store_detail_monthly_v101 m
   where m.store_id = p_store_id and m.month = p_month
  union all
  select coalesce(sum(case when x.days >= 1 then 1 else 0 end), 0) + coalesce(max(r.member_unique_accounts), 0),
         coalesce(sum(case when x.days >= 2 then 1 else 0 end), 0) + coalesce(max(r.member_repeat_accounts), 0)
    from (select 1) one
    left join (
      select d.user_id, count(*) as days
        from public.biteboss_store_detail_days_v840 d
       where d.store_id = p_store_id and d.is_anonymous is false
         and d.observed_day >= p_month and d.observed_day < (p_month + interval '1 month')::date
       group by d.user_id
    ) x on true
    left join public.biteboss_store_detail_monthly_residual_v101 r
      on r.store_id = p_store_id and r.month = p_month
   where not exists (select 1 from public.biteboss_store_detail_monthly_v101 m
                      where m.store_id = p_store_id and m.month = p_month)
$$;
revoke all on function public.biteboss_store_detail_month_members_v101(uuid,date) from public, anon, authenticated;

create or replace function public.biteboss_store_detail_retention_v101()
returns jsonb
language plpgsql volatile security definer set search_path = pg_catalog, public
as $$
declare
  v_today date := (clock_timestamp() at time zone 'Asia/Seoul')::date;
  v_cutoff date := v_today - (public.biteboss_store_detail_retention_days_v101() - 1);
  v_current_month date := date_trunc('month', v_today::timestamp)::date;
  v_snapshots integer := 0;
  v_deleted bigint := 0;
  v_guards bigint := 0;
  v_attempts bigint := 0;
begin
  perform pg_advisory_xact_lock(hashtextextended('biteboss:retention-v101', 0));
  perform set_config('biteboss.retention_job', 'on', true);

  -- 1. Snapshot every complete month that is not snapshotted yet (from the
  --    still complete raw rows plus residual counts of deleted accounts).
  with raw as (
    select d.store_id, date_trunc('month', d.observed_day)::date as month, d.user_id, count(*) as days
      from public.biteboss_store_detail_days_v840 d
     where d.is_anonymous is false and d.observed_day < v_current_month
     group by 1, 2, 3
  ), raw_month as (
    select store_id, month, count(*)::integer as u, count(*) filter (where days >= 2)::integer as r
      from raw group by 1, 2
  ), merged as (
    select store_id, month, sum(u)::integer as u, sum(r)::integer as r
      from (
        select store_id, month, u, r from raw_month
        union all
        select store_id, month, member_unique_accounts, member_repeat_accounts
          from public.biteboss_store_detail_monthly_residual_v101 where month < v_current_month
      ) z group by 1, 2
  ), ins as (
    insert into public.biteboss_store_detail_monthly_v101 (store_id, month, member_unique_accounts, member_repeat_accounts)
    select m.store_id, m.month, m.u, m.r from merged m
     where exists (select 1 from public.biteboss_stores s where s.id = m.store_id)
    on conflict (store_id, month) do nothing
    returning 1
  )
  select count(*) into v_snapshots from ins;

  delete from public.biteboss_store_detail_monthly_residual_v101 r
   where exists (select 1 from public.biteboss_store_detail_monthly_v101 m
                  where m.store_id = r.store_id and m.month = r.month);

  -- 2. Delete raw rows past the retention period (daily counts already kept).
  delete from public.biteboss_store_detail_days_v840 where observed_day < v_cutoff;
  get diagnostics v_deleted = row_count;

  -- 3. Short-lived benefit verification data.
  delete from public.biteboss_benefit_token_guard_v850 where used_at <= clock_timestamp() - interval '7 days';
  get diagnostics v_guards = row_count;
  delete from public.biteboss_benefit_attempts_v850 where bucket_start < floor(extract(epoch from clock_timestamp()) / 600)::bigint;
  get diagnostics v_attempts = row_count;

  insert into public.biteboss_retention_runs_v101 (job, cutoff_day, deleted_detail_rows, snapshotted_months, pruned_benefit_guards, pruned_benefit_attempts)
  values ('store-detail-retention', v_cutoff, v_deleted, v_snapshots, v_guards, v_attempts);
  delete from public.biteboss_retention_runs_v101 where ran_at < clock_timestamp() - interval '400 days';

  return jsonb_build_object('ok',true,'cutoff_day',v_cutoff,'deleted_detail_rows',v_deleted,
    'snapshotted_months',v_snapshots,'pruned_benefit_guards',v_guards,'pruned_benefit_attempts',v_attempts);
end;
$$;
revoke all on function public.biteboss_store_detail_retention_v101() from public, anon, authenticated;
grant execute on function public.biteboss_store_detail_retention_v101() to service_role;

-- Daily schedule: one pg_cron job, "biteboss-retention-v101", 0 18 * * * UTC
-- (03:00 KST). An existing job running this function is kept as it is, so a
-- re-run never adds a second job (see also biteboss-1.0.2-stabilization.sql).
do $$
declare v_exists boolean;
begin
  if to_regclass('cron.job') is not null and to_regprocedure('cron.schedule(text,text,text)') is not null then
    execute $q$ select exists (select 1 from cron.job where command ilike '%biteboss_store_detail_retention_v101%') $q$ into v_exists;
    if not v_exists then
      execute $q$ select cron.schedule('biteboss-retention-v101', '0 18 * * *', 'SELECT public.biteboss_store_detail_retention_v101();') $q$;
    end if;
  else
    raise warning 'BiteBoss 1.0.1: pg_cron is not installed; enable it and re-run this file, or schedule select public.biteboss_store_detail_retention_v101() daily.';
  end if;
end $$;

-- Store performance (same signatures). Account-days come from the daily
-- aggregate; unique/repeat are members only; guests are reported apart.
create or replace function public.biteboss_store_performance_v840(p_store_id uuid, p_days integer default 30)
returns jsonb language plpgsql volatile security definer set search_path = pg_catalog, public
as $$
declare
  v_session jsonb;
  v_day date := (clock_timestamp() at time zone 'Asia/Seoul')::date;
  v_start date;
  v_result jsonb;
begin
  if auth.uid() is null or p_store_id is null then
    return jsonb_build_object('ok',false,'error','NOT_AUTHORIZED');
  end if;
  if p_days is null or p_days not in (7,30,90) then
    return jsonb_build_object('ok',false,'error','INVALID_PERIOD');
  end if;
  v_session := to_jsonb(public.biteboss_store_session());
  if coalesce(v_session->>'authenticated','false') <> 'true'
     or v_session->>'store_id' is distinct from p_store_id::text
     or not exists (select 1 from public.biteboss_stores s where s.id = p_store_id and s.partnership_status = 'partnered') then
    return jsonb_build_object('ok',false,'error','NOT_AUTHORIZED');
  end if;
  v_start := v_day - (p_days - 1);
  select jsonb_build_object('ok',true,'days',p_days,'start_date',v_start,'end_date',v_day,'metric_scope','members',
    'account_days',(select coalesce(sum(member_account_days),0) from public.biteboss_store_detail_daily_v101 where store_id = p_store_id and observed_day between v_start and v_day),
    'anonymous_account_days',(select coalesce(sum(anonymous_account_days),0) from public.biteboss_store_detail_daily_v101 where store_id = p_store_id and observed_day between v_start and v_day),
    'unique_accounts',(select count(distinct user_id) from public.biteboss_store_detail_days_v840 where store_id = p_store_id and is_anonymous is false and observed_day between v_start and v_day),
    'previous_account_days',(select coalesce(sum(member_account_days),0) from public.biteboss_store_detail_daily_v101 where store_id = p_store_id and observed_day between v_start - p_days and v_start - 1),
    'previous_unique_accounts',(select count(distinct user_id) from public.biteboss_store_detail_days_v840 where store_id = p_store_id and is_anonymous is false and observed_day between v_start - p_days and v_start - 1))
    into v_result;
  return v_result;
end;
$$;

create or replace function public.biteboss_store_performance_v841(p_store_id uuid, p_days integer default 30)
returns jsonb language plpgsql volatile security definer set search_path = pg_catalog, public
as $$
declare
  v_guard jsonb;
  v_end date;
  v_start date;
  v_result jsonb;
begin
  v_guard := public.biteboss_store_performance_v840(p_store_id, p_days);
  if v_guard is null or v_guard->>'ok' is distinct from 'true' then
    return coalesce(v_guard, jsonb_build_object('ok',false,'error','NOT_AUTHORIZED'));
  end if;
  v_start := (v_guard->>'start_date')::date;
  v_end := (v_guard->>'end_date')::date;
  with first_record as (
    select min(observed_day) as day from public.biteboss_store_detail_daily_v101
     where store_id = p_store_id and observed_day <= v_end
  ), daily as (
    select observed_day, member_account_days, anonymous_account_days from public.biteboss_store_detail_daily_v101
     where store_id = p_store_id and observed_day between v_start - p_days and v_end
  ), observed as materialized (
    select user_id, observed_day from public.biteboss_store_detail_days_v840
     where store_id = p_store_id and is_anonymous is false and observed_day between v_start - p_days and v_end
  ), accounts as (
    select user_id, count(*) filter (where observed_day >= v_start) as current_n,
           count(*) filter (where observed_day < v_start) as previous_n
      from observed group by user_id
  ), totals as (
    select (select coalesce(sum(member_account_days),0) from daily where observed_day >= v_start) as account_days,
           (select coalesce(sum(anonymous_account_days),0) from daily where observed_day >= v_start) as anonymous_account_days,
           (select coalesce(sum(member_account_days),0) from daily where observed_day < v_start) as previous_account_days,
           (select coalesce(sum(anonymous_account_days),0) from daily where observed_day < v_start) as previous_anonymous_account_days,
           count(*) filter (where current_n > 0) as unique_accounts,
           count(*) filter (where current_n >= 2) as repeat_accounts,
           count(*) filter (where previous_n > 0) as previous_unique_accounts,
           count(*) filter (where previous_n >= 2) as previous_repeat_accounts
      from accounts
  ), series as (
    select jsonb_agg(jsonb_build_object('day', v_start + i, 'account_days',
             case when f.day is null or v_start + i < f.day then null else coalesce(d.member_account_days, 0) end,
             'anonymous_account_days',
             case when f.day is null or v_start + i < f.day then null else coalesce(d.anonymous_account_days, 0) end)
           order by i) as daily
      from generate_series(0, p_days - 1) as s(i)
     cross join first_record f
      left join daily d on d.observed_day = v_start + i
  )
  select jsonb_build_object('ok',true,'days',p_days,'start_date',v_start,'end_date',v_end,'metric_scope','members',
    'first_recorded_day',f.day,'comparison_available',coalesce(f.day <= v_start - p_days,false),
    'account_days',case when f.day is not null then t.account_days end,
    'anonymous_account_days',case when f.day is not null then t.anonymous_account_days end,
    'unique_accounts',case when f.day is not null then t.unique_accounts end,
    'repeat_accounts',case when f.day is not null then t.repeat_accounts end,
    'previous_account_days',case when f.day <= v_start - p_days then t.previous_account_days end,
    'previous_anonymous_account_days',case when f.day <= v_start - p_days then t.previous_anonymous_account_days end,
    'previous_unique_accounts',case when f.day <= v_start - p_days then t.previous_unique_accounts end,
    'previous_repeat_accounts',case when f.day <= v_start - p_days then t.previous_repeat_accounts end,
    'daily',s.daily)
    into v_result
    from totals t cross join first_record f cross join series s;
  return v_result;
end;
$$;

create or replace function public.biteboss_store_month_report_v900(p_store_id uuid, p_month date)
returns jsonb language plpgsql volatile security definer set search_path = pg_catalog, public
as $$
declare
  v_today date := (clock_timestamp() at time zone 'Asia/Seoul')::date;
  v_end date; v_prev date; v_prev_end date;
  v_guard jsonb; v_benefit_guard jsonb; v_result jsonb;
  v_cur_unique bigint; v_cur_repeat bigint; v_prev_unique bigint; v_prev_repeat bigint;
begin
  if p_month is null or p_month <> date_trunc('month', p_month::timestamp)::date
     or p_month > v_today or p_month < (date_trunc('month', v_today::timestamp) - interval '23 months')::date then
    return jsonb_build_object('ok',false,'error','INVALID_MONTH');
  end if;
  v_guard := public.biteboss_store_performance_v840(p_store_id, 30);
  if v_guard->>'ok' is distinct from 'true' then
    return jsonb_build_object('ok',false,'error','NOT_AUTHORIZED');
  end if;
  v_benefit_guard := public.biteboss_store_benefit_performance_v850(p_store_id, 30);
  v_end := least((p_month + interval '1 month')::date - 1, v_today);
  v_prev := (p_month - interval '1 month')::date;
  v_prev_end := p_month - 1;
  select unique_accounts, repeat_accounts into v_cur_unique, v_cur_repeat
    from public.biteboss_store_detail_month_members_v101(p_store_id, p_month) limit 1;
  select unique_accounts, repeat_accounts into v_prev_unique, v_prev_repeat
    from public.biteboss_store_detail_month_members_v101(p_store_id, v_prev) limit 1;
  with first_day as (
    select min(observed_day) as day from public.biteboss_store_detail_daily_v101 where store_id = p_store_id
  ), daily as (
    select observed_day, member_account_days, anonymous_account_days from public.biteboss_store_detail_daily_v101
     where store_id = p_store_id and observed_day between v_prev and v_end
  ), totals as (
    select coalesce(sum(member_account_days) filter (where observed_day >= p_month), 0) as account_days,
           coalesce(sum(anonymous_account_days) filter (where observed_day >= p_month), 0) as anonymous_account_days,
           coalesce(sum(member_account_days) filter (where observed_day <= v_prev_end), 0) as prev_days,
           coalesce(sum(anonymous_account_days) filter (where observed_day <= v_prev_end), 0) as prev_anonymous_days
      from daily
  ), series as (
    select jsonb_agg(jsonb_build_object('day', p_month + i, 'account_days',
             case when f.day is null or p_month + i < f.day then null else coalesce(d.member_account_days, 0) end,
             'anonymous_account_days',
             case when f.day is null or p_month + i < f.day then null else coalesce(d.anonymous_account_days, 0) end)
           order by i) as items
      from generate_series(0, v_end - p_month) as s(i)
     cross join first_day f
      left join daily d on d.observed_day = p_month + i
  ), benefits as (
    select min(redeemed_day) as first_day,
           coalesce(sum(confirmed_redemptions) filter (where redeemed_day between p_month and v_end), 0) as n
      from public.biteboss_benefit_days_v850
     where store_id = p_store_id and v_benefit_guard->>'ok' = 'true'
  )
  select jsonb_build_object('ok',true,'start_date',p_month,'end_date',v_end,'today',v_today,'metric_scope','members',
    'first_recorded_day',f.day,'complete_calendar_month',v_end < v_today,
    'comparison_available',coalesce(f.day <= v_prev and v_end < v_today,false),
    'account_days',case when f.day <= v_end then t.account_days end,
    'anonymous_account_days',case when f.day <= v_end then t.anonymous_account_days end,
    'unique_accounts',case when f.day <= v_end then v_cur_unique end,
    'repeat_accounts',case when f.day <= v_end then v_cur_repeat end,
    'previous_account_days',case when f.day <= v_prev and v_end < v_today then t.prev_days end,
    'previous_anonymous_account_days',case when f.day <= v_prev and v_end < v_today then t.prev_anonymous_days end,
    'previous_unique_accounts',case when f.day <= v_prev and v_end < v_today then v_prev_unique end,
    'previous_repeat_accounts',case when f.day <= v_prev and v_end < v_today then v_prev_repeat end,
    'benefits_allowed',coalesce(v_benefit_guard->>'ok' = 'true',false),
    'benefit_first_day',b.first_day,'recorded_redemptions',case when b.first_day <= v_end then b.n end,
    'daily',s.items)
    into v_result
    from first_day f cross join totals t cross join series s cross join benefits b;
  return v_result;
end;
$$;

-- Business dashboard (same signature as 89.0): effective receipt amounts,
-- member/guest split for activity, retention job status.
create or replace function public.biteboss_admin_business_dashboard_v890(p_month date)
returns jsonb language plpgsql security definer set search_path = pg_catalog, public
as $$
declare
  v_today date := (now() at time zone 'Asia/Seoul')::date;
  result jsonb;
begin
  if not public.biteboss_contract_admin_v860() then
    return jsonb_build_object('ok',false,'error','NOT_AUTHORIZED');
  end if;
  if p_month is null or extract(day from p_month) <> 1 or p_month not between date '2000-01-01' and date '2100-12-01' then
    return jsonb_build_object('ok',false,'error','INVALID_MONTH');
  end if;
  with contracts as (
    select c.*, s.name from public.biteboss_partner_contracts_v860 c join public.biteboss_stores s on s.id = c.store_id
  ), months as (
    select m.store_id, m.billing_month, m.billed_krw, coalesce(sum(e.effective_amount_krw), 0) as received
      from public.biteboss_billing_months_v880 m
      left join public.biteboss_billing_receipts_effective_v101 e using (store_id, billing_month)
     where m.billing_month between (p_month - interval '5 months')::date and p_month
     group by m.store_id, m.billing_month, m.billed_krw
  ), selected as (select * from months where billing_month = p_month),
  trend as (
    select d::date as month, count(m.store_id) as stores, coalesce(sum(m.billed_krw),0) as billed, coalesce(sum(m.received),0) as received
      from generate_series(p_month - interval '5 months', p_month::timestamp, interval '1 month') d
      left join months m on m.billing_month = d::date
     group by d
  ),
  expiry as (select store_id, name, product, ends_on from contracts where state = 'signed' and ends_on between v_today and v_today + 30 order by ends_on, store_id limit 30),
  unpaid as (
    select m.store_id, coalesce(s.name,'삭제된 매장') as name, m.billed_krw, m.received, m.billed_krw - m.received as outstanding
      from selected m left join public.biteboss_stores s on s.id = m.store_id
     where m.billed_krw > m.received order by outstanding desc, m.store_id limit 30
  ),
  activity as (
    select s.id as store_id, s.name, coalesce(d.account_days,0) as account_days,
           coalesce(d.anonymous_account_days,0) as anonymous_account_days, coalesce(b.redemptions,0) as redemptions
      from public.biteboss_stores s
      left join (
        select store_id, sum(member_account_days) as account_days, sum(anonymous_account_days) as anonymous_account_days
          from public.biteboss_store_detail_daily_v101
         where observed_day >= v_today - 29 and observed_day <= v_today group by store_id
      ) d on d.store_id = s.id
      left join (
        select store_id, sum(confirmed_redemptions) as redemptions from public.biteboss_benefit_days_v850
         where redeemed_day >= v_today - 29 and redeemed_day <= v_today group by store_id
      ) b on b.store_id = s.id
     where s.partnership_status = 'partnered'
     order by account_days desc, redemptions desc, s.id limit 30
  )
  select jsonb_build_object('ok',true,'today',v_today,'month',p_month,
    'stores',(select jsonb_build_object('total',count(*),'active',count(*) filter (where status='active'),'partnered',count(*) filter (where partnership_status='partnered')) from public.biteboss_stores),
    'contracts',(select jsonb_build_object('draft',count(*) filter (where state='draft'),'signed',count(*) filter (where state='signed'),'ended',count(*) filter (where state='ended'),
        'expired',count(*) filter (where state='signed' and ends_on < v_today),
        'current_partner',count(*) filter (where state='signed' and v_today between starts_on and ends_on and product='partner'),
        'current_pro',count(*) filter (where state='signed' and v_today between starts_on and ends_on and product='pro'),
        'due7',count(*) filter (where state='signed' and ends_on between v_today and v_today+7),
        'due30',count(*) filter (where state='signed' and ends_on between v_today and v_today+30),
        'monthly_contract_krw',coalesce(sum(monthly_krw) filter (where state='signed' and v_today between starts_on and ends_on),0),
        'unknown_fee',count(*) filter (where state='signed' and v_today between starts_on and ends_on and monthly_krw is null)) from contracts),
    'billing',(select jsonb_build_object('stores',count(*),'billed',coalesce(sum(billed_krw),0),'received',coalesce(sum(received),0),
        'outstanding',coalesce(sum(greatest(billed_krw-received,0)),0),'overpaid',coalesce(sum(greatest(received-billed_krw,0)),0),
        'unpaid_count',count(*) filter (where billed_krw > received)) from selected),
    'trend',(select coalesce(jsonb_agg(to_jsonb(t) order by month),'[]'::jsonb) from trend t),
    'expiry',(select coalesce(jsonb_agg(to_jsonb(e) order by ends_on, store_id),'[]'::jsonb) from expiry e),
    'unpaid',(select coalesce(jsonb_agg(to_jsonb(u) order by outstanding desc, store_id),'[]'::jsonb) from unpaid u),
    'activity',(select coalesce(jsonb_agg(to_jsonb(a) order by account_days desc, redemptions desc, store_id),'[]'::jsonb) from activity a),
    'retention',(select jsonb_build_object('last_run_at',max(ran_at),'retention_days',public.biteboss_store_detail_retention_days_v101())
                   from public.biteboss_retention_runs_v101 where job = 'store-detail-retention'))
    into result;
  return result;
end;
$$;

-- =====================================================================
-- E. Canonical slugs for /discover (matches the sitemap RPC rules)
-- =====================================================================
do $$
declare
  v_arg_type text;
begin
  select format_type(p.proargtypes[0], null) into v_arg_type
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.proname = 'biteboss_store_seo_settings' and p.pronargs = 1
   limit 1;
  if v_arg_type is null then
    raise warning 'BiteBoss 1.0.1: biteboss_store_seo_settings not found; /discover falls back to legacy store links.';
    return;
  end if;
  execute format($f$
    create or replace function public.biteboss_store_slugs_v101(p_ids uuid[])
    returns table(id text, slug text)
    language sql security invoker set search_path = public
    as $body$
      select s.id::text,
             coalesce(nullif(lower(to_jsonb(public.biteboss_store_seo_settings(s.id::%1$s))->>'slug'), ''),
                      'store-' || left(replace(s.id::text,'-',''), 8))
        from public.biteboss_stores s
       where s.id = any(p_ids[1:100])
         and s.status = 'active' and s.partnership_status = 'partnered'
    $body$
  $f$, v_arg_type);
  execute 'revoke all on function public.biteboss_store_slugs_v101(uuid[]) from public';
  execute 'grant execute on function public.biteboss_store_slugs_v101(uuid[]) to anon, authenticated, service_role';
end $$;

commit;
