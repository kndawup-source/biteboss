-- BiteBoss 1.0.2 rollback. Restores the 1.0.1 behaviour of every changed
-- function and trigger. Data written by 1.0.2 stays (plan, contract and
-- billing history, conversion claims, storage cleanup queue); nothing is
-- deleted. Store plans are written back to app_config.store_plans from the
-- plan table (current values, so changes made after 1.0.2 are not lost).
-- Kept on purpose: the contract foreign key stays ON DELETE RESTRICT, and the
-- single retention cron job is left as it is.
begin;

-- Ad guards back to 1.0.1
drop trigger if exists biteboss_ad_attr_guard_v102 on public.biteboss_ad_attribution_events;
drop trigger if exists biteboss_ad_attr_guard_v101 on public.biteboss_ad_attribution_events;
create trigger biteboss_ad_attr_guard_v101 before insert on public.biteboss_ad_attribution_events
  for each row execute function public.biteboss_ad_attr_guard_v101();
drop trigger if exists biteboss_ad_creative_events_guard_v102 on public.biteboss_ad_creative_events;
drop trigger if exists biteboss_ad_creative_events_guard_v101 on public.biteboss_ad_creative_events;
create trigger biteboss_ad_creative_events_guard_v101 before insert on public.biteboss_ad_creative_events
  for each row execute function public.biteboss_ad_creative_events_guard_v101();

-- Store plans back into the public config
drop trigger if exists biteboss_app_config_guard_v102 on public.biteboss_app_config;
do $$
declare v jsonb;
begin
  if to_regclass('public.biteboss_store_plans_v102') is not null
     and exists (select 1 from public.biteboss_store_plans_v102) then
    select jsonb_agg(jsonb_build_object('store_id', store_id, 'plan', plan, 'started_at', started_at,
                                        'expires_at', expires_at) order by store_id)
      into v from public.biteboss_store_plans_v102;
  elsif to_regclass('public.biteboss_store_plans_legacy_v102') is not null then
    select value into v from public.biteboss_store_plans_legacy_v102;
  end if;
  if v is not null then
    insert into public.biteboss_app_config (key, value) values ('store_plans', v)
    on conflict (key) do update set value = excluded.value;
  end if;
end $$;

-- 85.0 benefit totals (reads app_config.store_plans again)
CREATE OR REPLACE FUNCTION public.biteboss_store_benefit_performance_v850(p_store_id uuid,p_days integer DEFAULT 30)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public SET timezone='UTC'
AS $$
DECLARE
  v_plans jsonb;
  v_plan jsonb;
  v_expiry timestamptz;
  v_day date := (clock_timestamp() AT TIME ZONE 'Asia/Seoul')::date;
  v_count bigint;
BEGIN
  IF NOT public.biteboss_benefit_store_allowed_v850(p_store_id) THEN
    RETURN jsonb_build_object('ok',false,'error','NOT_AUTHORIZED');
  END IF;
  IF p_days IS NULL OR p_days NOT IN (7,30,90) THEN
    RETURN jsonb_build_object('ok',false,'error','INVALID_PERIOD');
  END IF;
  -- Preserve the existing PRO-only benefit metric at the server, not just UI.
  SELECT to_jsonb(c.value) INTO v_plans FROM public.biteboss_app_config c WHERE c.key='store_plans' LIMIT 1;
  IF v_plans IS NULL OR jsonb_typeof(v_plans)<>'array' THEN
    RETURN jsonb_build_object('ok',false,'error','PRO_REQUIRED');
  END IF;
  SELECT item INTO v_plan FROM jsonb_array_elements(v_plans) WITH ORDINALITY AS a(item,ord)
    WHERE item->>'store_id'=p_store_id::text ORDER BY ord LIMIT 1;
  IF v_plan->>'plan' IS DISTINCT FROM 'pro' THEN
    RETURN jsonb_build_object('ok',false,'error','PRO_REQUIRED');
  END IF;
  IF nullif(v_plan->>'expires_at','') IS NOT NULL THEN
    BEGIN
      v_expiry := (v_plan->>'expires_at')::timestamptz;
    EXCEPTION WHEN invalid_datetime_format OR datetime_field_overflow THEN
      RETURN jsonb_build_object('ok',false,'error','PRO_REQUIRED');
    END;
    IF v_expiry<=clock_timestamp() THEN
      RETURN jsonb_build_object('ok',false,'error','PRO_REQUIRED');
    END IF;
  END IF;
  SELECT coalesce(sum(confirmed_redemptions),0)::bigint INTO v_count
    FROM public.biteboss_benefit_days_v850
    WHERE store_id=p_store_id AND redeemed_day BETWEEN v_day-(p_days-1) AND v_day;
  RETURN jsonb_build_object('ok',true,'days',p_days,'start_date',v_day-(p_days-1),
    'end_date',v_day,'recorded_redemptions',v_count,'recording_scope','v850_only');
