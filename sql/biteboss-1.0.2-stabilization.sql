-- BiteBoss 1.0.2 stabilization (additive; requires 82.91, 84.0-90.0 and 1.0.1).
-- Safe to run more than once. Existing rows are never deleted or rewritten:
-- the only data moved is app_config.store_plans, which is copied into
-- biteboss_store_plans_v102 and kept verbatim in biteboss_store_plans_legacy_v102.
--
--   A. Store plans: per-store table, revision, history, server-side expiry
--   B. PRO metrics: store-session + PRO RPC; public growth RPC minimized
--   C. Contracts: append-only history, reason, store FK RESTRICT
--   D. Store deletion guard + storage cleanup queue
--   E. Ad conversions: once per attribution window, contact before game event
--   F. Benefits: recent redemptions list for staff
--   G. Billing: amount history, receipts after partnership ends, reference reuse
--   H. Dashboard v102: deposit-date totals, consistency issues, retention status
--   I. Retention schedule: exactly one pg_cron job (biteboss-retention-v101)
--   J. Config compare-and-set for shared JSON settings (ads, banners)

set check_function_bodies = on;

-- ---------------------------------------------------------------------
-- 0. Preconditions
-- ---------------------------------------------------------------------
do $$
declare v_missing text;
begin
  if current_setting('server_version_num')::integer < 150000 then
    raise exception 'BiteBoss 1.0.2 requires PostgreSQL 15+';
  end if;
  select string_agg(name, ', ') into v_missing
    from (values
      ('public.biteboss_store_redeem_offer_pass_v101(uuid,text,uuid)'),
      ('public.biteboss_benefit_store_allowed_v850(uuid)'),
      ('public.biteboss_contract_admin_v860()'),
      ('public.biteboss_admin_contract_save_v860(uuid,text,date,date,bigint,text,bigint)'),
      ('public.biteboss_admin_billing_get_v880(uuid,date)'),
      ('public.biteboss_admin_business_dashboard_v890(date)'),
      ('public.biteboss_store_benefit_performance_v850(uuid,integer)'),
      ('public.biteboss_store_detail_retention_v101()'),
      ('public.biteboss_ad_session_key_valid_v101(text,text)'),
      ('public.biteboss_ad_attr_guard_v101()'),
      ('public.biteboss_ad_creative_events_guard_v101()'),
      ('public.biteboss_player_user_id()'),
      ('public.biteboss_store_session()'),
      ('public.biteboss_admin_session()')
    ) v(name)
   where to_regprocedure(name) is null;
  if v_missing is not null then
    raise exception 'BiteBoss 1.0.2: missing prerequisite functions (apply 1.0.1 first): %', v_missing;
  end if;
  select string_agg(name, ', ') into v_missing
    from (values
      ('public.biteboss_stores'),('public.biteboss_app_config'),
      ('public.biteboss_partner_contracts_v860'),('public.biteboss_billing_months_v880'),
      ('public.biteboss_billing_receipts_v880'),('public.biteboss_billing_receipts_effective_v101'),
      ('public.biteboss_benefit_token_guard_v850'),('public.biteboss_benefit_days_v850'),
      ('public.biteboss_ad_attribution_events'),('public.biteboss_ad_creative_events'),
      ('public.biteboss_ad_conversion_rules_v101'),('public.biteboss_ad_conversion_source_v101'),
      ('public.biteboss_retention_runs_v101'),('public.biteboss_store_detail_daily_v101')
    ) v(name)
   where to_regclass(name) is null;
  if v_missing is not null then
    raise exception 'BiteBoss 1.0.2: missing prerequisite tables (apply 1.0.1 first): %', v_missing;
  end if;
end $$;

-- Super admin check shared by plan / contract / billing RPCs.
create or replace function public.biteboss_super_admin_v102()
returns boolean language plpgsql volatile security invoker
set search_path = pg_catalog, public
as $$
begin
  return public.biteboss_contract_admin_v860();
end;
$$;
revoke all on function public.biteboss_super_admin_v102() from public, anon, authenticated;

create or replace function public.biteboss_admin_any_v102()
returns boolean language plpgsql volatile security invoker
set search_path = pg_catalog, public
as $$
declare s jsonb;
begin
  if auth.uid() is null then return false; end if;
  s := to_jsonb(public.biteboss_admin_session());
  return coalesce(s->>'authenticated' = 'true', false);
end;
$$;
revoke all on function public.biteboss_admin_any_v102() from public, anon, authenticated;

create or replace function public.biteboss_reason_v102(p_reason text)
returns text language sql immutable as $$
  select case when p_reason is null then null
              when length(btrim(p_reason)) between 2 and 200 then btrim(p_reason)
              else null end
$$;
revoke all on function public.biteboss_reason_v102(text) from public, anon, authenticated;

-- =====================================================================
-- A. Store plans
-- =====================================================================
-- PARTNER: store management, photos, video, unique URL, benefit redemption,
--          store-detail account metrics, monthly report.
-- PRO:     PARTNER + recommended banner + game visit account metrics
--          (game visit accounts, repeat game visit accounts) + benefit
--          redemption totals. All PRO checks run on the server
--          (biteboss_store_plan_active_v102) with server time.
create table if not exists public.biteboss_store_plans_v102 (
  store_id uuid primary key,
  plan text not null check (plan in ('partner','pro')),
  started_at timestamptz,
  expires_at timestamptz,
  revision bigint not null default 1 check (revision > 0),
  updated_at timestamptz not null default clock_timestamp(),
  updated_by uuid
);
alter table public.biteboss_store_plans_v102 enable row level security;
revoke all on table public.biteboss_store_plans_v102 from public, anon, authenticated;

create table if not exists public.biteboss_store_plan_history_v102 (
  id bigint generated always as identity primary key,
  store_id uuid not null,
  revision bigint not null,
  old_plan text,
  new_plan text not null,
  old_expires_at timestamptz,
  new_expires_at timestamptz,
  reason text not null,
  source text not null check (source in ('migration','admin')),
  changed_by uuid,
  changed_at timestamptz not null default clock_timestamp()
);
create index if not exists biteboss_store_plan_history_v102_store_idx
  on public.biteboss_store_plan_history_v102 (store_id, id desc);
alter table public.biteboss_store_plan_history_v102 enable row level security;
revoke all on table public.biteboss_store_plan_history_v102 from public, anon, authenticated;

create table if not exists public.biteboss_store_plans_legacy_v102 (
  id boolean primary key default true check (id),
  value jsonb,
  saved_at timestamptz not null default clock_timestamp()
);
alter table public.biteboss_store_plans_legacy_v102 enable row level security;
revoke all on table public.biteboss_store_plans_legacy_v102 from public, anon, authenticated;

create or replace function public.biteboss_try_timestamptz_v102(p text)
returns timestamptz language plpgsql stable as $$
begin
  if p is null or btrim(p) = '' then return null; end if;
  return p::timestamptz;
exception when others then
  return null;
end;
$$;
revoke all on function public.biteboss_try_timestamptz_v102(text) from public, anon, authenticated;

-- Append-only ledgers (history tables of this release).
create or replace function public.biteboss_append_only_v102()
returns trigger language plpgsql as $$
begin
  raise exception 'APPEND_ONLY: % on % is not allowed', tg_op, tg_table_name using errcode = '42501';
end;
$$;
revoke all on function public.biteboss_append_only_v102() from public, anon, authenticated;
drop trigger if exists biteboss_store_plan_history_append_only_v102 on public.biteboss_store_plan_history_v102;
create trigger biteboss_store_plan_history_append_only_v102
  before update or delete on public.biteboss_store_plan_history_v102
  for each row execute function public.biteboss_append_only_v102();

-- Migrate app_config.store_plans once (first entry per store wins, as in 85.0).
-- Invalid expiry values were "not PRO" in 85.0; they stay not PRO (expired now).
do $$
declare
  v_value jsonb;
  v_now timestamptz := clock_timestamp();
