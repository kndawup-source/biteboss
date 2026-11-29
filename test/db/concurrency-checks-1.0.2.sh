#!/usr/bin/env bash
# Concurrency checks for sql/biteboss-1.0.2-stabilization.sql (MOCK schema).
# Workers are released together through an advisory-lock barrier.
#   usage: concurrency-checks-1.0.2.sh <database> [rounds]
set -euo pipefail
DB="$1"
ROUNDS="${2:-3}"
S5='55555555-5555-5555-5555-555555555555'
ADMIN='00000000-0000-0000-0000-00000000a0a0'
STAFF='00000000-0000-0000-0000-0000000000a1'
BARRIER=8291002
WORK="$(mktemp -d "${TMPDIR:-/tmp}/biteboss-race102.XXXXXX")"
trap 'rm -rf "$WORK"' EXIT

q(){ psql -X -qAt -v ON_ERROR_STOP=1 -d "$DB" -c "$1"; }
fail(){ echo "FAIL $1"; exit 1; }

# race N SQL LABEL : runs N workers ({i} = worker number); stdout -> $WORK/out_i
race(){
  local n="$1" sql="$2" label="$3"
  rm -f "$WORK"/out_* "$WORK"/err_*
  psql -X -qAt -d "$DB" -c "
    select pg_advisory_lock(${BARRIER});
    do \$\$ declare t timestamptz := clock_timestamp(); begin
      while (select count(*) from pg_locks where locktype='advisory' and objid=${BARRIER} and not granted) < ${n} loop
        if clock_timestamp() - t > interval '30 seconds' then raise exception 'barrier timeout'; end if;
        perform pg_sleep(0.02);
      end loop;
    end \$\$;
    select pg_advisory_unlock(${BARRIER});" > /dev/null &
  sleep 0.3
  for i in $(seq 1 "$n"); do
    psql -X -qAt -d "$DB" -c "select pg_advisory_lock_shared(${BARRIER}); select pg_advisory_unlock_shared(${BARRIER});" -c "${sql//\{i\}/$i}" > "$WORK/out_$i" 2> "$WORK/err_$i" &
  done
  wait
  if cat "$WORK"/err_* | grep -q "ERROR"; then
    cat "$WORK"/err_* | grep ERROR | sort | uniq -c | head -5
    fail "$label: worker errors"
  fi
}
count_out(){ cat "$WORK"/out_* | grep -c "$1" || true; }

S6='66666666-6666-6666-6666-666666666666'
PLAYER='00000000-0000-0000-0000-0000000000e1'
as_admin="begin; set local role authenticated; set local request.jwt.claim.sub='${ADMIN}';"
as_player="begin; set local request.jwt.claim.sub='${PLAYER}';"
MONTH=$(q "select date_trunc('month', now() at time zone 'Asia/Seoul')::date")

# Self-contained: make sure store 6 is a partner with a contract row.
q "update public.biteboss_stores set partnership_status = 'partnered', status = 'active' where id = '${S6}'" > /dev/null
q "insert into public.biteboss_partner_contracts_v860 (store_id, product, starts_on, ends_on, monthly_krw, state, updated_by)
   values ('${S6}', 'pro', current_date - 5, current_date + 25, 50000, 'signed', '${ADMIN}') on conflict (store_id) do nothing" > /dev/null

