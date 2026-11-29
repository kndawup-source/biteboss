-- BiteBoss 1.0.2 verification (read only). Expected values in comments.

-- V1. Plans moved out of the public config (expect store_plans_in_config = 0)
select (select count(*) from public.biteboss_app_config where key = 'store_plans') as store_plans_in_config,
       (select count(*) from public.biteboss_store_plans_v102) as plan_rows,
       (select count(*) from public.biteboss_store_plans_v102 where plan = 'pro' and expires_at is null) as pro_without_expiry,
       (select count(*) from public.biteboss_store_plans_legacy_v102) as legacy_backup_rows;

-- V2. Client privileges (expect all false)
select has_table_privilege('anon', 'public.biteboss_store_plans_v102', 'select') as anon_plans,
       has_table_privilege('authenticated', 'public.biteboss_store_plans_v102', 'select') as auth_plans,
       has_table_privilege('authenticated', 'public.biteboss_partner_contract_history_v102', 'select') as auth_contract_history,
       has_table_privilege('authenticated', 'public.biteboss_ad_conversion_claims_v102', 'select') as auth_claims,
       coalesce(has_function_privilege('anon', 'public.biteboss_store_public_growth_src_v102(uuid,integer)', 'execute'), false) as anon_growth_source,
       coalesce(has_function_privilege('authenticated', 'public.biteboss_store_public_growth_src_v102(uuid,integer)', 'execute'), false) as auth_growth_source;

-- V3. Public RPCs callable (expect true, true)
select has_function_privilege('anon', 'public.biteboss_store_public_growth_v63(uuid,integer)', 'execute') as anon_growth,
       has_function_privilege('anon', 'public.biteboss_public_pro_stores_v102(uuid[])', 'execute') as anon_pro_list;

-- V4. Triggers (expect 8 rows)
select tgrelid::regclass as table_name, tgname from pg_trigger
 where tgname in ('biteboss_app_config_guard_v102','biteboss_contract_history_capture_v102','biteboss_store_delete_guard_v102',
                  'biteboss_ad_attr_guard_v102','biteboss_ad_creative_events_guard_v102','biteboss_billing_month_capture_v102',
                  'biteboss_contract_history_append_only_v102','biteboss_billing_month_history_append_only_v102')
 order by 1, 2;

-- V5. Contract FK no longer cascades (expect r or a)
select confdeltype from pg_constraint
 where conrelid = 'public.biteboss_partner_contracts_v860'::regclass and confrelid = 'public.biteboss_stores'::regclass and contype = 'f';

-- V6. Retention (expect 1 job, last success within 36 hours once it has run)
select public.biteboss_retention_status_v102() as retention_status;
-- select jobid, jobname, schedule, active, command from cron.job where command ilike '%biteboss_store_detail_retention_v101%';
-- select status, start_time, end_time, return_message from cron.job_run_details
--  where jobid in (select jobid from cron.job where command ilike '%biteboss_store_detail_retention_v101%')
--  order by start_time desc limit 10;

-- V7. Ad conversion source still detected (expect biteboss_event_logs / user_id)
select source_table, user_column from public.biteboss_ad_conversion_source_v101;
