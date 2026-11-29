\set ON_ERROR_STOP 1
-- After sql/biteboss-1.0.2-rollback.sql: 1.0.1 behaviour back, 1.0.2 data kept.
do $$
declare g jsonb;
begin
  if (select count(*) from pg_trigger where tgname like '%\_v102' escape '\' and tgname not like '%append\_only\_v102' escape '\') <> 0 then
    raise exception 'FAIL 102-R1: 1.0.2 triggers left';
  end if;
  if not exists (select 1 from pg_trigger where tgname = 'biteboss_ad_attr_guard_v101')
     or not exists (select 1 from pg_trigger where tgname = 'biteboss_ad_creative_events_guard_v101') then
    raise exception 'FAIL 102-R2: 1.0.1 ad guards not restored';
  end if;
  if (select count(*) from jsonb_array_elements((select value from public.biteboss_app_config where key = 'store_plans'))) <>
     (select count(*) from public.biteboss_store_plans_v102) then
    raise exception 'FAIL 102-R3: store_plans not written back';
  end if;
  g := public.biteboss_store_public_growth_v63('55555555-5555-5555-5555-555555555555', 30);
  if not (g ? 'unique_visitors') or to_regprocedure('public.biteboss_store_public_growth_src_v102(uuid,integer)') is not null then
    raise exception 'FAIL 102-R4: growth RPC not restored';
  end if;
  if to_regprocedure('public.biteboss_store_pro_metrics_v102(uuid,integer)') is not null
     or to_regprocedure('public.biteboss_admin_business_dashboard_v102(date)') is not null then
    raise exception 'FAIL 102-R5: 1.0.2 RPCs left';
  end if;
  if (select count(*) from public.biteboss_store_plan_history_v102) = 0
     or (select count(*) from public.biteboss_partner_contract_history_v102) = 0
     or (select count(*) from public.biteboss_billing_month_history_v102) = 0
     or (select count(*) from public.biteboss_ad_conversion_claims_v102) = 0 then
    raise exception 'FAIL 102-R6: 1.0.2 data lost';
  end if;
end $$;
select 'ROLLBACK 1.0.2 CHECKS PASSED' as result;