begin
  select to_jsonb(c.value) into v_value from public.biteboss_app_config c where c.key = 'store_plans';
  if v_value is null then return; end if;

  insert into public.biteboss_store_plans_legacy_v102 (id, value) values (true, v_value)
  on conflict (id) do nothing;

  if jsonb_typeof(v_value) = 'array' then
    with items as (
      select item, ord from jsonb_array_elements(v_value) with ordinality as a(item, ord)
       where jsonb_typeof(item) = 'object'
         and coalesce(item->>'store_id','') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    ), firsts as (
      select distinct on ((item->>'store_id')::uuid)
             (item->>'store_id')::uuid as store_id,
             case when item->>'plan' = 'pro' then 'pro' else 'partner' end as plan,
             item->>'started_at' as started_raw,
             item->>'expires_at' as expires_raw
        from items order by (item->>'store_id')::uuid, ord
    ), parsed as (
      select f.store_id, f.plan,
             public.biteboss_try_timestamptz_v102(f.started_raw) as started_at,
             f.expires_raw
        from firsts f
       where exists (select 1 from public.biteboss_stores s where s.id = f.store_id)
    ), ins as (
      insert into public.biteboss_store_plans_v102 (store_id, plan, started_at, expires_at, updated_by)
      select p.store_id, p.plan, p.started_at,
             case when p.plan <> 'pro' then null
                  when nullif(p.expires_raw,'') is null then null
                  else coalesce(public.biteboss_try_timestamptz_v102(p.expires_raw), v_now) end,
             null
        from parsed p
      on conflict (store_id) do nothing
      returning store_id, plan, expires_at
    )
    insert into public.biteboss_store_plan_history_v102 (store_id, revision, old_plan, new_plan, old_expires_at, new_expires_at, reason, source)
    select store_id, 1, null, plan, null, expires_at, '1.0.2 이전 설정(store_plans)에서 이전', 'migration' from ins;
  end if;

  delete from public.biteboss_app_config where key = 'store_plans';
end $$;

-- Old admin pages would write store_plans back into the public config.
create or replace function public.biteboss_app_config_guard_v102()
returns trigger language plpgsql as $$
begin
  if new.key = 'store_plans' then
    raise exception 'STORE_PLANS_MOVED: store plans are managed by biteboss_admin_store_plan_save_v102' using errcode = '42501';
  end if;
  return new;
end;
$$;
revoke all on function public.biteboss_app_config_guard_v102() from public, anon, authenticated;
drop trigger if exists biteboss_app_config_guard_v102 on public.biteboss_app_config;
create trigger biteboss_app_config_guard_v102 before insert or update on public.biteboss_app_config
  for each row execute function public.biteboss_app_config_guard_v102();

-- Effective plan, server time. PRO needs an active partnered store.
create or replace function public.biteboss_store_plan_active_v102(p_store_id uuid)
returns text language sql stable security definer
set search_path = pg_catalog, public
as $$
  select case
    when exists (
      select 1 from public.biteboss_store_plans_v102 p
        join public.biteboss_stores s on s.id = p.store_id
       where p.store_id = p_store_id and p.plan = 'pro'
         and (p.expires_at is null or p.expires_at > clock_timestamp())
         and s.status = 'active' and s.partnership_status = 'partnered')
    then 'pro' else 'partner' end
$$;
revoke all on function public.biteboss_store_plan_active_v102(uuid) from public, anon, authenticated;

-- Store session: own plan only.
create or replace function public.biteboss_store_plan_v102(p_store_id uuid)
returns jsonb language plpgsql volatile security definer
set search_path = pg_catalog, public
as $$
declare r public.biteboss_store_plans_v102%rowtype;
begin
  if not public.biteboss_benefit_store_allowed_v850(p_store_id) then
    return jsonb_build_object('ok',false,'error','NOT_AUTHORIZED');
  end if;
  select * into r from public.biteboss_store_plans_v102 where store_id = p_store_id;
  return jsonb_build_object('ok',true,
    'plan',public.biteboss_store_plan_active_v102(p_store_id),
    'started_at',r.started_at,
    'expires_at',case when r.plan = 'pro' then r.expires_at end);
end;
$$;
revoke all on function public.biteboss_store_plan_v102(uuid) from public, anon, authenticated;
grant execute on function public.biteboss_store_plan_v102(uuid) to authenticated;

-- Public: which of the given stores are PRO right now (no dates, no history).
create or replace function public.biteboss_public_pro_stores_v102(p_store_ids uuid[])
returns table (store_id uuid) language sql stable security definer
set search_path = pg_catalog, public
as $$
  select p.store_id
    from public.biteboss_store_plans_v102 p
    join public.biteboss_stores s on s.id = p.store_id
   where p.store_id = any (coalesce(p_store_ids[1:300], '{}'::uuid[]))
     and p.plan = 'pro'
     and (p.expires_at is null or p.expires_at > clock_timestamp())
     and s.status = 'active' and s.partnership_status = 'partnered'
$$;
revoke all on function public.biteboss_public_pro_stores_v102(uuid[]) from public, anon, authenticated;
grant execute on function public.biteboss_public_pro_stores_v102(uuid[]) to anon, authenticated;

-- Admin list (all stores with a plan row) and single store with history.
create or replace function public.biteboss_admin_store_plans_v102()
returns jsonb language plpgsql volatile security definer
set search_path = pg_catalog, public
as $$
begin
  if not public.biteboss_admin_any_v102() then
    return jsonb_build_object('ok',false,'error','NOT_AUTHORIZED');
  end if;
  return jsonb_build_object('ok',true,'plans',coalesce((
    select jsonb_agg(jsonb_build_object('store_id',p.store_id,'plan',p.plan,
             'effective',public.biteboss_store_plan_active_v102(p.store_id),
             'started_at',p.started_at,'expires_at',p.expires_at,'revision',p.revision) order by p.store_id)
      from public.biteboss_store_plans_v102 p), '[]'::jsonb));
end;
$$;
revoke all on function public.biteboss_admin_store_plans_v102() from public, anon, authenticated;
grant execute on function public.biteboss_admin_store_plans_v102() to authenticated;

create or replace function public.biteboss_admin_store_plan_get_v102(p_store_id uuid)
returns jsonb language plpgsql volatile security definer
set search_path = pg_catalog, public
as $$
declare r public.biteboss_store_plans_v102%rowtype;
begin
  if not public.biteboss_admin_any_v102() then
    return jsonb_build_object('ok',false,'error','NOT_AUTHORIZED');
  end if;
  select * into r from public.biteboss_store_plans_v102 where store_id = p_store_id;
  return jsonb_build_object('ok',true,
    'plan',case when found then jsonb_build_object('plan',r.plan,'started_at',r.started_at,'expires_at',r.expires_at,
              'revision',r.revision,'updated_at',r.updated_at) end,
    'effective',public.biteboss_store_plan_active_v102(p_store_id),
    'revision',coalesce(r.revision,0),
    'history',coalesce((select jsonb_agg(to_jsonb(h) - 'changed_by' order by h.id desc)
                          from (select * from public.biteboss_store_plan_history_v102
                                 where store_id = p_store_id order by id desc limit 20) h), '[]'::jsonb));
end;
$$;
revoke all on function public.biteboss_admin_store_plan_get_v102(uuid) from public, anon, authenticated;
grant execute on function public.biteboss_admin_store_plan_get_v102(uuid) to authenticated;

-- Save: super admin, revision compare-and-set, reason, PRO needs an expiry date.
create or replace function public.biteboss_admin_store_plan_save_v102(
  p_store_id uuid, p_plan text, p_expires_on date, p_reason text, p_revision bigint
) returns jsonb language plpgsql volatile security definer
set search_path = pg_catalog, public
as $$
declare
  r public.biteboss_store_plans_v102%rowtype;
  v_old_plan text;
  v_old_expires timestamptz;
  v_reason text := public.biteboss_reason_v102(p_reason);
  v_today date := (clock_timestamp() at time zone 'Asia/Seoul')::date;
  v_expires timestamptz;
  v_now timestamptz := clock_timestamp();
