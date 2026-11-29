-- BiteBoss 1.0.1 preflight (read only). Run before the migration.

-- P1. Who still calls the legacy redeem RPC directly?
--     Expect: only biteboss_store_redeem_offer_pass_v850 (SECURITY DEFINER).
--     Any SECURITY INVOKER row here keeps the legacy grant (migration warns).
select p.oid::regprocedure as function_name, p.prosecdef as security_definer
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'public' and p.prosrc ilike '%biteboss_store_redeem_offer_pass(%'
   and p.proname <> 'biteboss_store_redeem_offer_pass'
 order by 1;
select has_function_privilege('authenticated','public.biteboss_store_redeem_offer_pass(uuid,text)','execute') as legacy_authenticated_execute,
       has_function_privilege('anon','public.biteboss_store_redeem_offer_pass(uuid,text)','execute') as legacy_anon_execute;

-- P2. Conversion verification source: biteboss_event_logs must have a uuid
--     user column and the event types used by real visits / captures.
select column_name, data_type from information_schema.columns
 where table_schema = 'public' and table_name = 'biteboss_event_logs' order by ordinal_position;
select event_type, count(*) as last_30_days
  from public.biteboss_event_logs where created_at > now() - interval '30 days'
 group by 1 order by 2 desc;

-- P3. Session-key formats actually stored (82.91 dropped keys > 64 chars).
select 'ad_events' as source, event_type, count(*) filter (where length(session_key) > 64) as over_64, count(*) as total
  from public.biteboss_ad_events where created_at > now() - interval '14 days' group by 1, 2
union all
select 'attribution', event_type, count(*) filter (where length(session_key) > 64), count(*)
  from public.biteboss_ad_attribution_events where created_at > now() - interval '14 days' group by 1, 2
order by 1, 2;

-- P4. Retention prerequisites.
select exists (select 1 from pg_extension where extname = 'pg_cron') as pg_cron_installed,
       exists (select 1 from information_schema.columns where table_schema = 'auth' and table_name = 'users' and column_name = 'is_anonymous') as users_have_is_anonymous,
       (select min(observed_day) from public.biteboss_store_detail_days_v840) as oldest_detail_day,
       (select count(*) from public.biteboss_store_detail_days_v840) as detail_rows;

-- P5. Billing ledger size (originals are made append-only by 1.0.1).
select count(*) as receipts, count(distinct (store_id, billing_month)) as bill_months from public.biteboss_billing_receipts_v880;
