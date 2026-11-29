-- Apply only after preflight review and backup. Atomic: mismatch aborts all changes.
-- Existing core functions are patched by exact body anchors, not replaced from guesses.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '90s';
SET LOCAL search_path = pg_catalog, public;

DO $guard$
DECLARE t record; c record; n_required integer; v_service_allowed boolean;
BEGIN
  IF to_regprocedure('public.biteboss_claim_push_batch_v627(integer)') IS NULL
    OR to_regprocedure('public.biteboss_claim_store_core(uuid,uuid,double precision,double precision,double precision,text)') IS NULL
    OR to_regprocedure('public.biteboss_claim_store_v8129_base(text,double precision,double precision,double precision)') IS NULL
    OR to_regprocedure('public.biteboss_touch_store_visit(uuid,uuid)') IS NULL
    OR to_regprocedure('public.biteboss_claim_store(text,double precision,double precision,double precision)') IS NULL
    OR to_regprocedure('public.biteboss_player_login(text,text)') IS NULL
    OR to_regprocedure('public.biteboss_store_login(text,text)') IS NULL
    OR to_regprocedure('public.biteboss_delete_my_account_v625(text)') IS NULL THEN
    RAISE EXCEPTION 'REQUIRED_OPERATING_RPC_MISSING';
  END IF;
  SELECT count(DISTINCT proname) INTO n_required FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
  WHERE n.nspname='public' AND p.prokind='f' AND proname IN ('biteboss_award_xp','biteboss_record_battle_result_v8129');
  IF n_required<>2 THEN RAISE EXCEPTION 'INTERNAL_GAME_HELPER_MISSING'; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid='public.biteboss_admin_accounts'::regclass
                 AND attname='failed_attempts' AND NOT attisdropped AND atttypid IN ('int2'::regtype,'int4'::regtype,'int8'::regtype)) THEN
    RAISE EXCEPTION 'ADMIN_FAILED_ATTEMPTS_COLUMN_NOT_CONFIRMED';
  END IF;
  FOR t IN SELECT p.oid,p.proname,p.oid::regprocedure AS sig FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
    WHERE n.nspname='public' AND p.prokind='f' AND p.proname IN ('biteboss_claim_push_batch_v627','biteboss_claim_store_core',
      'biteboss_claim_store_v8129_base','biteboss_touch_store_visit','biteboss_award_xp','biteboss_record_battle_result_v8129')
  LOOP
    -- Revoke only known internal helper names. No blanket revoke across shared DB.
    v_service_allowed := has_function_privilege('service_role',t.oid,'EXECUTE');
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', t.sig);
    IF v_service_allowed OR t.proname='biteboss_claim_push_batch_v627' THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role',t.sig);
    END IF;
    IF has_function_privilege('anon',t.oid,'EXECUTE') OR has_function_privilege('authenticated',t.oid,'EXECUTE') THEN
      RAISE EXCEPTION 'INHERITED_EXECUTE_REMAINS: %',t.sig;
    END IF;
  END LOOP;
  -- Check after all revocations, so private invoker helpers are not mistaken
  -- for externally callable wrappers during this same transaction.
  FOR t IN SELECT p.oid,p.proname,p.oid::regprocedure AS sig FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
    WHERE n.nspname='public' AND p.prokind='f' AND p.proname IN ('biteboss_claim_push_batch_v627','biteboss_claim_store_core',
      'biteboss_claim_store_v8129_base','biteboss_touch_store_visit','biteboss_award_xp','biteboss_record_battle_result_v8129')
  LOOP
    -- Text/dependency scan is conservative; dynamic or external callers still require review.
    FOR c IN SELECT p.oid,p.prosecdef,p.proowner,p.oid::regprocedure AS sig
      FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
      WHERE p.oid<>t.oid AND p.prokind='f' AND n.nspname NOT IN ('pg_catalog','information_schema')
        AND (strpos(lower(p.prosrc),lower(t.proname))>0 OR EXISTS (
          SELECT 1 FROM pg_depend d WHERE d.classid='pg_proc'::regclass AND d.objid=p.oid
            AND d.refclassid='pg_proc'::regclass AND d.refobjid=t.oid))
    LOOP
      IF c.prosecdef THEN
        IF NOT has_function_privilege(c.proowner,t.oid,'EXECUTE') THEN
          RAISE EXCEPTION 'DEFINER_CALLER_WOULD_BREAK: % -> %',c.sig,t.sig;
        END IF;
      ELSIF has_function_privilege('anon',c.oid,'EXECUTE') OR has_function_privilege('authenticated',c.oid,'EXECUTE')
        OR EXISTS (SELECT 1 FROM pg_trigger tr WHERE tr.tgfoid=c.oid AND NOT tr.tgisinternal AND tr.tgenabled<>'D'
          AND (has_table_privilege('authenticated',tr.tgrelid,'INSERT,UPDATE,DELETE') OR has_table_privilege('anon',tr.tgrelid,'INSERT,UPDATE,DELETE'))) THEN
        RAISE EXCEPTION 'INVOKER_CALLER_REVIEW_REQUIRED: % -> %',c.sig,t.sig;
      END IF;
    END LOOP;
  END LOOP;
END; $guard$;