begin
  if not public.biteboss_super_admin_v102() then
    return jsonb_build_object('ok',false,'error','NOT_AUTHORIZED');
  end if;
  if p_store_id is null or p_plan is null or p_plan not in ('partner','pro') or p_revision is null or p_revision < 0 then
    return jsonb_build_object('ok',false,'error','INVALID_INPUT');
  end if;
  if v_reason is null then
    return jsonb_build_object('ok',false,'error','REASON_REQUIRED');
  end if;
  if p_plan = 'pro' then
    if p_expires_on is null then
      return jsonb_build_object('ok',false,'error','EXPIRY_REQUIRED');
    end if;
    if p_expires_on < v_today or p_expires_on > v_today + 1100 then
      return jsonb_build_object('ok',false,'error','INVALID_EXPIRY');
    end if;
    -- Valid through the whole expiry day in Korea.
    v_expires := ((p_expires_on + 1)::timestamp at time zone 'Asia/Seoul');
  end if;
  perform 1 from public.biteboss_stores where id = p_store_id for update;
  if not found then return jsonb_build_object('ok',false,'error','STORE_NOT_FOUND'); end if;
  if p_plan = 'pro' and not exists (select 1 from public.biteboss_stores where id = p_store_id and partnership_status = 'partnered') then
    return jsonb_build_object('ok',false,'error','PARTNER_REQUIRED');
  end if;

  select * into r from public.biteboss_store_plans_v102 where store_id = p_store_id for update;
  if not found then
    if p_revision <> 0 then return jsonb_build_object('ok',false,'error','REVISION_CONFLICT','revision',0); end if;
    insert into public.biteboss_store_plans_v102 (store_id, plan, started_at, expires_at, updated_by, updated_at)
    values (p_store_id, p_plan, v_now, v_expires, auth.uid(), v_now) returning * into r;
    insert into public.biteboss_store_plan_history_v102 (store_id, revision, old_plan, new_plan, old_expires_at, new_expires_at, reason, source, changed_by, changed_at)
    values (p_store_id, r.revision, null, p_plan, null, v_expires, v_reason, 'admin', auth.uid(), v_now);
  else
    if r.revision <> p_revision then
      return jsonb_build_object('ok',false,'error','REVISION_CONFLICT','revision',r.revision);
    end if;
    if r.plan = p_plan and r.expires_at is not distinct from v_expires then
      return jsonb_build_object('ok',true,'unchanged',true,'revision',r.revision);
    end if;
    v_old_plan := r.plan;
    v_old_expires := r.expires_at;
    update public.biteboss_store_plans_v102
       set plan = p_plan,
           started_at = case when plan = p_plan then started_at else v_now end,
           expires_at = v_expires, revision = revision + 1, updated_at = v_now, updated_by = auth.uid()
     where store_id = p_store_id
     returning * into r;
    insert into public.biteboss_store_plan_history_v102 (store_id, revision, old_plan, new_plan, old_expires_at, new_expires_at, reason, source, changed_by, changed_at)
    values (p_store_id, r.revision, v_old_plan, p_plan, v_old_expires, v_expires, v_reason, 'admin', auth.uid(), v_now);
  end if;
  return jsonb_build_object('ok',true,'revision',r.revision,'plan',r.plan,'expires_at',r.expires_at,
    'effective',public.biteboss_store_plan_active_v102(p_store_id));
end;
$$;
revoke all on function public.biteboss_admin_store_plan_save_v102(uuid,text,date,text,bigint) from public, anon, authenticated;
grant execute on function public.biteboss_admin_store_plan_save_v102(uuid,text,date,text,bigint) to authenticated;

-- 85.0 benefit totals: same contract, plan from the plan table.
create or replace function public.biteboss_store_benefit_performance_v850(p_store_id uuid, p_days integer default 30)
returns jsonb language plpgsql volatile security definer
set search_path = pg_catalog, public set timezone = 'UTC'
as $$
declare
  v_day date := (clock_timestamp() at time zone 'Asia/Seoul')::date;
  v_count bigint;
begin
  if not public.biteboss_benefit_store_allowed_v850(p_store_id) then
    return jsonb_build_object('ok',false,'error','NOT_AUTHORIZED');
  end if;
  if p_days is null or p_days not in (7,30,90) then
    return jsonb_build_object('ok',false,'error','INVALID_PERIOD');
  end if;
  if public.biteboss_store_plan_active_v102(p_store_id) <> 'pro' then
    return jsonb_build_object('ok',false,'error','PRO_REQUIRED');
  end if;
  select coalesce(sum(confirmed_redemptions),0)::bigint into v_count
    from public.biteboss_benefit_days_v850
   where store_id = p_store_id and redeemed_day between v_day - (p_days - 1) and v_day;
  return jsonb_build_object('ok',true,'days',p_days,'start_date',v_day - (p_days - 1),
    'end_date',v_day,'recorded_redemptions',v_count,'recording_scope','v850_only');
end;
$$;
revoke all on function public.biteboss_store_benefit_performance_v850(uuid,integer) from public, anon, authenticated;
grant execute on function public.biteboss_store_benefit_performance_v850(uuid,integer) to authenticated;

-- =====================================================================
-- B. PRO game visit metrics; public growth RPC without private counts
-- =====================================================================
-- biteboss_store_public_growth_v63 is a production function whose body is
-- not in this repository. It is renamed (not rewritten) to *_src_v102 and
-- wrapped: the public wrapper drops account counts, the PRO RPC returns them
-- to the store's own session only.
do $$
declare
  v_oid oid;
  v_ret text;
  v_args text[];
  v_has_src boolean := to_regprocedure('public.biteboss_store_public_growth_src_v102(uuid,integer)') is not null;
begin
  select p.oid, format_type(p.prorettype, null), p.proargnames
    into v_oid, v_ret, v_args
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.proname = 'biteboss_store_public_growth_v63'
     and p.proargtypes = '2950 23'::oidvector;
  if v_has_src then
    -- Already wrapped: refresh the wrapper only.
    null;
  elsif v_oid is null then
    raise warning 'BiteBoss 1.0.2: biteboss_store_public_growth_v63(uuid,integer) not found; PRO metrics unavailable until it exists.';
    return;
  elsif v_ret not in ('jsonb','json') then
    raise warning 'BiteBoss 1.0.2: biteboss_store_public_growth_v63 returns %, expected json/jsonb; left unchanged.', v_ret;
    return;
  else
    execute 'alter function public.biteboss_store_public_growth_v63(uuid,integer) rename to biteboss_store_public_growth_src_v102';
  end if;
  execute 'revoke all on function public.biteboss_store_public_growth_src_v102(uuid,integer) from public, anon, authenticated';
  select p.proargnames, format_type(p.prorettype, null) into v_args, v_ret
    from pg_proc p where p.oid = 'public.biteboss_store_public_growth_src_v102(uuid,integer)'::regprocedure;
  if to_regprocedure('public.biteboss_store_public_growth_v63(uuid,integer)') is not null then
    execute 'drop function public.biteboss_store_public_growth_v63(uuid,integer)';
  end if;
  execute format($f$
    create function public.biteboss_store_public_growth_v63(%1$I uuid, %2$I integer)
    returns %3$s language sql stable security definer
    set search_path = pg_catalog, public
    as $body$
      select (public.biteboss_store_public_growth_src_v102(%1$I, %2$I)::jsonb
              - array['unique_visitors','repeat_visitors','new_visitors','unique_users','repeat_users','new_users'])::%3$s
    $body$ $f$,
    coalesce(v_args[1], 'p_store_id'), coalesce(v_args[2], 'p_days'), v_ret);
  execute 'revoke all on function public.biteboss_store_public_growth_v63(uuid,integer) from public';
  execute 'grant execute on function public.biteboss_store_public_growth_v63(uuid,integer) to anon, authenticated';
end $$;

