#!/usr/bin/env bash
# Mutation checks for the 1.0.2 DB tests (MOCK schema). Each mutant weakens one
# guarantee of sql/biteboss-1.0.2-stabilization.sql; the 1.0.2 checks must fail.
# Not part of npm run test:db (each mutant rebuilds a database).
#   usage: PGHOST=... PGPORT=... PGUSER=... bash test/db/mutation-checks-1.0.2.sh
set -u
cd "$(dirname "$0")/../.."
# A database that cannot be reached is a failure, not a pass.
psql -qX -d postgres -c "select 1" > /dev/null 2>&1 || { echo "FAIL: cannot connect to PostgreSQL"; exit 2; }
MUT_SQL="$(mktemp "${TMPDIR:-/tmp}/biteboss-mut102.XXXXXX.sql")"
FAILED=0
trap 'rm -f "$MUT_SQL"' EXIT
build(){ D=$1; MIG=$2
  psql -qX -d postgres -c "drop database if exists $D" -c "create database $D" >/dev/null 2>&1
  for f in test/db/mock-supabase-schema.sql sql/biteboss-82.11-ad-creatives.sql test/db/seed-before-migration.sql sql/biteboss-82.89-stabilization.sql sql/biteboss-82.90-stabilization.sql test/db/mock-business-schema.sql sql/biteboss-82.91-ad-guards.sql sql/biteboss-84.0-store-performance.sql sql/biteboss-84.1-store-performance.sql sql/biteboss-85.0-benefit-redemption.sql sql/biteboss-86.0-partner-contracts.sql sql/biteboss-88.0-billing.sql sql/biteboss-89.0-business-dashboard.sql sql/biteboss-90.0-store-report.sql test/db/seed-business-before-1.0.1.sql sql/biteboss-1.0.1-stabilization.sql test/db/snapshot-before-1.0.2.sql $MIG; do psql -qX -v ON_ERROR_STOP=1 -d $D -f $f >/dev/null 2>&1 || { echo "build fail $f"; return 1; }; done; }
mut(){ name=$1; expr=$2; mode=$3
  python3 - "$expr" "$MUT_SQL" <<'PY'
import sys
s=open('sql/biteboss-1.0.2-stabilization.sql',encoding='utf-8').read()
for part in sys.argv[1].split('@@@'):
    a,b=part.split('|||')
    assert s.count(a)>=1, a[:60]
    s=s.replace(a,b)
open(sys.argv[2],'w',encoding='utf-8').write(s)
PY
  if ! build mutdb "$MUT_SQL"; then echo "$name -> BUILD FAILED"; FAILED=1; return; fi
  if [ "$mode" = serial ]; then r=$(psql -qX -v ON_ERROR_STOP=1 -d mutdb -f test/db/migration-checks-1.0.2.sql 2>&1 | grep -m1 -E "FAIL|ERROR" | cut -c1-150)
  else r=$(bash test/db/concurrency-checks-1.0.2.sh mutdb 1 2>&1 | grep -m1 -E "FAIL|ERROR" | cut -c1-150); fi
  echo "$name -> ${r:-NOT DETECTED}"; [ -n "$r" ] || FAILED=1
}
mut "plan ignores expiry" "       where p.store_id = p_store_id and p.plan = 'pro'
         and (p.expires_at is null or p.expires_at > clock_timestamp())|||       where p.store_id = p_store_id and p.plan = 'pro'" serial
mut "PRO metrics without plan check" "  if public.biteboss_store_plan_active_v102(p_store_id) <> 'pro' then
    return jsonb_build_object('ok',false,'error','PRO_REQUIRED');
  end if;
  if to_regprocedure|||  if to_regprocedure" serial
mut "public growth keeps account counts" "- array['unique_visitors','repeat_visitors'|||- array['x_unique','x_repeat'" serial
mut "plan save without revision check" "    if r.revision <> p_revision then|||    if false then" serial
mut "plan save race (no locks)" "  select * into r from public.biteboss_store_plans_v102 where store_id = p_store_id for update;|||  select * into r from public.biteboss_store_plans_v102 where store_id = p_store_id;@@@  perform 1 from public.biteboss_stores where id = p_store_id for update;
  if not found then return jsonb_build_object('ok',false,'error','STORE_NOT_FOUND'); end if;|||  perform 1 from public.biteboss_stores where id = p_store_id;
  if not found then return jsonb_build_object('ok',false,'error','STORE_NOT_FOUND'); end if;" race
mut "store delete guard off" "  if cardinality(v_reasons) > 0 then|||  if false then" serial
mut "contact after the game event" "v_contact := public.biteboss_ad_contact_before_v102(p_uid, p_actor, p_campaign, p_store, ev.event_at);|||v_contact := public.biteboss_ad_contact_before_v102(p_uid, p_actor, p_campaign, p_store, clock_timestamp());" serial
mut "no conversion window" "                and c.claimed_at > clock_timestamp() - interval '7 days') then|||                and false) then" serial
mut "conversion without locks" "  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('biteboss:ad-attr-actor:' || v_actor::text, 0));
  new.actor_user_id := v_actor;|||  new.actor_user_id := v_actor;@@@  perform pg_advisory_xact_lock(hashtextextended(
    'biteboss:ad-conv-v102:'|||  perform (hashtextextended(
    'biteboss:ad-conv-v102:'" race
mut "reference reused across months" "  if v_other is not null then|||  if false then" serial
mut "receipt needs partnered store" "  perform 1 from public.biteboss_billing_months_v880 where store_id = p_store_id and billing_month = p_month for update;
  if not found then return jsonb_build_object('ok',false,'error','BILL_REQUIRED'); end if;
  select billing_month|||  perform 1 from public.biteboss_billing_months_v880 m join public.biteboss_stores s on s.id = m.store_id where m.store_id = p_store_id and m.billing_month = p_month and s.partnership_status = 'partnered' for update;
  if not found then return jsonb_build_object('ok',false,'error','BILL_REQUIRED'); end if;
  select billing_month" serial
mut "config CAS without compare" "    if r ? 'expected' and v_current is distinct from|||    if false and v_current is distinct from" serial
mut "contract history without reason" "          nullif(current_setting('biteboss.change_reason', true), ''), 'save', new.updated_by, clock_timestamp());
  return null;
end;
\$\$;
revoke all on function public.biteboss_contract_history_capture_v102|||          null, 'save', new.updated_by, clock_timestamp());
  return null;
end;
\$\$;
revoke all on function public.biteboss_contract_history_capture_v102" serial
mut "retention failure hidden" "                       order by d.start_time desc nulls last limit 1) x|||                       and d.status <> 'failed' order by d.start_time desc nulls last limit 1) x" serial
psql -qX -d postgres -c "drop database if exists mutdb" >/dev/null 2>&1
exit $FAILED
