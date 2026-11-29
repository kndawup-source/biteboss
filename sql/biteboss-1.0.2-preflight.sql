-- BiteBoss 1.0.2 preflight (read only). Run before the stabilization file.

-- P1. 1.0.1 objects present (expect all true)
select to_regprocedure('public.biteboss_store_redeem_offer_pass_v101(uuid,text,uuid)') is not null as v101_redeem,
       to_regclass('public.biteboss_billing_receipt_adjustments_v101') is not null as v101_adjustments,
       to_regclass('public.biteboss_retention_runs_v101') is not null as v101_retention,
       to_regprocedure('public.biteboss_admin_config_upsert_v8217(jsonb)') is not null as config_writer;

-- P2. Store plans in the public config: what the migration will move.
--     pro_without_expiry rows stay PRO (shown later as dashboard issues);
--     invalid expiry values become "expired" (85.0 treated them as not PRO).
with v as (select to_jsonb(value) as j from public.biteboss_app_config where key = 'store_plans'),
items as (select e from v, jsonb_array_elements(case when jsonb_typeof(v.j) = 'array' then v.j else '[]'::jsonb end) e)
select (select jsonb_typeof(j) from v) as json_type,
       count(*) as entries,
       count(distinct e->>'store_id') as stores,
       count(*) filter (where e->>'plan' = 'pro') as pro,
       count(*) filter (where e->>'plan' = 'pro' and coalesce(e->>'expires_at','') = '') as pro_without_expiry,
       count(*) filter (where coalesce(e->>'store_id','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$') as invalid_store_id,
       count(*) filter (where e->>'plan' not in ('pro','partner')) as other_plan_values
  from items;

-- P3. Public growth RPC: signature, return type, argument names, grants.
--     The migration renames it to *_src_v102 and wraps it.
select p.oid::regprocedure as function, format_type(p.prorettype, null) as returns, p.proargnames, p.prosecdef,
       array(select a.grantee::regrole::text from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a where a.privilege_type = 'EXECUTE') as execute_grants
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'public' and p.proname like 'biteboss_store_public_growth%';

-- P4. Receipt references already used in more than one billing month
--     (kept as they are; new duplicates are refused after 1.0.2).
select store_id, lower(reference) as reference, array_agg(billing_month order by billing_month) as months
  from public.biteboss_billing_receipts_v880
 group by store_id, lower(reference) having count(distinct billing_month) > 1;

-- P5. Contract foreign key delete rule (c = cascade; becomes r = restrict)
select conname, confdeltype from pg_constraint
 where conrelid = 'public.biteboss_partner_contracts_v860'::regclass and contype = 'f';

-- P6. Retention jobs (expect 1 after 1.0.2: biteboss-retention-v101, 0 18 * * *)
-- select jobid, jobname, schedule, active, command from cron.job where command ilike '%retention%';

-- P7. Game event source used for ad conversions (from 1.0.1)
select source_table, user_column, detected_at from public.biteboss_ad_conversion_source_v101;