create or replace function public.biteboss_store_pro_metrics_v102(p_store_id uuid, p_days integer default 30)
returns jsonb language plpgsql volatile security definer
set search_path = pg_catalog, public
as $$
declare v jsonb;
begin
  if not public.biteboss_benefit_store_allowed_v850(p_store_id) then
    return jsonb_build_object('ok',false,'error','NOT_AUTHORIZED');
  end if;
  if p_days is null or p_days not in (7,30,90) then
    return jsonb_build_object('ok',false,'error','INVALID_PERIOD');
  end if;
  if public.biteboss_store_plan_active_v102(p_store_id) <> 'pro' then
    return jsonb_build_object('ok',false,'error','PRO_REQUIRED');
  end if;
  if to_regprocedure('public.biteboss_store_public_growth_src_v102(uuid,integer)') is null then
    return jsonb_build_object('ok',false,'error','SOURCE_UNAVAILABLE');
  end if;
  execute 'select public.biteboss_store_public_growth_src_v102($1,$2)::jsonb' into v using p_store_id, p_days;
  if v is null or jsonb_typeof(v) <> 'object' or v->>'ok' = 'false' then
    return jsonb_build_object('ok',false,'error','SOURCE_UNAVAILABLE');
  end if;
  return jsonb_build_object('ok',true,'days',p_days,
    'game_visit_accounts',v->'unique_visitors',
    'repeat_game_visit_accounts',v->'repeat_visitors',
    'game_visits',v->'visits');
end;
$$;
revoke all on function public.biteboss_store_pro_metrics_v102(uuid,integer) from public, anon, authenticated;
grant execute on function public.biteboss_store_pro_metrics_v102(uuid,integer) to authenticated;

-- =====================================================================
-- C. Contracts: history, reason, FK RESTRICT
-- =====================================================================
create table if not exists public.biteboss_partner_contract_history_v102 (
  id bigint generated always as identity primary key,
  store_id uuid not null,
  revision bigint not null,
  product text not null,
  starts_on date not null,
  ends_on date not null,
  monthly_krw bigint,
  state text not null,
  reason text,
  source text not null check (source in ('backfill','save')),
  changed_by uuid,
  changed_at timestamptz not null default clock_timestamp()
);
create index if not exists biteboss_contract_history_v102_store_idx
  on public.biteboss_partner_contract_history_v102 (store_id, id desc);
alter table public.biteboss_partner_contract_history_v102 enable row level security;
revoke all on table public.biteboss_partner_contract_history_v102 from public, anon, authenticated;
drop trigger if exists biteboss_contract_history_append_only_v102 on public.biteboss_partner_contract_history_v102;
create trigger biteboss_contract_history_append_only_v102
  before update or delete on public.biteboss_partner_contract_history_v102
  for each row execute function public.biteboss_append_only_v102();

insert into public.biteboss_partner_contract_history_v102
  (store_id, revision, product, starts_on, ends_on, monthly_krw, state, reason, source, changed_by, changed_at)
select c.store_id, c.revision, c.product, c.starts_on, c.ends_on, c.monthly_krw, c.state,
       '1.0.2 적용 시점 계약(이전 변경 이력 없음)', 'backfill', c.updated_by, c.updated_at
  from public.biteboss_partner_contracts_v860 c
 where not exists (select 1 from public.biteboss_partner_contract_history_v102 h
                    where h.store_id = c.store_id and h.revision = c.revision);

create or replace function public.biteboss_contract_history_capture_v102()
returns trigger language plpgsql security definer
set search_path = pg_catalog, public
as $$
begin
  insert into public.biteboss_partner_contract_history_v102
    (store_id, revision, product, starts_on, ends_on, monthly_krw, state, reason, source, changed_by, changed_at)
  values (new.store_id, new.revision, new.product, new.starts_on, new.ends_on, new.monthly_krw, new.state,
          nullif(current_setting('biteboss.change_reason', true), ''), 'save', new.updated_by, clock_timestamp());
  return null;
end;
$$;
revoke all on function public.biteboss_contract_history_capture_v102() from public, anon, authenticated;
drop trigger if exists biteboss_contract_history_capture_v102 on public.biteboss_partner_contracts_v860;
create trigger biteboss_contract_history_capture_v102
  after insert or update on public.biteboss_partner_contracts_v860
  for each row execute function public.biteboss_contract_history_capture_v102();

-- Store deletion must not take the contract with it.
do $$
declare v_name text; v_rule "char";
begin
  select c.conname, c.confdeltype into v_name, v_rule
    from pg_constraint c
   where c.conrelid = 'public.biteboss_partner_contracts_v860'::regclass
     and c.confrelid = 'public.biteboss_stores'::regclass and c.contype = 'f'
   limit 1;
  if v_name is not null and v_rule not in ('r','a') then
    execute format('alter table public.biteboss_partner_contracts_v860 drop constraint %I', v_name);
    v_name := null;
  end if;
  if v_name is null then
    alter table public.biteboss_partner_contracts_v860
      add constraint biteboss_partner_contracts_v860_store_fk_v102
      foreign key (store_id) references public.biteboss_stores(id) on delete restrict;
  end if;
end $$;

create or replace function public.biteboss_admin_contract_save_v102(
  p_store_id uuid, p_product text, p_starts_on date, p_ends_on date, p_monthly_krw bigint,
  p_state text, p_revision bigint, p_reason text
) returns jsonb language plpgsql volatile security definer
set search_path = pg_catalog, public
as $$
declare v_reason text := public.biteboss_reason_v102(p_reason); v jsonb;
begin
  if not public.biteboss_super_admin_v102() then
    return jsonb_build_object('ok',false,'error','NOT_AUTHORIZED');
  end if;
  if v_reason is null then
    return jsonb_build_object('ok',false,'error','REASON_REQUIRED');
  end if;
  perform set_config('biteboss.change_reason', v_reason, true);
  v := public.biteboss_admin_contract_save_v860(p_store_id, p_product, p_starts_on, p_ends_on, p_monthly_krw, p_state, p_revision);
  perform set_config('biteboss.change_reason', '', true);
  return v;
end;
$$;
revoke all on function public.biteboss_admin_contract_save_v102(uuid,text,date,date,bigint,text,bigint,text) from public, anon, authenticated;
grant execute on function public.biteboss_admin_contract_save_v102(uuid,text,date,date,bigint,text,bigint,text) to authenticated;

create or replace function public.biteboss_admin_contract_history_v102(p_store_id uuid)
returns jsonb language plpgsql volatile security definer
set search_path = pg_catalog, public
as $$
begin
  if not public.biteboss_super_admin_v102() then
    return jsonb_build_object('ok',false,'error','NOT_AUTHORIZED');
  end if;
  return jsonb_build_object('ok',true,'history',coalesce((
    select jsonb_agg(to_jsonb(h) - 'changed_by' order by h.id desc)
      from (select * from public.biteboss_partner_contract_history_v102
             where store_id = p_store_id order by id desc limit 50) h), '[]'::jsonb));
end;
$$;
revoke all on function public.biteboss_admin_contract_history_v102(uuid) from public, anon, authenticated;
grant execute on function public.biteboss_admin_contract_history_v102(uuid) to authenticated;

-- =====================================================================
-- D. Store deletion guard and storage cleanup queue
-- =====================================================================
create or replace function public.biteboss_store_business_history_v102(p_store_id uuid)
returns text[] language sql stable security definer
set search_path = pg_catalog, public
as $$
  select array_remove(array[
    case when exists (select 1 from public.biteboss_partner_contracts_v860 where store_id = p_store_id)
           or exists (select 1 from public.biteboss_partner_contract_history_v102 where store_id = p_store_id) then 'contract' end,
    case when exists (select 1 from public.biteboss_billing_months_v880 where store_id = p_store_id)
           or exists (select 1 from public.biteboss_billing_receipts_v880 where store_id = p_store_id) then 'billing' end,
    case when exists (select 1 from public.biteboss_store_plan_history_v102 where store_id = p_store_id and new_plan = 'pro') then 'plan' end,
    case when exists (select 1 from public.biteboss_benefit_days_v850 where store_id = p_store_id) then 'benefit' end,
    case when exists (select 1 from public.biteboss_store_detail_daily_v101 where store_id = p_store_id) then 'performance' end,
    case when exists (select 1 from public.biteboss_ad_attribution_events where store_id::text = p_store_id::text)
           or exists (select 1 from public.biteboss_ad_creative_events where store_id::text = p_store_id::text) then 'ad' end
  ], null)
