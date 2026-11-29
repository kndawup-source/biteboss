-- BiteBoss 1.0.1 verification (read only). Run after the migration.
-- Expected values are written above each query.

-- V1. New functions exist and are exposed only as intended.
--     Expect: anon_execute true only for biteboss_store_slugs_v101 (public
--     /discover); authenticated_execute true only for redeem_v101,
--     redeem_v850, adjust_v101, slugs_v101 and track_v840.
select p.oid::regprocedure as function_name, p.prosecdef as security_definer,
       has_function_privilege('anon', p.oid, 'execute') as anon_execute,
       has_function_privilege('authenticated', p.oid, 'execute') as authenticated_execute
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'public' and (p.proname like '%\_v101' escape '\' or p.proname in
   ('biteboss_store_redeem_offer_pass','biteboss_store_redeem_offer_pass_v850','biteboss_track_store_detail_v840'))
 order by 1;

-- V2. Legacy redeem RPC closed. Expect: false / false.
select has_function_privilege('authenticated','public.biteboss_store_redeem_offer_pass(uuid,text)','execute') as legacy_authenticated_execute,
       has_function_privilege('anon','public.biteboss_store_redeem_offer_pass(uuid,text)','execute') as legacy_anon_execute;

-- V3. Ad guard triggers swapped. Expect exactly the three *_v101 triggers enabled.
select c.relname as table_name, t.tgname, t.tgenabled
  from pg_trigger t join pg_class c on c.oid = t.tgrelid
 where not t.tgisinternal and c.relname in ('biteboss_ad_events','biteboss_ad_attribution_events','biteboss_ad_creative_events')
 order by 1, 2;

-- V4. Conversion verification source. Expect source_table = biteboss_event_logs.
--     NULL means every visit/capture conversion is rejected (fail closed).
select source_table, user_column, detected_at from public.biteboss_ad_conversion_source_v101;
select conversion_type, source_event_type, enabled from public.biteboss_ad_conversion_rules_v101 order by 1, 2;

-- V5. Billing ledger is append-only. Expect 4 triggers.
select c.relname, t.tgname from pg_trigger t join pg_class c on c.oid = t.tgrelid
 where not t.tgisinternal and t.tgname like 'biteboss_billing_%_v101' order by 1, 2;

-- V6. Retention job is scheduled and has run. Expect one cron job and a run
--     within the last 2 days (after the first scheduled run).
select exists (select 1 from pg_extension where extname = 'pg_cron') as pg_cron_installed;
select ran_at, cutoff_day, deleted_detail_rows, snapshotted_months
  from public.biteboss_retention_runs_v101 order by ran_at desc limit 5;
select (select max(ran_at) from public.biteboss_retention_runs_v101) > now() - interval '2 days' as ran_recently,
       (select min(observed_day) from public.biteboss_store_detail_days_v840)
         >= (now() at time zone 'Asia/Seoul')::date - (public.biteboss_store_detail_retention_days_v101() - 1) as raw_within_retention;
-- (pg_cron only) select jobname, schedule, active from cron.job where command ilike '%biteboss_store_detail_retention_v101%';  -- expect exactly 1 row

-- V7. Member/guest backfill. Expect unknown_rows = 0 when auth.users.is_anonymous exists.
select count(*) filter (where is_anonymous is false) as member_rows,
       count(*) filter (where is_anonymous is true) as guest_rows,
       count(*) filter (where is_anonymous is null) as unknown_rows
  from public.biteboss_store_detail_days_v840;

-- V8. Daily aggregate matches raw rows inside the retention window. Expect 0 rows.
select d.store_id, d.observed_day
  from public.biteboss_store_detail_daily_v101 d
  left join (
    select store_id, observed_day, count(*) filter (where is_anonymous is false) as m, count(*) filter (where is_anonymous is not false) as g
      from public.biteboss_store_detail_days_v840 group by 1, 2
  ) r using (store_id, observed_day)
 where d.observed_day >= (now() at time zone 'Asia/Seoul')::date - 179
   and (coalesce(r.m, 0) > d.member_account_days or coalesce(r.g, 0) > d.anonymous_account_days);

-- V9. New tables are not reachable by app roles. Expect all false.
select c.relname, c.relrowsecurity,
       has_table_privilege('anon', c.oid, 'select,insert,update,delete') as anon_access,
       has_table_privilege('authenticated', c.oid, 'select,insert,update,delete') as authenticated_access
  from pg_class c join pg_namespace n on n.oid = c.relnamespace
 where n.nspname = 'public' and c.relname like 'biteboss\_%\_v101' escape '\'
 order by 1;
