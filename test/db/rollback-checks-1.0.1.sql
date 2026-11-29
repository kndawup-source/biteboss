\set ON_ERROR_STOP 1
-- After sql/biteboss-1.0.1-rollback.sql: 1.0.0 behaviour is back, 1.0.1 data kept.
do $$ begin
  if not exists (select 1 from pg_trigger where tgname = 'biteboss_ad_events_guard_v8291')
     or not exists (select 1 from pg_trigger where tgname = 'biteboss_ad_attr_guard_v8291')
     or not exists (select 1 from pg_trigger where tgname = 'biteboss_ad_creative_events_guard_v8289')
     or exists (select 1 from pg_trigger where tgname like '%\_v101' escape '\') then
    raise exception 'FAIL RB-1: triggers not restored';
  end if;
  if to_regprocedure('public.biteboss_store_redeem_offer_pass_v101(uuid,text,uuid)') is not null
     or to_regprocedure('public.biteboss_admin_billing_receipt_adjust_v101(uuid,date,text,text,bigint,text,integer)') is not null then
    raise exception 'FAIL RB-2: 1.0.1 functions still present';
  end if;
  if not has_function_privilege('authenticated','public.biteboss_store_redeem_offer_pass(uuid,text)','execute') then
    raise exception 'FAIL RB-3: legacy grant not restored';
  end if;
  if position('biteboss_store_redeem_offer_pass_v101' in (select prosrc from pg_proc where oid = 'public.biteboss_store_redeem_offer_pass_v850(uuid,text)'::regprocedure)) > 0 then
    raise exception 'FAIL RB-4: v850 still delegates to v101';
  end if;
  if (select count(*) from public.biteboss_billing_receipt_adjustments_v101) = 0
     or to_regclass('public.biteboss_store_detail_daily_v101') is null then
    raise exception 'FAIL RB-5: 1.0.1 data was not preserved';
  end if;
end $$;
\echo 'ROLLBACK CHECKS PASSED'