$$;
revoke all on function public.biteboss_store_business_history_v102(uuid) from public, anon, authenticated;

create or replace function public.biteboss_store_delete_guard_v102()
returns trigger language plpgsql security definer
set search_path = pg_catalog, public
as $$
declare v_reasons text[] := public.biteboss_store_business_history_v102(old.id);
begin
  if cardinality(v_reasons) > 0 then
    raise exception 'STORE_HAS_BUSINESS_HISTORY: %', array_to_string(v_reasons, ',')
      using errcode = 'P0001', hint = 'Deactivate the store (status = inactive) instead of deleting it.';
  end if;
  return old;
end;
$$;
revoke all on function public.biteboss_store_delete_guard_v102() from public, anon, authenticated;
drop trigger if exists biteboss_store_delete_guard_v102 on public.biteboss_stores;
create trigger biteboss_store_delete_guard_v102 before delete on public.biteboss_stores
  for each row execute function public.biteboss_store_delete_guard_v102();

create or replace function public.biteboss_admin_store_delete_check_v102(p_store_id uuid)
returns jsonb language plpgsql volatile security definer
set search_path = pg_catalog, public
as $$
declare v text[];
begin
  if not public.biteboss_admin_any_v102() then
    return jsonb_build_object('ok',false,'error','NOT_AUTHORIZED');
  end if;
  if not exists (select 1 from public.biteboss_stores where id = p_store_id) then
    return jsonb_build_object('ok',false,'error','STORE_NOT_FOUND');
  end if;
  v := public.biteboss_store_business_history_v102(p_store_id);
  return jsonb_build_object('ok',true,'deletable',cardinality(v) = 0,'reasons',to_jsonb(v));
end;
$$;
revoke all on function public.biteboss_admin_store_delete_check_v102(uuid) from public, anon, authenticated;
grant execute on function public.biteboss_admin_store_delete_check_v102(uuid) to authenticated;

create table if not exists public.biteboss_storage_cleanup_v102 (
  bucket text not null check (bucket = 'biteboss-store-images'),
  path text not null check (length(path) between 1 and 500),
  store_id uuid,
  queued_at timestamptz not null default clock_timestamp(),
  attempts integer not null default 0,
  last_error text,
  done_at timestamptz,
  primary key (bucket, path)
);
alter table public.biteboss_storage_cleanup_v102 enable row level security;
revoke all on table public.biteboss_storage_cleanup_v102 from public, anon, authenticated;

create or replace function public.biteboss_admin_storage_cleanup_v102(p_action text, p_paths text[], p_store_id uuid default null, p_error text default null)
returns jsonb language plpgsql volatile security definer
set search_path = pg_catalog, public
as $$
begin
  if not public.biteboss_admin_any_v102() then
    return jsonb_build_object('ok',false,'error','NOT_AUTHORIZED');
  end if;
  if p_action = 'enqueue' then
    insert into public.biteboss_storage_cleanup_v102 (bucket, path, store_id, last_error)
    select 'biteboss-store-images', p, p_store_id, left(p_error, 300)
      from unnest(coalesce(p_paths[1:200], '{}')) p
     where length(p) between 1 and 500
    on conflict (bucket, path) do update set done_at = null, last_error = excluded.last_error;
  elsif p_action = 'failed' then
    update public.biteboss_storage_cleanup_v102 set attempts = attempts + 1, last_error = left(p_error, 300)
     where bucket = 'biteboss-store-images' and path = any (coalesce(p_paths, '{}'));
  elsif p_action = 'done' then
    update public.biteboss_storage_cleanup_v102 set attempts = attempts + 1, done_at = clock_timestamp(), last_error = null
     where bucket = 'biteboss-store-images' and path = any (coalesce(p_paths, '{}'));
  elsif p_action <> 'list' then
    return jsonb_build_object('ok',false,'error','INVALID_ACTION');
  end if;
  return jsonb_build_object('ok',true,'pending',coalesce((
    select jsonb_agg(jsonb_build_object('path',path,'store_id',store_id,'attempts',attempts,'last_error',last_error,'queued_at',queued_at) order by queued_at)
      from (select * from public.biteboss_storage_cleanup_v102 where done_at is null order by queued_at limit 200) q), '[]'::jsonb));
end;
$$;
revoke all on function public.biteboss_admin_storage_cleanup_v102(text,text[],uuid,text) from public, anon, authenticated;
grant execute on function public.biteboss_admin_storage_cleanup_v102(text,text[],uuid,text) to authenticated;

-- =====================================================================
-- E. Ad conversions
-- =====================================================================
-- Rule (both attribution tables):
--   * a visit/capture conversion needs a game event of the matching type for
--     the same user and store logged within the last 30 minutes, and
--   * an impression/click of the same campaign for the same store at or
--     before that game event and at most 7 days before it;
--   * it counts once per (campaign, user, store, type) per 7 days.
-- Times are server times. Existing rows are untouched.
create table if not exists public.biteboss_ad_conversion_claims_v102 (
  source text not null check (source in ('attribution','creative')),
  campaign_id text not null,
  actor_id uuid not null,
  store_id text not null,
  conversion_type text not null check (conversion_type in ('visit','capture')),
  claimed_at timestamptz not null default clock_timestamp(),
  game_event_at timestamptz not null,
  contact_at timestamptz not null,
  primary key (source, campaign_id, actor_id, store_id, conversion_type, claimed_at),
  check (contact_at <= game_event_at)
);
create index if not exists biteboss_ad_conversion_claims_v102_recent_idx
  on public.biteboss_ad_conversion_claims_v102 (campaign_id, actor_id, store_id, conversion_type, claimed_at desc);
alter table public.biteboss_ad_conversion_claims_v102 enable row level security;
revoke all on table public.biteboss_ad_conversion_claims_v102 from public, anon, authenticated;

-- Contact before a given time (same campaign + store; creative by auth uid,
-- attribution by player actor, as in 1.0.1).
create or replace function public.biteboss_ad_contact_before_v102(p_uid uuid, p_actor uuid, p_campaign text, p_store text, p_at timestamptz)
returns timestamptz language sql stable security definer
set search_path = pg_catalog, public
as $$
  select max(t) from (
    select e.created_at as t from public.biteboss_ad_creative_events e
     where p_uid is not null and e.user_id = p_uid and e.campaign_id::text = p_campaign
       and e.event_type in ('impression','click') and e.store_id::text = p_store
       and e.created_at <= p_at and e.created_at >= p_at - interval '7 days'
    union all
    select a.created_at from public.biteboss_ad_attribution_events a
     where p_actor is not null and a.actor_user_id = p_actor and a.campaign_id::text = p_campaign
       and a.event_type in ('impression','click') and a.store_id::text = p_store
       and a.created_at <= p_at and a.created_at >= p_at - interval '7 days'
  ) x
$$;
revoke all on function public.biteboss_ad_contact_before_v102(uuid,uuid,text,text,timestamptz) from public, anon, authenticated;

-- Matching game events (newest first) from the source detected by 1.0.1.
-- Without a source the function returns nothing: conversions fail closed.
do $$
declare v_col text;
begin
  select user_column into v_col from public.biteboss_ad_conversion_source_v101 where id and source_table = 'biteboss_event_logs';
  if v_col is null or not exists (select 1 from information_schema.columns
                                   where table_schema='public' and table_name='biteboss_event_logs' and column_name = v_col) then
    execute $f$
      create or replace function public.biteboss_ad_game_events_v102(p_uid uuid, p_store text, p_type text)
      returns table (event_at timestamptz) language sql stable security definer
      set search_path = pg_catalog, public
      as $body$ select null::timestamptz where false $body$
    $f$;
    raise warning 'BiteBoss 1.0.2: no game event source; visit/capture conversions are rejected.';
  else
    execute format($f$
      create or replace function public.biteboss_ad_game_events_v102(p_uid uuid, p_store text, p_type text)
      returns table (event_at timestamptz) language sql stable security definer
      set search_path = pg_catalog, public
      as $body$
        select l.created_at
          from public.biteboss_event_logs l
          join public.biteboss_ad_conversion_rules_v101 r
            on r.conversion_type = p_type and r.enabled and r.source_event_type = l.event_type
         where p_uid is not null and l.%1$I = p_uid
           and l.store_id::text = p_store
           and l.created_at > clock_timestamp() - interval '30 minutes'
           and l.created_at <= clock_timestamp()
         order by l.created_at desc
         limit 20
      $body$ $f$, v_col);
  end if;
