#!/usr/bin/env bash
# Concurrency checks for sql/biteboss-1.0.1-stabilization.sql (MOCK schema).
# Workers are released together through an advisory-lock barrier.
#   usage: concurrency-checks-1.0.1.sh <database> [rounds]
set -euo pipefail
DB="$1"
ROUNDS="${2:-3}"
S5='55555555-5555-5555-5555-555555555555'
ADMIN='00000000-0000-0000-0000-00000000a0a0'
STAFF='00000000-0000-0000-0000-0000000000a1'
BARRIER=8291001
WORK="$(mktemp -d "${TMPDIR:-/tmp}/biteboss-race101.XXXXXX")"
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

as_staff="begin; set local role authenticated; set local request.jwt.claim.sub='${STAFF}'; set local mock.store_id='${S5}';"
as_admin="begin; set local role authenticated; set local request.jwt.claim.sub='${ADMIN}';"

for round in $(seq 1 "$ROUNDS"); do
  token=$(printf 'C%07X' "$((round * 16 + 1))")
  token2=$(printf 'D%07X' "$((round * 16 + 2))")
  q "insert into public.mock_offer_passes(token, store_id) values ('${token}','${S5}'),('${token2}','${S5}') on conflict do nothing"
  before=$(q "select coalesce(sum(confirmed_redemptions),0) from public.biteboss_benefit_days_v850 where store_id='${S5}'")

  # R1. 12 devices redeem the same code at once -> one success, 11 ALREADY_REDEEMED, counted once.
  race 12 "${as_staff} select public.biteboss_store_redeem_offer_pass_v101('${S5}','${token}',('aaaaaaaa-0000-4000-8000-'||lpad(to_hex({i}),12,'0'))::uuid); commit;" "R1 same code"
  ok=$(count_out '"ok": true'); dup=$(count_out 'ALREADY_REDEEMED')
  [ "$ok" = "1" ] && [ "$dup" = "11" ] || fail "R1 round $round: ok=$ok already=$dup"
  after=$(q "select coalesce(sum(confirmed_redemptions),0) from public.biteboss_benefit_days_v850 where store_id='${S5}'")
  [ "$after" = "$((before + 1))" ] || fail "R1 round $round: counted $((after - before)) times"

  # R2. One device retries the same request 8 times at once (lost responses) -> all ok, one counted.
  race 8 "${as_staff} select public.biteboss_store_redeem_offer_pass_v101('${S5}','${token2}','bbbbbbbb-0000-4000-8000-00000000000${round}'::uuid); commit;" "R2 same request"
  ok=$(count_out '"ok": true'); first=$(count_out '"replayed": false')
  [ "$ok" = "8" ] && [ "$first" = "1" ] || fail "R2 round $round: ok=$ok first=$first"
  after2=$(q "select coalesce(sum(confirmed_redemptions),0) from public.biteboss_benefit_days_v850 where store_id='${S5}'")
  [ "$after2" = "$((after + 1))" ] || fail "R2 round $round: counted $((after2 - after)) times"

  # B1. 12 admins/tabs void the same receipt with the same expected state -> exactly one adjustment.
  ref="RACE-${round}"
  q "insert into public.biteboss_billing_receipts_v880 (store_id, billing_month, reference, amount_krw, received_on, recorded_by)
     values ('${S5}', date_trunc('month', now() at time zone 'Asia/Seoul')::date, '${ref}', 5000, (now() at time zone 'Asia/Seoul')::date, '${ADMIN}')"
  race 12 "${as_admin} select public.biteboss_admin_billing_receipt_adjust_v101('${S5}', date_trunc('month', now() at time zone 'Asia/Seoul')::date, '${ref}', 'void', null, '동시 취소 {i}', 0); commit;" "B1 void"
  rows=$(q "select count(*) from public.biteboss_billing_receipt_adjustments_v101 where reference='${ref}'")
  okv=$(count_out '"ok": true')
  [ "$rows" = "1" ] && [ "$okv" = "1" ] || fail "B1 round $round: adjustments=$rows ok=$okv"

  # B2. 12 concurrent corrections from the same state, different amounts -> one wins, rest conflict.
  ref2="RACE-C-${round}"
  q "insert into public.biteboss_billing_receipts_v880 (store_id, billing_month, reference, amount_krw, received_on, recorded_by)
     values ('${S5}', date_trunc('month', now() at time zone 'Asia/Seoul')::date, '${ref2}', 5000, (now() at time zone 'Asia/Seoul')::date, '${ADMIN}')"
  race 12 "${as_admin} select public.biteboss_admin_billing_receipt_adjust_v101('${S5}', date_trunc('month', now() at time zone 'Asia/Seoul')::date, '${ref2}', 'correct', 1000 + {i}, '동시 정정', 0); commit;" "B2 correct"
  rows=$(q "select count(*) from public.biteboss_billing_receipt_adjustments_v101 where reference='${ref2}'")
  conflicts=$(count_out 'ADJUSTMENT_CONFLICT')
  [ "$rows" = "1" ] && [ "$conflicts" = "11" ] || fail "B2 round $round: adjustments=$rows conflicts=$conflicts"

  # A1. 50 concurrent creative impressions with valid client keys -> daily cap 30 still holds.
  user="00000000-0000-0000-0000-0000000000c${round}"
  q "delete from public.biteboss_ad_creative_events where user_id='${user}'"
  race 50 "begin; set local request.jwt.claim.sub='${user}'; select public.biteboss_track_ad_creative_event_v8211('race101','k','impression','race${round}-'||lpad({i}::text,8,'0')||':store-list:{i}',null,'list'); commit;" "A1 impression cap"
  n=$(q "select count(*) from public.biteboss_ad_creative_events where user_id='${user}'")
  [ "$n" = "30" ] || fail "A1 round $round: impressions=$n expected 30"

  # T1. The same account opens the same store detail 10 times at once -> one raw row, +1 aggregate.
  viewer="00000000-0000-0000-0000-0000000000b${round}"
  q "insert into auth.users (id, is_anonymous) values ('${viewer}', false) on conflict do nothing;
     delete from public.biteboss_store_detail_days_v840 where user_id='${viewer}'"
  agg_before=$(q "select coalesce(sum(member_account_days),0) from public.biteboss_store_detail_daily_v101 where store_id='${S5}' and observed_day=(now() at time zone 'Asia/Seoul')::date")
  race 10 "begin; set local role authenticated; set local request.jwt.claim.sub='${viewer}'; select public.biteboss_track_store_detail_v840('${S5}'); commit;" "T1 detail tracking"
  raw=$(q "select count(*) from public.biteboss_store_detail_days_v840 where user_id='${viewer}'")
  agg_after=$(q "select coalesce(sum(member_account_days),0) from public.biteboss_store_detail_daily_v101 where store_id='${S5}' and observed_day=(now() at time zone 'Asia/Seoul')::date")
  [ "$raw" = "1" ] && [ "$agg_after" = "$((agg_before + 1))" ] || fail "T1 round $round: raw=$raw aggregate +$((agg_after - agg_before))"

  echo "1.0.1 concurrency round $round passed (same-code redeem, request retry, receipt void/correct, ad cap, detail tracking)."
done
