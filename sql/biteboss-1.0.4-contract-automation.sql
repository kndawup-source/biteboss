-- Apply after v1.0.3. Existing contracts are not opted in until explicitly saved.
BEGIN;
CREATE TABLE IF NOT EXISTS public.biteboss_contract_auto_v104 (
 store_id uuid PRIMARY KEY REFERENCES public.biteboss_partner_contracts_v860(store_id) ON DELETE CASCADE,
 enabled_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
ALTER TABLE public.biteboss_contract_auto_v104 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.biteboss_contract_auto_v104 FROM PUBLIC,anon,authenticated;
-- Contract entitlement is independent from manually granted PRO, and evaluated in KST.
CREATE OR REPLACE FUNCTION public.biteboss_store_plan_active_v102(p_store_id uuid)
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT CASE WHEN EXISTS (SELECT 1 FROM public.biteboss_stores s WHERE s.id=p_store_id
 AND s.status='active' AND s.partnership_status='partnered' AND (
 EXISTS (SELECT 1 FROM public.biteboss_store_plans_v102 p WHERE p.store_id=s.id AND p.plan='pro' AND (p.expires_at IS NULL OR p.expires_at>statement_timestamp()))
 OR EXISTS (SELECT 1 FROM public.biteboss_partner_contracts_v860 c JOIN public.biteboss_contract_auto_v104 a USING(store_id)
 WHERE c.store_id=s.id AND c.product='pro' AND c.state='signed' AND (statement_timestamp() AT TIME ZONE 'Asia/Seoul')::date BETWEEN c.starts_on AND c.ends_on)))
 THEN 'pro' ELSE 'partner' END;
$$;
CREATE OR REPLACE FUNCTION public.biteboss_public_pro_stores_v102(p_store_ids uuid[])
RETURNS TABLE(store_id uuid) LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT s.id FROM public.biteboss_stores s WHERE s.id=ANY(coalesce(p_store_ids[1:300],'{}'::uuid[])) AND public.biteboss_store_plan_active_v102(s.id)='pro';
$$;
-- Only current full calendar month, never retroactive or partial-month billing.
-- The existing ledger PK prevents duplicates; existing bills/receipts are never updated.
CREATE OR REPLACE FUNCTION public.biteboss_contract_bill_v104(p_store_id uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE c public.biteboss_partner_contracts_v860%ROWTYPE; m date := date_trunc('month',clock_timestamp() AT TIME ZONE 'Asia/Seoul')::date; previous_reason text; inserted boolean;
BEGIN
 PERFORM 1 FROM public.biteboss_stores WHERE id=p_store_id AND status='active' AND partnership_status='partnered' FOR UPDATE;
 IF NOT FOUND THEN RETURN false; END IF;
 SELECT x.* INTO c FROM public.biteboss_partner_contracts_v860 x JOIN public.biteboss_contract_auto_v104 a USING(store_id) WHERE x.store_id=p_store_id FOR UPDATE OF x;
 IF NOT FOUND OR c.state<>'signed' OR coalesce(c.monthly_krw,0)<=0 OR c.starts_on>m OR c.ends_on<(m+interval '1 month - 1 day')::date OR m NOT BETWEEN date '2000-01-01' AND date '2100-12-01' THEN RETURN false; END IF;
 previous_reason:=current_setting('biteboss.change_reason',true);
 PERFORM set_config('biteboss.change_reason','계약 자동 청구 · revision '||c.revision,true);
 INSERT INTO public.biteboss_billing_months_v880(store_id,billing_month,billed_krw,updated_by) VALUES(c.store_id,m,c.monthly_krw,c.updated_by) ON CONFLICT(store_id,billing_month) DO NOTHING;
 inserted:=FOUND;
 PERFORM set_config('biteboss.change_reason',coalesce(previous_reason,''),true);
 RETURN inserted;
END $$;
CREATE OR REPLACE FUNCTION public.biteboss_contract_billing_run_v104()
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE sid uuid; n integer:=0;
BEGIN
 FOR sid IN SELECT store_id FROM public.biteboss_contract_auto_v104 ORDER BY store_id LOOP
 IF public.biteboss_contract_bill_v104(sid) THEN n:=n+1; END IF;
 END LOOP;
 RETURN n;
END $$;
-- New endpoint: explicit opt-in via the updated admin screen. Old endpoint remains compatible.
CREATE OR REPLACE FUNCTION public.biteboss_admin_contract_save_v104(p_store_id uuid,p_product text,p_starts_on date,p_ends_on date,p_monthly_krw bigint,p_state text,p_revision bigint,p_reason text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE v jsonb; b boolean;
BEGIN
 IF NOT public.biteboss_super_admin_v102() THEN RETURN jsonb_build_object('ok',false,'error','NOT_AUTHORIZED'); END IF;
 v:=public.biteboss_admin_contract_save_v102(p_store_id,p_product,p_starts_on,p_ends_on,p_monthly_krw,p_state,p_revision,p_reason);
 IF coalesce(v->>'ok','false')<>'true' THEN RETURN v; END IF;
 INSERT INTO public.biteboss_contract_auto_v104(store_id) VALUES(p_store_id) ON CONFLICT DO NOTHING;
 b:=public.biteboss_contract_bill_v104(p_store_id);
 RETURN v||jsonb_build_object('automation',true,'bill_created',b,'effective',public.biteboss_store_plan_active_v102(p_store_id));
END $$;
REVOKE ALL ON FUNCTION public.biteboss_contract_bill_v104(uuid),public.biteboss_contract_billing_run_v104(),public.biteboss_store_plan_active_v102(uuid),public.biteboss_admin_contract_save_v104(uuid,text,date,date,bigint,text,bigint,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.biteboss_contract_billing_run_v104() TO service_role;
GRANT EXECUTE ON FUNCTION public.biteboss_admin_contract_save_v104(uuid,text,date,date,bigint,text,bigint,text) TO authenticated;
REVOKE ALL ON FUNCTION public.biteboss_public_pro_stores_v102(uuid[]) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.biteboss_public_pro_stores_v102(uuid[]) TO anon,authenticated;

-- Display the effective entitlement including contract-only stores. Manual plan
-- revisions remain independent: the admin editor continues to edit only manual grants.
CREATE OR REPLACE FUNCTION public.biteboss_store_plan_v102(p_store_id uuid)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE r public.biteboss_store_plans_v102%ROWTYPE; c public.biteboss_partner_contracts_v860%ROWTYPE; effective text; manual_active boolean; contract_active boolean; expiry timestamptz; started timestamptz;
BEGIN
 IF NOT public.biteboss_benefit_store_allowed_v850(p_store_id) THEN RETURN jsonb_build_object('ok',false,'error','NOT_AUTHORIZED'); END IF;
 SELECT * INTO r FROM public.biteboss_store_plans_v102 WHERE store_id=p_store_id;
 SELECT x.* INTO c FROM public.biteboss_partner_contracts_v860 x JOIN public.biteboss_contract_auto_v104 a USING(store_id) WHERE x.store_id=p_store_id;
 effective:=public.biteboss_store_plan_active_v102(p_store_id);
 manual_active:=coalesce(r.plan='pro' AND (r.expires_at IS NULL OR r.expires_at>statement_timestamp()),false);
 contract_active:=coalesce(c.product='pro' AND c.state='signed' AND (statement_timestamp() AT TIME ZONE 'Asia/Seoul')::date BETWEEN c.starts_on AND c.ends_on,false);
 IF effective='pro' THEN
  IF manual_active THEN started:=r.started_at; expiry:=r.expires_at; END IF;
  IF contract_active THEN
   started:=least(started,c.starts_on::timestamp AT TIME ZONE 'Asia/Seoul');
   IF NOT manual_active OR expiry IS NOT NULL THEN expiry:=greatest(expiry,(c.ends_on+1)::timestamp AT TIME ZONE 'Asia/Seoul'); END IF;
  END IF;
 END IF;
 RETURN jsonb_build_object('ok',true,'plan',effective,'started_at',started,'expires_at',expiry,'contract_active',effective='pro' AND contract_active,'manual_active',effective='pro' AND manual_active);
END $$;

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
      from (select store_id,plan,started_at,expires_at,revision from public.biteboss_store_plans_v102
      union all select a.store_id,'partner',null::timestamptz,null::timestamptz,0::bigint from public.biteboss_contract_auto_v104 a
      where not exists(select 1 from public.biteboss_store_plans_v102 p where p.store_id=a.store_id)) p), '[]'::jsonb));
end;
$$;
revoke all on function public.biteboss_admin_store_plans_v102() from public, anon, authenticated;
grant execute on function public.biteboss_admin_store_plans_v102() to authenticated;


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
      from (select store_id,plan,expires_at from public.biteboss_store_plans_v102
        union all select a.store_id,'partner',null::timestamptz from public.biteboss_contract_auto_v104 a
        where not exists(select 1 from public.biteboss_store_plans_v102 p where p.store_id=a.store_id)) p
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
                'pro_active', (select count(*) from public.biteboss_stores s where public.biteboss_store_plan_active_v102(s.id)='pro'),
                'pro_rows', count(*) filter (where plan = 'pro'))
                from public.biteboss_store_plans_v102));
end;
$$;
revoke all on function public.biteboss_admin_business_dashboard_v102(date) from public, anon, authenticated;
grant execute on function public.biteboss_admin_business_dashboard_v102(date) to authenticated;


-- pg_cron is already installed in the reported deployment; fail atomically if unavailable.
SELECT cron.schedule('biteboss-contract-billing-v104','10 15 * * *','SELECT public.biteboss_contract_billing_run_v104();');
NOTIFY pgrst, 'reload schema';
COMMIT;