end $$;
revoke all on function public.biteboss_ad_game_events_v102(uuid,text,text) from public, anon, authenticated;

-- Returns null when not countable; otherwise the event and contact times.
create or replace function public.biteboss_ad_conversion_claim_v102(
  p_source text, p_uid uuid, p_actor uuid, p_campaign text, p_store text, p_type text
) returns jsonb language plpgsql volatile security definer
set search_path = pg_catalog, public
as $$
declare
  v_owner uuid := coalesce(p_actor, p_uid);
  v_event timestamptz;
  v_contact timestamptz;
  ev record;
begin
  if v_owner is null or coalesce(p_store,'') = '' or coalesce(p_campaign,'') = '' then return null; end if;
  perform pg_advisory_xact_lock(hashtextextended(
    'biteboss:ad-conv-v102:' || p_source || ':' || p_campaign || ':' || v_owner::text || ':' || p_store || ':' || p_type, 0));
  if exists (select 1 from public.biteboss_ad_conversion_claims_v102 c
              where c.source = p_source and c.campaign_id = p_campaign and c.actor_id = v_owner
                and c.store_id = p_store and c.conversion_type = p_type
                and c.claimed_at > clock_timestamp() - interval '7 days') then
    return null;
  end if;
  for ev in
    select event_at from public.biteboss_ad_game_events_v102(p_uid, p_store, p_type)
    union
    select event_at from public.biteboss_ad_game_events_v102(p_actor, p_store, p_type) where p_actor is distinct from p_uid
    order by 1 desc
  loop
    v_contact := public.biteboss_ad_contact_before_v102(p_uid, p_actor, p_campaign, p_store, ev.event_at);
    if v_contact is not null then
      v_event := ev.event_at;
      exit;
    end if;
  end loop;
  if v_event is null then return null; end if;
  insert into public.biteboss_ad_conversion_claims_v102 (source, campaign_id, actor_id, store_id, conversion_type, game_event_at, contact_at)
  values (p_source, p_campaign, v_owner, p_store, p_type, v_event, v_contact);
  return jsonb_build_object('event_at',v_event,'contact_at',v_contact);
end;
$$;
revoke all on function public.biteboss_ad_conversion_claim_v102(text,uuid,uuid,text,text,text) from public, anon, authenticated;

-- Attribution events: 1.0.1 rules; conversions through the claim above.
create or replace function public.biteboss_ad_attr_guard_v102()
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
    if public.biteboss_ad_conversion_claim_v102('attribution', v_uid, v_actor, new.campaign_id::text,
                                                new.store_id::text, new.event_type) is null then
      return null;
    end if;
  end if;
  return new;
end;
$function$;

create or replace function public.biteboss_ad_creative_events_guard_v102()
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
    if public.biteboss_ad_conversion_claim_v102('creative', v_uid, null, new.campaign_id, new.store_id, new.event_type) is null then
      return null;
    end if;
  end if;
  return new;
end;
$$;
revoke all on function public.biteboss_ad_attr_guard_v102() from public, anon, authenticated;
revoke all on function public.biteboss_ad_creative_events_guard_v102() from public, anon, authenticated;

drop trigger if exists biteboss_ad_attr_guard_v101 on public.biteboss_ad_attribution_events;
drop trigger if exists biteboss_ad_attr_guard_v102 on public.biteboss_ad_attribution_events;
create trigger biteboss_ad_attr_guard_v102 before insert on public.biteboss_ad_attribution_events
  for each row execute function public.biteboss_ad_attr_guard_v102();
drop trigger if exists biteboss_ad_creative_events_guard_v101 on public.biteboss_ad_creative_events;
drop trigger if exists biteboss_ad_creative_events_guard_v102 on public.biteboss_ad_creative_events;
create trigger biteboss_ad_creative_events_guard_v102 before insert on public.biteboss_ad_creative_events
  for each row execute function public.biteboss_ad_creative_events_guard_v102();

-- =====================================================================
-- F. Benefits: recent redemptions (last 7 days, this store only)
-- =====================================================================
create or replace function public.biteboss_store_recent_redemptions_v102(p_store_id uuid, p_limit integer default 20)
returns jsonb language plpgsql volatile security definer
set search_path = pg_catalog, public
as $$
begin
  if not public.biteboss_benefit_store_allowed_v850(p_store_id) then
    return jsonb_build_object('ok',false,'error','NOT_AUTHORIZED');
  end if;
  return jsonb_build_object('ok',true,'now',clock_timestamp(),'items',coalesce((
    select jsonb_agg(jsonb_build_object('used_at',g.used_at,'offer_title',g.offer_title,'player_role',g.player_role)
                     order by g.used_at desc)
      from (select used_at, offer_title, player_role from public.biteboss_benefit_token_guard_v850
             where store_id = p_store_id and used_at > clock_timestamp() - interval '7 days'
             order by used_at desc limit least(greatest(coalesce(p_limit,20),1),50)) g), '[]'::jsonb));
end;
$$;
revoke all on function public.biteboss_store_recent_redemptions_v102(uuid,integer) from public, anon, authenticated;
grant execute on function public.biteboss_store_recent_redemptions_v102(uuid,integer) to authenticated;

-- =====================================================================
-- G. Billing
-- =====================================================================
create table if not exists public.biteboss_billing_month_history_v102 (
  id bigint generated always as identity primary key,
  store_id uuid not null,
  billing_month date not null,
  revision bigint not null,
  old_amount_krw bigint,
  new_amount_krw bigint not null,
  reason text,
  source text not null check (source in ('backfill','save')),
  changed_by uuid,
  changed_at timestamptz not null default clock_timestamp()
);
create index if not exists biteboss_billing_month_history_v102_idx
  on public.biteboss_billing_month_history_v102 (store_id, billing_month, id desc);
alter table public.biteboss_billing_month_history_v102 enable row level security;
revoke all on table public.biteboss_billing_month_history_v102 from public, anon, authenticated;
drop trigger if exists biteboss_billing_month_history_append_only_v102 on public.biteboss_billing_month_history_v102;
create trigger biteboss_billing_month_history_append_only_v102
  before update or delete on public.biteboss_billing_month_history_v102
  for each row execute function public.biteboss_append_only_v102();

insert into public.biteboss_billing_month_history_v102
  (store_id, billing_month, revision, old_amount_krw, new_amount_krw, reason, source, changed_by, changed_at)
select m.store_id, m.billing_month, m.revision, null, m.billed_krw,
       '1.0.2 적용 시점 청구액(이전 변경 이력 없음)', 'backfill', m.updated_by, m.updated_at
  from public.biteboss_billing_months_v880 m
 where not exists (select 1 from public.biteboss_billing_month_history_v102 h
                    where h.store_id = m.store_id and h.billing_month = m.billing_month and h.revision = m.revision);

create or replace function public.biteboss_billing_month_capture_v102()
returns trigger language plpgsql security definer
set search_path = pg_catalog, public
as $$
begin
  if tg_op = 'UPDATE' and new.billed_krw = old.billed_krw and new.revision = old.revision then
    return null;
  end if;
  insert into public.biteboss_billing_month_history_v102
    (store_id, billing_month, revision, old_amount_krw, new_amount_krw, reason, source, changed_by, changed_at)
  values (new.store_id, new.billing_month, new.revision,
          case when tg_op = 'UPDATE' then old.billed_krw end, new.billed_krw,
          nullif(current_setting('biteboss.change_reason', true), ''), 'save', new.updated_by, clock_timestamp());
  return null;
end;
$$;
revoke all on function public.biteboss_billing_month_capture_v102() from public, anon, authenticated;
drop trigger if exists biteboss_billing_month_capture_v102 on public.biteboss_billing_months_v880;
create trigger biteboss_billing_month_capture_v102 after insert or update on public.biteboss_billing_months_v880
  for each row execute function public.biteboss_billing_month_capture_v102();