-- Preserve exact production function metadata; each anchor must match once.
DO $patch$
DECLARE d text; old_part text; new_part text; f regprocedure;
BEGIN
  f := 'public.biteboss_claim_store_core(uuid,uuid,double precision,double precision,double precision,text)'::regprocedure;
  d := pg_get_functiondef(f);
  old_part := $old$  if p_lat is null or p_lng is null then raise exception 'LOCATION_REQUIRED'; end if;$old$;
  new_part := old_part || $new$
  -- BB103_LOCATION_GUARD: finite coordinate ranges; missing accuracy remains compatible.
  if not (p_lat between -90.0 and 90.0 and p_lng between -180.0 and 180.0) then
    raise exception 'LOCATION_REQUIRED';
  end if;
  if p_accuracy_m is not null and not (p_accuracy_m >= 0 and p_accuracy_m < 'Infinity'::double precision) then
    raise exception 'LOCATION_ACCURACY_LOW';
  end if;
  if lower(coalesce(p_method,'gps')) = 'qr' then
    if v_store.partnership_status is distinct from 'partnered' then raise exception 'PARTNER_ONLY_QR'; end if;
    if not exists (select 1 from public.biteboss_qr_codes q where q.id=p_qr_code_id
       and q.store_id=v_store.id and q.is_active=true and (q.expires_at is null or q.expires_at>now())) then
      raise exception 'INVALID_QR';
    end if;
  end if;$new$;
  IF strpos(d,'BB103_LOCATION_GUARD')=0 THEN
    IF (length(d)-length(replace(d,old_part,'')))/length(old_part)<>1 THEN RAISE EXCEPTION 'CORE_LOCATION_ANCHOR_MISMATCH'; END IF;
    EXECUTE replace(d,old_part,new_part);
  ELSIF strpos(d,new_part)=0 THEN RAISE EXCEPTION 'CORE_LOCATION_PATCH_CHANGED'; END IF;

  f := 'public.biteboss_player_login(text,text)'::regprocedure;
  d := pg_get_functiondef(f);
  old_part := $old$  if v_admin.pin_hash <> extensions.crypt(p_pin, v_admin.pin_hash) then
    return jsonb_build_object('ok', false, 'error', 'INVALID_CREDENTIALS');
  end if;$old$;
  new_part := $new$  -- BB103_ADMIN_PIN_GUARD: the existing SELECT FOR UPDATE serializes attempts.
  if v_admin.pin_hash is null or extensions.crypt(p_pin, v_admin.pin_hash) is distinct from v_admin.pin_hash then
    v_failed := coalesce(v_admin.failed_attempts,0) + 1;
    update public.biteboss_admin_accounts
       set failed_attempts = case when v_failed >= 5 then 0 else v_failed end,
           locked_until = case when v_failed >= 5 then now() + interval '15 minutes' else null end
     where id = v_admin.id;
    return jsonb_build_object('ok',false,'error',case when v_failed>=5 then 'LOCKED' else 'INVALID_CREDENTIALS' end);
  end if;
  update public.biteboss_admin_accounts set failed_attempts=0, locked_until=null where id=v_admin.id;$new$;
  IF strpos(d,'BB103_ADMIN_PIN_GUARD')=0 THEN
    IF (length(d)-length(replace(d,old_part,'')))/length(old_part)<>1 THEN RAISE EXCEPTION 'ADMIN_LOGIN_ANCHOR_MISMATCH'; END IF;
    d := replace(d,old_part,new_part);
  ELSIF strpos(d,new_part)=0 THEN RAISE EXCEPTION 'ADMIN_LOGIN_PATCH_CHANGED'; END IF;
  old_part := 'if v_member.pin_hash <> extensions.crypt(p_pin, v_member.pin_hash) then';
  new_part := 'if v_member.pin_hash is null or extensions.crypt(p_pin, v_member.pin_hash) is distinct from v_member.pin_hash then';
  IF strpos(d,new_part)=0 THEN
    IF (length(d)-length(replace(d,old_part,'')))/length(old_part)<>1 THEN RAISE EXCEPTION 'MEMBER_PIN_ANCHOR_MISMATCH'; END IF;
    d := replace(d,old_part,new_part);
  END IF;
  EXECUTE d;

  f := 'public.biteboss_store_login(text,text)'::regprocedure;
  d := pg_get_functiondef(f);
  old_part := 'if v_account.pin_hash <> crypt(p_pin, v_account.pin_hash) then';
  new_part := 'if v_account.pin_hash is null or crypt(p_pin, v_account.pin_hash) is distinct from v_account.pin_hash then';
  IF strpos(d,new_part)=0 THEN
    IF (length(d)-length(replace(d,old_part,'')))/length(old_part)<>1 THEN RAISE EXCEPTION 'STORE_PIN_ANCHOR_MISMATCH'; END IF;
    EXECUTE replace(d,old_part,new_part);
  END IF;

  f := 'public.biteboss_delete_my_account_v625(text)'::regprocedure;
  d := pg_get_functiondef(f);
  old_part := 'or crypt(p_pin,v_pin_hash) <> v_pin_hash then';
  new_part := 'or v_pin_hash is null or crypt(p_pin,v_pin_hash) is distinct from v_pin_hash then';
  IF strpos(d,new_part)=0 THEN
    IF (length(d)-length(replace(d,old_part,'')))/length(old_part)<>1 THEN RAISE EXCEPTION 'DELETE_PIN_ANCHOR_MISMATCH'; END IF;
    EXECUTE replace(d,old_part,new_part);
  END IF;
END; $patch$;

-- Actual QR/core function logs these events. Do not backfill or rewrite history.
-- Preserve any operator-disabled rule on repeat application.
INSERT INTO public.biteboss_ad_conversion_rules_v101(conversion_type,source_event_type,enabled)
VALUES ('capture','boss_won',true),('visit','boss_won',true),('visit','became_crew',true)
ON CONFLICT (conversion_type,source_event_type) DO NOTHING;

NOTIFY pgrst, 'reload schema';
COMMIT;
