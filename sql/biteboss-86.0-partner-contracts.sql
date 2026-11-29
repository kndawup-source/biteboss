-- Independent contract register; never changes store plans, game rules or payments.
BEGIN;
CREATE TABLE IF NOT EXISTS public.biteboss_partner_contracts_v860 (
 store_id uuid PRIMARY KEY REFERENCES public.biteboss_stores(id) ON DELETE CASCADE,
 product text NOT NULL CHECK (product IN ('partner','pro')),
 starts_on date NOT NULL,
 ends_on date NOT NULL CHECK (ends_on >= starts_on),
 monthly_krw bigint CHECK (monthly_krw BETWEEN 0 AND 1000000000),
 state text NOT NULL CHECK (state IN ('draft','signed','ended')),
 revision bigint NOT NULL DEFAULT 1 CHECK (revision > 0),
 updated_at timestamptz NOT NULL DEFAULT now(),
 updated_by uuid NOT NULL
);
ALTER TABLE public.biteboss_partner_contracts_v860 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.biteboss_partner_contracts_v860 FROM PUBLIC,anon,authenticated;
CREATE OR REPLACE FUNCTION public.biteboss_contract_admin_v860() RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog,public AS $$
DECLARE s jsonb;
BEGIN
 IF auth.uid() IS NULL THEN RETURN false; END IF;
 s := to_jsonb(public.biteboss_admin_session());
 RETURN coalesce(s->>'authenticated'='true' AND lower(s->>'role')='super_admin',false);
END $$;
REVOKE ALL ON FUNCTION public.biteboss_contract_admin_v860() FROM PUBLIC,anon,authenticated;
CREATE OR REPLACE FUNCTION public.biteboss_admin_contract_get_v860(p_store_id uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE r jsonb;
BEGIN
 IF NOT public.biteboss_contract_admin_v860() THEN RETURN jsonb_build_object('ok',false,'error','NOT_AUTHORIZED'); END IF;
 IF NOT EXISTS(SELECT 1 FROM public.biteboss_stores WHERE id=p_store_id) THEN RETURN jsonb_build_object('ok',false,'error','STORE_NOT_FOUND'); END IF;
 SELECT to_jsonb(c)-'updated_by' INTO r FROM public.biteboss_partner_contracts_v860 c WHERE store_id=p_store_id;
 RETURN jsonb_build_object('ok',true,'contract',r);
END $$;
CREATE OR REPLACE FUNCTION public.biteboss_admin_contract_save_v860(p_store_id uuid,p_product text,p_starts_on date,p_ends_on date,p_monthly_krw bigint,p_state text,p_revision bigint) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE r public.biteboss_partner_contracts_v860%ROWTYPE;
BEGIN
 IF NOT public.biteboss_contract_admin_v860() THEN RETURN jsonb_build_object('ok',false,'error','NOT_AUTHORIZED'); END IF;
 IF p_store_id IS NULL OR p_product IS NULL OR p_product NOT IN ('partner','pro') OR p_state IS NULL OR p_state NOT IN ('draft','signed','ended') OR p_starts_on IS NULL OR p_ends_on IS NULL OR p_ends_on<p_starts_on OR p_revision IS NULL OR p_revision<0 OR (p_monthly_krw IS NOT NULL AND p_monthly_krw NOT BETWEEN 0 AND 1000000000) THEN RETURN jsonb_build_object('ok',false,'error','INVALID_CONTRACT'); END IF;
 PERFORM 1 FROM public.biteboss_stores WHERE id=p_store_id AND partnership_status='partnered' FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'error','PARTNER_REQUIRED'); END IF;
 IF p_revision=0 THEN
 INSERT INTO public.biteboss_partner_contracts_v860(store_id,product,starts_on,ends_on,monthly_krw,state,updated_by) VALUES(p_store_id,p_product,p_starts_on,p_ends_on,p_monthly_krw,p_state,auth.uid()) ON CONFLICT(store_id) DO NOTHING RETURNING * INTO r;
 ELSE
 UPDATE public.biteboss_partner_contracts_v860 SET product=p_product,starts_on=p_starts_on,ends_on=p_ends_on,monthly_krw=p_monthly_krw,state=p_state,revision=revision+1,updated_at=clock_timestamp(),updated_by=auth.uid() WHERE store_id=p_store_id AND revision=p_revision RETURNING * INTO r;
 END IF;
 IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'error','REVISION_CONFLICT'); END IF;
 RETURN jsonb_build_object('ok',true,'contract',to_jsonb(r)-'updated_by');
END $$;
REVOKE ALL ON FUNCTION public.biteboss_admin_contract_get_v860(uuid),public.biteboss_admin_contract_save_v860(uuid,text,date,date,bigint,text,bigint) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.biteboss_admin_contract_get_v860(uuid),public.biteboss_admin_contract_save_v860(uuid,text,date,date,bigint,text,bigint) TO authenticated;
COMMIT;