for round in $(seq 1 "$ROUNDS"); do
  # P1. Plan edits from 10 pages that loaded the same revision: one wins.
  REV=$(q "select coalesce((select revision from public.biteboss_store_plans_v102 where store_id='${S6}'),0)")
  HIST_BEFORE=$(q "select count(*) from public.biteboss_store_plan_history_v102 where store_id='${S6}'")
  race 10 "${as_admin} select public.biteboss_admin_store_plan_save_v102('${S6}', 'pro', current_date + 30 + {i} + 20 * ${round}, '동시 수정 {i}', ${REV}); commit;" "P1"
  OK=$(count_out '"ok": true'); CONFLICT=$(count_out 'REVISION_CONFLICT')
  HIST_AFTER=$(q "select count(*) from public.biteboss_store_plan_history_v102 where store_id='${S6}'")
  REV_AFTER=$(q "select revision from public.biteboss_store_plans_v102 where store_id='${S6}'")
  [ "$OK" = "1" ] && [ "$CONFLICT" = "9" ] && [ "$((HIST_AFTER - HIST_BEFORE))" = "1" ] && [ "$REV_AFTER" = "$((REV + 1))" ] \
    || fail "P1 round $round: ok=$OK conflict=$CONFLICT history+$((HIST_AFTER - HIST_BEFORE)) revision $REV->$REV_AFTER"

  # C1. Contract saves from 8 pages with the same revision: one row of history.
  CREV=$(q "select revision from public.biteboss_partner_contracts_v860 where store_id='${S6}'")
  CH_BEFORE=$(q "select count(*) from public.biteboss_partner_contract_history_v102 where store_id='${S6}'")
  race 8 "${as_admin} select public.biteboss_admin_contract_save_v102('${S6}', 'pro', current_date - 5, current_date + 400 + {i}, 60000 + {i}, 'signed', ${CREV}, '동시 갱신 {i}'); commit;" "C1"
  OK=$(count_out '"ok": true'); CH_AFTER=$(q "select count(*) from public.biteboss_partner_contract_history_v102 where store_id='${S6}'")
  [ "$OK" = "1" ] && [ "$((CH_AFTER - CH_BEFORE))" = "1" ] || fail "C1 round $round: ok=$OK history+$((CH_AFTER - CH_BEFORE))"

  # A1. 10 concurrent conversion requests after one game event: one row.
  CAMP="c102-race-${round}"
  q "begin; set local request.jwt.claim.role = 'service_role'; insert into public.biteboss_ad_attribution_events (campaign_id, event_type, session_key, store_id, placement, actor_user_id, created_at)
     values ('${CAMP}', 'impression', 'race-key-${round}-000', '${S6}', 'takeover', '${PLAYER}', clock_timestamp() - interval '1 minute'); commit;" > /dev/null
  q "insert into public.biteboss_event_logs (store_id, user_id, event_type, created_at) values ('${S6}', '${PLAYER}', 'store_visit', clock_timestamp())" > /dev/null
  race 10 "${as_player} insert into public.biteboss_ad_attribution_events (campaign_id, event_type, session_key, store_id, placement) values ('${CAMP}', 'visit', '7b1c2b9a-8d7e-4c6b-9a5f-1e2d3c4b5a6{i}:conversion:${S6}', '${S6}', 'conversion'); commit;" "A1"
  N=$(q "select count(*) from public.biteboss_ad_attribution_events where campaign_id='${CAMP}' and event_type='visit'")
  CL=$(q "select count(*) from public.biteboss_ad_conversion_claims_v102 where campaign_id='${CAMP}'")
  [ "$N" = "1" ] && [ "$CL" = "1" ] || fail "A1 round $round: visits=$N claims=$CL"

  # R1. One bank reference sent to 6 different billing months at once: one month keeps it.
  for k in 1 2 3 4 5 6; do
    q "insert into public.biteboss_billing_months_v880 (store_id, billing_month, billed_krw, updated_by)
       values ('${S5}', ('${MONTH}'::date - interval '$((k + 12 * round)) months')::date, 1000, '${ADMIN}') on conflict do nothing" > /dev/null
  done
  race 6 "${as_admin} select public.biteboss_admin_billing_receipt_v102('${S5}', ('${MONTH}'::date - (({i} + 12 * ${round}) || ' months')::interval)::date, 'RACE-REF-${round}', 1000, '${MONTH}'::date); commit;" "R1"
  N=$(q "select count(*) from public.biteboss_billing_receipts_v880 where store_id='${S5}' and lower(reference)=lower('RACE-REF-${round}')")
  OTHER=$(count_out 'REFERENCE_USED_IN_OTHER_MONTH')
  [ "$N" = "1" ] && [ "$OTHER" = "5" ] || fail "R1 round $round: rows=$N refused=$OTHER"
done
echo "1.0.2 concurrency passed (${ROUNDS} rounds: plan revision, contract history, ad conversion, receipt reference)."