-- Save: a new month needs a partnered store; changing an existing month
-- (also after the partnership ended) needs a reason.
create or replace function public.biteboss_admin_billing_save_v102(
  p_store_id uuid, p_month date, p_amount bigint, p_revision bigint, p_reason text
) returns jsonb language plpgsql volatile security definer
set search_path = pg_catalog, public
as $$
declare v_reason text := public.biteboss_reason_v102(p_reason);
begin
  if not public.biteboss_super_admin_v102() then return jsonb_build_object('ok',false,'error','NOT_AUTHORIZED'); end if;
  if p_store_id is null or p_month is null or extract(day from p_month) <> 1
     or p_month not between date '2000-01-01' and date '2100-12-01'
     or p_amount is null or p_amount not between 0 and 1000000000 or p_revision is null or p_revision < 0 then
    return jsonb_build_object('ok',false,'error','INVALID_INPUT');
  end if;
  if p_revision > 0 and v_reason is null then
    return jsonb_build_object('ok',false,'error','REASON_REQUIRED');
  end if;
  perform set_config('biteboss.change_reason', coalesce(v_reason, ''), true);
  if p_revision = 0 then
    perform 1 from public.biteboss_stores where id = p_store_id and partnership_status = 'partnered' for update;
    if not found then return jsonb_build_object('ok',false,'error','PARTNER_REQUIRED'); end if;
    insert into public.biteboss_billing_months_v880 (store_id, billing_month, billed_krw, updated_by)
    values (p_store_id, p_month, p_amount, auth.uid()) on conflict do nothing;
  else
    update public.biteboss_billing_months_v880
       set billed_krw = p_amount, revision = revision + 1, updated_at = clock_timestamp(), updated_by = auth.uid()
     where store_id = p_store_id and billing_month = p_month and revision = p_revision;
  end if;
  if not found then
    perform set_config('biteboss.change_reason', '', true);
    return jsonb_build_object('ok',false,'error','REVISION_CONFLICT');
  end if;
  perform set_config('biteboss.change_reason', '', true);
  return jsonb_build_object('ok',true);
end;
$$;
revoke all on function public.biteboss_admin_billing_save_v102(uuid,date,bigint,bigint,text) from public, anon, authenticated;
grant execute on function public.biteboss_admin_billing_save_v102(uuid,date,bigint,bigint,text) to authenticated;

-- Receipt: allowed for any store that has the bill (partnership may have
-- ended); a reference belongs to one billing month per store.
create or replace function public.biteboss_admin_billing_receipt_v102(
  p_store_id uuid, p_month date, p_reference text, p_amount bigint, p_received_on date
) returns jsonb language plpgsql volatile security definer
set search_path = pg_catalog, public
as $$
declare
  oldrow public.biteboss_billing_receipts_v880%rowtype;
  ref text := btrim(coalesce(p_reference, ''));
  v_other date;
begin
  if not public.biteboss_super_admin_v102() then return jsonb_build_object('ok',false,'error','NOT_AUTHORIZED'); end if;
  if p_store_id is null or p_month is null or extract(day from p_month) <> 1
     or p_month not between date '2000-01-01' and date '2100-12-01'
     or length(ref) not between 1 and 80 or p_amount is null or p_amount not between 1 and 1000000000
     or p_received_on is null or p_received_on not between date '2000-01-01' and date '2100-12-31' then
    return jsonb_build_object('ok',false,'error','INVALID_INPUT');
  end if;
  perform pg_advisory_xact_lock(hashtextextended('biteboss:receipt-ref-v102:' || p_store_id::text || ':' || lower(ref), 0));
  perform 1 from public.biteboss_billing_months_v880 where store_id = p_store_id and billing_month = p_month for update;
  if not found then return jsonb_build_object('ok',false,'error','BILL_REQUIRED'); end if;
  select billing_month into v_other from public.biteboss_billing_receipts_v880
   where store_id = p_store_id and lower(reference) = lower(ref) and billing_month <> p_month
   order by billing_month limit 1;
  if v_other is not null then
    return jsonb_build_object('ok',false,'error','REFERENCE_USED_IN_OTHER_MONTH','billing_month',v_other);
  end if;
  insert into public.biteboss_billing_receipts_v880 (store_id, billing_month, reference, amount_krw, received_on, recorded_by)
  values (p_store_id, p_month, ref, p_amount, p_received_on, auth.uid()) on conflict do nothing;
  if found then return jsonb_build_object('ok',true); end if;
  select * into oldrow from public.biteboss_billing_receipts_v880
   where store_id = p_store_id and billing_month = p_month and reference = ref;
  if oldrow.amount_krw = p_amount and oldrow.received_on = p_received_on then
    return jsonb_build_object('ok',true,'duplicate',true);
  end if;
  return jsonb_build_object('ok',false,'error','REFERENCE_CONFLICT');
end;
$$;
revoke all on function public.biteboss_admin_billing_receipt_v102(uuid,date,text,bigint,date) from public, anon, authenticated;
grant execute on function public.biteboss_admin_billing_receipt_v102(uuid,date,text,bigint,date) to authenticated;

-- Billing view for one store/month + amount history.
create or replace function public.biteboss_admin_billing_get_v102(p_store_id uuid, p_month date)
returns jsonb language plpgsql volatile security definer
set search_path = pg_catalog, public
as $$
declare v jsonb;
begin
  v := public.biteboss_admin_billing_get_v880(p_store_id, p_month);
  if coalesce(v->>'ok','false') <> 'true' then return v; end if;
  return v || jsonb_build_object(
    'partnered', exists (select 1 from public.biteboss_stores where id = p_store_id and partnership_status = 'partnered'),
    'history', coalesce((select jsonb_agg(to_jsonb(h) - 'changed_by' order by h.id desc)
                           from (select * from public.biteboss_billing_month_history_v102
                                  where store_id = p_store_id and billing_month = p_month order by id desc limit 20) h), '[]'::jsonb));
end;
$$;
revoke all on function public.biteboss_admin_billing_get_v102(uuid,date) from public, anon, authenticated;
grant execute on function public.biteboss_admin_billing_get_v102(uuid,date) to authenticated;

-- =====================================================================
-- I. Retention schedule (one job) and status
-- =====================================================================
-- Keeps the production job "biteboss-retention-v101" (0 18 * * * UTC =
-- 03:00 KST). Any other job running the same function is unscheduled.
do $$
declare
  v_keep bigint;
  r record;
begin
  if to_regclass('cron.job') is null or to_regprocedure('cron.schedule(text,text,text)') is null then
    raise warning 'BiteBoss 1.0.2: pg_cron not available; schedule select public.biteboss_store_detail_retention_v101() daily at 18:00 UTC.';
    return;
  end if;
  execute $q$ select jobid from cron.job
               where command ilike '%biteboss_store_detail_retention_v101%'
               order by (jobname = 'biteboss-retention-v101') desc, active desc, jobid
               limit 1 $q$ into v_keep;
  if v_keep is null then
    execute $q$ select cron.schedule('biteboss-retention-v101', '0 18 * * *', 'SELECT public.biteboss_store_detail_retention_v101();') $q$;
    return;
  end if;
  for r in execute $q$ select jobid from cron.job where command ilike '%biteboss_store_detail_retention_v101%' and jobid <> $1 $q$ using v_keep loop
    execute 'select cron.unschedule($1)' using r.jobid;
  end loop;
end $$;

create or replace function public.biteboss_retention_status_v102()
returns jsonb language plpgsql volatile security definer
set search_path = pg_catalog, public
as $$
declare
  v_success timestamptz;
  v_jobs jsonb := '[]'::jsonb;
  v_last jsonb;
  v_cron boolean := to_regclass('cron.job') is not null;