END;
$$;
REVOKE ALL ON FUNCTION public.biteboss_store_benefit_performance_v850(uuid,integer) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.biteboss_store_benefit_performance_v850(uuid,integer) TO authenticated;

-- Public growth RPC back to the original function
do $$
begin
  if to_regprocedure('public.biteboss_store_public_growth_src_v102(uuid,integer)') is not null then
    if to_regprocedure('public.biteboss_store_public_growth_v63(uuid,integer)') is not null then
      execute 'drop function public.biteboss_store_public_growth_v63(uuid,integer)';
    end if;
    execute 'alter function public.biteboss_store_public_growth_src_v102(uuid,integer) rename to biteboss_store_public_growth_v63';
    execute 'grant execute on function public.biteboss_store_public_growth_v63(uuid,integer) to anon, authenticated';
  end if;
end $$;

-- Triggers added by 1.0.2
drop trigger if exists biteboss_store_delete_guard_v102 on public.biteboss_stores;
drop trigger if exists biteboss_contract_history_capture_v102 on public.biteboss_partner_contracts_v860;
drop trigger if exists biteboss_billing_month_capture_v102 on public.biteboss_billing_months_v880;

-- RPCs added by 1.0.2 (tables and their rows are kept)
drop function if exists public.biteboss_admin_store_plans_v102();
drop function if exists public.biteboss_admin_store_plan_get_v102(uuid);
drop function if exists public.biteboss_admin_store_plan_save_v102(uuid,text,date,text,bigint);
drop function if exists public.biteboss_store_plan_v102(uuid);
drop function if exists public.biteboss_public_pro_stores_v102(uuid[]);
drop function if exists public.biteboss_store_pro_metrics_v102(uuid,integer);
drop function if exists public.biteboss_admin_contract_save_v102(uuid,text,date,date,bigint,text,bigint,text);
drop function if exists public.biteboss_admin_contract_history_v102(uuid);
drop function if exists public.biteboss_admin_store_delete_check_v102(uuid);
drop function if exists public.biteboss_admin_storage_cleanup_v102(text,text[],uuid,text);
drop function if exists public.biteboss_store_recent_redemptions_v102(uuid,integer);
drop function if exists public.biteboss_admin_billing_save_v102(uuid,date,bigint,bigint,text);
drop function if exists public.biteboss_admin_billing_receipt_v102(uuid,date,text,bigint,date);
drop function if exists public.biteboss_admin_billing_get_v102(uuid,date);
drop function if exists public.biteboss_admin_business_dashboard_v102(date);
drop function if exists public.biteboss_admin_config_cas_v102(jsonb);
drop function if exists public.biteboss_retention_status_v102();
drop function if exists public.biteboss_store_delete_guard_v102();
drop function if exists public.biteboss_contract_history_capture_v102();
drop function if exists public.biteboss_billing_month_capture_v102();
drop function if exists public.biteboss_app_config_guard_v102();
drop function if exists public.biteboss_store_business_history_v102(uuid);
drop function if exists public.biteboss_ad_attr_guard_v102();
drop function if exists public.biteboss_ad_creative_events_guard_v102();
drop function if exists public.biteboss_ad_conversion_claim_v102(text,uuid,uuid,text,text,text);
drop function if exists public.biteboss_ad_game_events_v102(uuid,text,text);
drop function if exists public.biteboss_ad_contact_before_v102(uuid,uuid,text,text,timestamptz);
drop function if exists public.biteboss_store_plan_active_v102(uuid);

commit;
