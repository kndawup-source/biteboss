#!/usr/bin/env bash
# Mutation checks for the 1.0.1 DB tests (MOCK schema). Each mutant weakens one
# guarantee of sql/biteboss-1.0.1-stabilization.sql; the 1.0.1 checks must fail.
# Not part of npm run test:db (each mutant rebuilds a database).
#   usage: PGHOST=... PGPORT=... PGUSER=... bash test/db/mutation-checks-1.0.1.sh
set -u
cd "$(dirname "$0")/../.."
# A database that cannot be reached is a failure, not a pass.
psql -qX -d postgres -c "select 1" > /dev/null 2>&1 || { echo "FAIL: cannot connect to PostgreSQL"; exit 2; }
MUT_SQL="$(mktemp "${TMPDIR:-/tmp}/biteboss-mut101.XXXXXX.sql")"
FAILED=0
trap 'rm -f "$MUT_SQL"' EXIT
build(){ D=$1; MIG=$2
  psql -qX -d postgres -c "drop database if exists $D" -c "create database $D" >/dev/null 2>&1
  for f in test/db/mock-supabase-schema.sql sql/biteboss-82.11-ad-creatives.sql test/db/seed-before-migration.sql sql/biteboss-82.89-stabilization.sql sql/biteboss-82.90-stabilization.sql test/db/mock-business-schema.sql sql/biteboss-82.91-ad-guards.sql sql/biteboss-84.0-store-performance.sql sql/biteboss-84.1-store-performance.sql sql/biteboss-85.0-benefit-redemption.sql sql/biteboss-86.0-partner-contracts.sql sql/biteboss-88.0-billing.sql sql/biteboss-89.0-business-dashboard.sql sql/biteboss-90.0-store-report.sql test/db/seed-business-before-1.0.1.sql $MIG; do psql -qX -v ON_ERROR_STOP=1 -d $D -f $f >/dev/null 2>&1 || { echo "build fail $f"; return 1; }; done; }
mut(){ name=$1; expr=$2; mode=$3
  python3 - "$expr" "$MUT_SQL" <<'PY'
import sys
a,b=sys.argv[1].split('|||')
s=open('sql/biteboss-1.0.1-stabilization.sql',encoding='utf-8').read()
assert s.count(a)>=1, a[:60]
open(sys.argv[2],'w',encoding='utf-8').write(s.replace(a,b))
PY
  if ! build mutdb "$MUT_SQL"; then echo "$name -> BUILD FAILED"; FAILED=1; return; fi
  if [ "$mode" = serial ]; then r=$(psql -qX -v ON_ERROR_STOP=1 -d mutdb -f test/db/migration-checks-1.0.1.sql 2>&1 | grep -m1 -E "FAIL|ERROR" | cut -c1-150)
  else r=$(bash test/db/concurrency-checks-1.0.1.sh mutdb 1 2>&1 | grep -m1 -E "FAIL|ERROR" | cut -c1-150); fi
  echo "$name -> ${r:-NOT DETECTED}"; [ -n "$r" ] || FAILED=1
}
mut "no subtransaction for legacy" "  exception when others then
    v_failed := true;
  end;|||  end;" serial
mut "replay ignores request id" "if v_request is not null and v_request_hash = v_request then|||if true then" serial
mut "no prior-contact check" "    if not public.biteboss_ad_prior_contact_v101(v_uid, v_actor, new.campaign_id::text, new.store_id::text) then
      return null;
    end if;|||" serial
mut "no retention snapshot" "    on conflict (store_id, month) do nothing
    returning 1|||    and false
    on conflict (store_id, month) do nothing
    returning 1" serial
mut "old 64-char key rule" "p_key is not null and length(p_key) <= 200|||p_key is not null and length(p_key) <= 64" serial
mut "adjust without row lock" "   for update;
  if not found then
    return jsonb_build_object('ok',false,'error','RECEIPT_NOT_FOUND');|||;
  if not found then
    return jsonb_build_object('ok',false,'error','RECEIPT_NOT_FOUND');" race
mut "guest counted as member" "values (p_store_id, v_day, case when v_anon then 0 else 1 end, case when v_anon then 1 else 0 end)|||values (p_store_id, v_day, 1, 0)" serial
mut "creative: no prior-contact check" "    if not public.biteboss_ad_prior_contact_v101(v_uid, null, new.campaign_id, new.store_id) then
      return null;
    end if;|||" serial
mut "attempt not counted" "  insert into public.biteboss_benefit_attempts_v850 as a (store_id, bucket_start, attempts)
  values (p_store_id, v_bucket, 1)
  on conflict (store_id, bucket_start) do update set attempts = a.attempts + 1
   where a.attempts < 120
  returning attempts into v_attempts;|||  v_attempts := 1;" serial
psql -qX -d postgres -c "drop database if exists mutdb" >/dev/null 2>&1
exit $FAILED