begin
  select max(ran_at) into v_success from public.biteboss_retention_runs_v101 where job = 'store-detail-retention';
  if v_cron then
    begin
      execute $q$ select coalesce(jsonb_agg(jsonb_build_object('jobname',jobname,'schedule',schedule,'active',active) order by jobid),'[]'::jsonb)
                    from cron.job where command ilike '%biteboss_store_detail_retention_v101%' $q$ into v_jobs;
      if to_regclass('cron.job_run_details') is not null then
        execute $q$ select to_jsonb(x) from (
                      select d.status, d.start_time, d.end_time, left(d.return_message, 300) as message
                        from cron.job_run_details d join cron.job j on j.jobid = d.jobid
                       where j.command ilike '%biteboss_store_detail_retention_v101%'
                       order by d.start_time desc nulls last limit 1) x $q$ into v_last;
      end if;
    exception when others then
      v_last := jsonb_build_object('status','unknown','message','cron 기록을 읽지 못했습니다');
    end;
  end if;
  return jsonb_build_object(
    'retention_days', public.biteboss_store_detail_retention_days_v101(),
    'last_success_at', v_success,
    'stale', v_success is null or v_success < clock_timestamp() - interval '36 hours',
    'cron_available', v_cron,
    'jobs', coalesce(v_jobs, '[]'::jsonb),
    'job_count', jsonb_array_length(coalesce(v_jobs, '[]'::jsonb)),
    'last_run', v_last);
end;
$$;
revoke all on function public.biteboss_retention_status_v102() from public, anon, authenticated;

-- =====================================================================
-- H. Business dashboard v102
-- =====================================================================
create or replace function public.biteboss_admin_business_dashboard_v102(p_month date)
returns jsonb language plpgsql volatile security definer
set search_path = pg_catalog, public
as $$
declare
  v jsonb;
  v_today date := (clock_timestamp() at time zone 'Asia/Seoul')::date;
  v_deposits jsonb;
  v_issues jsonb;
begin
  v := public.biteboss_admin_business_dashboard_v890(p_month);
  if coalesce(v->>'ok','false') <> 'true' then return v; end if;

  -- Deposit-date basis: effective receipts whose deposit date is in the month,
  -- whatever billing month they belong to.
  select jsonb_build_object(
           'received_by_deposit_date', coalesce(sum(e.effective_amount_krw), 0),
           'receipts', count(*) filter (where e.status <> 'voided'))
    into v_deposits
    from public.biteboss_billing_receipts_effective_v101 e
   where e.received_on >= p_month and e.received_on < (p_month + interval '1 month')::date;

  with plans as (
    select p.store_id, p.plan, p.expires_at, public.biteboss_store_plan_active_v102(p.store_id) as effective
      from public.biteboss_store_plans_v102 p
  ), current_contracts as (
    select * from public.biteboss_partner_contracts_v860
     where state = 'signed' and v_today between starts_on and ends_on
  ), issues as (
    select 'pro_contract_without_pro_plan' as kind, c.store_id, '유효한 PRO 계약이 있지만 PRO 플랜이 활성화되어 있지 않습니다.' as detail
      from current_contracts c left join plans p using (store_id)
     where c.product = 'pro' and coalesce(p.effective, 'partner') <> 'pro'
    union all
    select case when exists (select 1 from public.biteboss_partner_contracts_v860 x where x.store_id = p.store_id and x.product = 'pro')
                then 'pro_after_contract_end' else 'pro_without_contract' end,
           p.store_id,
           case when exists (select 1 from public.biteboss_partner_contracts_v860 x where x.store_id = p.store_id and x.product = 'pro')
                then 'PRO 계약이 종료되었거나 기간이 지났지만 PRO 플랜이 활성 상태입니다.'
                else 'PRO 플랜이 활성 상태이지만 유효한 PRO 계약이 없습니다.' end
      from plans p
     where p.effective = 'pro'
       and not exists (select 1 from current_contracts c where c.store_id = p.store_id and c.product = 'pro')
    union all
    select 'pro_without_expiry', p.store_id, 'PRO 플랜에 만료일이 없습니다(1.0.2 이전 설정).'
      from plans p where p.plan = 'pro' and p.expires_at is null
    union all
    select 'contract_without_bill', c.store_id, to_char(p_month, 'YYYY-MM') || ' 청구 기록이 없습니다(계약 월 이용료 ' || c.monthly_krw || '원).'
      from public.biteboss_partner_contracts_v860 c
     where c.state = 'signed' and coalesce(c.monthly_krw, 0) > 0
       and p_month between date_trunc('month', c.starts_on)::date and c.ends_on
       and not exists (select 1 from public.biteboss_billing_months_v880 m where m.store_id = c.store_id and m.billing_month = p_month)
    union all
    select 'signed_contract_expired', c.store_id, '계약 기간이 지났지만 상태가 체결(signed)입니다.'
      from public.biteboss_partner_contracts_v860 c
     where c.state = 'signed' and c.ends_on < v_today
  )
  select coalesce(jsonb_agg(jsonb_build_object('kind',i.kind,'store_id',i.store_id,
           'name',coalesce(s.name,'삭제된 매장'),'detail',i.detail) order by i.kind, s.name, i.store_id), '[]'::jsonb)
    into v_issues
    from (select * from issues limit 200) i
    left join public.biteboss_stores s on s.id = i.store_id;

  return v || jsonb_build_object(
    'billing', coalesce(v->'billing', '{}'::jsonb) || v_deposits,
    'issues', v_issues,
    'retention', public.biteboss_retention_status_v102(),
    'plans', (select jsonb_build_object(
                'pro_active', count(*) filter (where public.biteboss_store_plan_active_v102(store_id) = 'pro'),
                'pro_rows', count(*) filter (where plan = 'pro'))
                from public.biteboss_store_plans_v102));
end;
$$;
revoke all on function public.biteboss_admin_business_dashboard_v102(date) from public, anon, authenticated;
grant execute on function public.biteboss_admin_business_dashboard_v102(date) to authenticated;

-- =====================================================================
-- J. Config compare-and-set (ads, banners, other shared JSON settings)
-- =====================================================================
-- Runs as the caller and delegates the write to the existing admin RPC, so
-- authorization is unchanged. A key whose stored value differs from the one
-- the page loaded is rejected instead of overwritten.
create or replace function public.biteboss_admin_config_cas_v102(p_rows jsonb)
returns jsonb language plpgsql volatile security invoker
set search_path = pg_catalog, public
as $$
declare
  r jsonb;
  v_current jsonb;
  v_conflicts text[] := '{}';
  v_rows jsonb := '[]'::jsonb;
begin
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) = 0 or jsonb_array_length(p_rows) > 20 then
    return jsonb_build_object('ok',false,'error','INVALID_INPUT');
  end if;
  for r in select x from jsonb_array_elements(p_rows) x order by x->>'key' loop
    if coalesce(r->>'key','') = '' or not (r ? 'value') then
      return jsonb_build_object('ok',false,'error','INVALID_INPUT');
    end if;
    perform pg_advisory_xact_lock(hashtextextended('biteboss:config-v102:' || (r->>'key'), 0));
    select to_jsonb(c.value) into v_current from public.biteboss_app_config c where c.key = r->>'key';
    if r ? 'expected' and v_current is distinct from (case when jsonb_typeof(r->'expected') = 'null' then null else r->'expected' end) then
      v_conflicts := v_conflicts || (r->>'key');
    end if;
    v_rows := v_rows || jsonb_build_array(jsonb_build_object('key', r->>'key', 'value', r->'value'));
  end loop;
  if cardinality(v_conflicts) > 0 then
    return jsonb_build_object('ok',false,'error','CONFIG_CONFLICT','keys',to_jsonb(v_conflicts));
  end if;
  return public.biteboss_admin_config_upsert_v8217(v_rows);
end;
$$;
revoke all on function public.biteboss_admin_config_cas_v102(jsonb) from public, anon, authenticated;
do $$
begin
  if to_regprocedure('public.biteboss_admin_config_upsert_v8217(jsonb)') is not null then
    execute 'grant execute on function public.biteboss_admin_config_cas_v102(jsonb) to authenticated';
  else
    raise warning 'BiteBoss 1.0.2: biteboss_admin_config_upsert_v8217(jsonb) not found; config compare-and-set disabled.';
  end if;
end $$;
