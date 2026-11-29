#!/usr/bin/env bash
# Runs the 82.89, 82.90, 82.91, 84.0 - 90.0 and 1.0.1 migrations against a
# MOCK Supabase-like schema on a local PostgreSQL (plus the 1.0.1 rollback).
# Requires PG client tools and databases you can drop.
#   PGHOST=/tmp/pgsock PGPORT=54329 PGUSER=postgres bash test/db/run-db-tests.sh
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
DB="${BITEBOSS_TEST_DB:-biteboss_migration_test}"
psql -v ON_ERROR_STOP=1 -q -d postgres -c "drop database if exists ${DB}" -c "create database ${DB}"
run(){ psql -v ON_ERROR_STOP=1 -q -X -d "${DB}" -f "$1"; }
run "$ROOT/test/db/mock-supabase-schema.sql"
run "$ROOT/sql/biteboss-82.11-ad-creatives.sql"
run "$ROOT/test/db/seed-before-migration.sql"
run "$ROOT/sql/biteboss-82.89-stabilization.sql"
run "$ROOT/sql/biteboss-82.89-stabilization.sql"   # idempotency
run "$ROOT/sql/biteboss-82.90-stabilization.sql"   # requires 82.89
run "$ROOT/sql/biteboss-82.90-stabilization.sql"   # idempotency
run "$ROOT/test/db/migration-checks.sql"
run "$ROOT/test/db/migration-checks-82.90.sql"
# Concurrency: 20 parallel acquires of one fresh cell -> exactly one winner.
RACE_OUT="$(mktemp "${TMPDIR:-/tmp}/biteboss-cell-race.XXXXXX")"
trap 'rm -f "$RACE_OUT"' EXIT
for i in $(seq 1 20); do
  psql -X -qAt -d "${DB}" -c "set role service_role; select (public.biteboss_import_cell_acquire_v8289('kakao:race:1000',120,30)->>'acquired')" &
done > "$RACE_OUT"
wait
WINNERS=$(grep -c '^true$' "$RACE_OUT" || true)
if [ "$WINNERS" != "1" ]; then echo "FAIL race: $WINNERS winners"; exit 1; fi
echo "Race check passed (1 winner of 20)."
bash "$ROOT/test/db/concurrency-checks.sh" "${DB}" "${BITEBOSS_RACE_ROUNDS:-3}"
psql -X -qAt -d "${DB}" -f "$ROOT/sql/biteboss-82.89-verification.sql" > /dev/null
echo "Verification SQL executed (read-only)."

# ---- 1.0.0 business SQL as in production, then 1.0.1 ----------------------
BUSINESS=(
  "$ROOT/test/db/mock-business-schema.sql"
  "$ROOT/sql/biteboss-82.91-ad-guards.sql"
  "$ROOT/sql/biteboss-84.0-store-performance.sql"
  "$ROOT/sql/biteboss-84.1-store-performance.sql"
  "$ROOT/sql/biteboss-85.0-benefit-redemption.sql"
  "$ROOT/sql/biteboss-86.0-partner-contracts.sql"
  "$ROOT/sql/biteboss-88.0-billing.sql"
  "$ROOT/sql/biteboss-89.0-business-dashboard.sql"
  "$ROOT/sql/biteboss-90.0-store-report.sql"
  "$ROOT/test/db/seed-business-before-1.0.1.sql"
)
for f in "${BUSINESS[@]}"; do run "$f"; done
run "$ROOT/sql/biteboss-1.0.1-preflight.sql" > /dev/null
run "$ROOT/sql/biteboss-1.0.1-stabilization.sql"
run "$ROOT/sql/biteboss-1.0.1-stabilization.sql"   # idempotency
run "$ROOT/test/db/migration-checks-1.0.1.sql"
bash "$ROOT/test/db/concurrency-checks-1.0.1.sh" "${DB}" "${BITEBOSS_RACE_ROUNDS:-3}"

# Fail closed: without a usable conversion source, conversions are rejected.
psql -v ON_ERROR_STOP=1 -q -X -d "${DB}" -c "alter table public.biteboss_event_logs rename column user_id to user_ref"
run "$ROOT/sql/biteboss-1.0.1-stabilization.sql" 2> /dev/null
SOURCE=$(psql -X -qAt -d "${DB}" -c "select coalesce(source_table,'none') from public.biteboss_ad_conversion_source_v101")
psql -X -qAt -d "${DB}" -c "insert into public.biteboss_event_logs (store_id, user_ref, event_type) values ('55555555-5555-5555-5555-555555555555','00000000-0000-0000-0000-0000000000d1','boss_claimed')" > /dev/null
psql -X -qAt -d "${DB}" -c "begin; set local request.jwt.claim.sub='00000000-0000-0000-0000-0000000000d1'; insert into public.biteboss_ad_attribution_events (campaign_id, event_type, session_key, store_id, placement) values ('c101','capture','3f1c2b9a-8d7e-4c6b-9a5f-1e2d3c4b5a69:conversion:55555555-5555-5555-5555-555555555555','55555555-5555-5555-5555-555555555555','conversion'); commit;" > /dev/null
CAPTURES=$(psql -X -qAt -d "${DB}" -c "select count(*) from public.biteboss_ad_attribution_events where campaign_id='c101' and event_type='capture'")
psql -v ON_ERROR_STOP=1 -q -X -d "${DB}" -c "alter table public.biteboss_event_logs rename column user_ref to user_id"
run "$ROOT/sql/biteboss-1.0.1-stabilization.sql" 2> /dev/null
RESTORED=$(psql -X -qAt -d "${DB}" -c "select coalesce(source_table,'none') from public.biteboss_ad_conversion_source_v101")
if [ "$SOURCE" != "none" ] || [ "$CAPTURES" != "1" ] || [ "$RESTORED" != "biteboss_event_logs" ]; then
  echo "FAIL fail-closed: source=$SOURCE captures=$CAPTURES restored=$RESTORED"; exit 1
fi
echo "Conversion verification fails closed without a source (and recovers)."
psql -X -qAt -d "${DB}" -f "$ROOT/sql/biteboss-1.0.1-verification.sql" > /dev/null
echo "1.0.1 verification SQL executed (read-only)."

# Rollback: restores 1.0.0 behaviour, keeps 1.0.1 data, then re-applies.
run "$ROOT/sql/biteboss-1.0.1-rollback.sql"
run "$ROOT/test/db/rollback-checks-1.0.1.sql"
ADJ_BEFORE=$(psql -X -qAt -d "${DB}" -c "select count(*) from public.biteboss_billing_receipt_adjustments_v101")
run "$ROOT/sql/biteboss-1.0.1-stabilization.sql" 2> /dev/null
ADJ_AFTER=$(psql -X -qAt -d "${DB}" -c "select count(*) from public.biteboss_billing_receipt_adjustments_v101")
V101_TRIGGERS=$(psql -X -qAt -d "${DB}" -c "select count(*) from pg_trigger where tgname like '%\_v101' escape '\'")
if [ "$ADJ_BEFORE" != "$ADJ_AFTER" ] || [ "$V101_TRIGGERS" -lt 8 ]; then
  echo "FAIL re-apply after rollback: adjustments $ADJ_BEFORE -> $ADJ_AFTER, v101 triggers $V101_TRIGGERS"; exit 1
fi
echo "Rollback and re-apply passed (data kept: $ADJ_AFTER receipt adjustments)."

# ---------------------------------------------------------------------
# 1.0.2
# ---------------------------------------------------------------------
run "$ROOT/test/db/snapshot-before-1.0.2.sql"
run "$ROOT/sql/biteboss-1.0.2-preflight.sql" > /dev/null
# Production state: a manually created job plus the name an older 1.0.1 file used.
psql -v ON_ERROR_STOP=1 -q -X -d "${DB}" -c "select cron.schedule('biteboss-store-detail-retention-v101', '17 18 * * *', 'select public.biteboss_store_detail_retention_v101()')" > /dev/null
JOBS_BEFORE=$(psql -X -qAt -d "${DB}" -c "select count(*) from cron.job where command ilike '%biteboss_store_detail_retention_v101%'")
run "$ROOT/sql/biteboss-1.0.2-stabilization.sql" 2> /dev/null
run "$ROOT/sql/biteboss-1.0.2-stabilization.sql" 2> /dev/null   # idempotency
run "$ROOT/sql/biteboss-1.0.1-stabilization.sql" 2> /dev/null   # a 1.0.1 re-run must not add a job
JOBS=$(psql -X -qAt -d "${DB}" -c "select string_agg(jobname || '|' || schedule, ',') from cron.job where command ilike '%biteboss_store_detail_retention_v101%'")
if [ "$JOBS_BEFORE" != "2" ] || [ "$JOBS" != "biteboss-retention-v101|0 18 * * *" ]; then
  echo "FAIL retention schedule: before=$JOBS_BEFORE after=$JOBS"; exit 1
fi
echo "Retention schedule: one job kept (biteboss-retention-v101, 0 18 * * *)."
run "$ROOT/test/db/migration-checks-1.0.2.sql"
bash "$ROOT/test/db/concurrency-checks-1.0.2.sh" "${DB}" "${BITEBOSS_RACE_ROUNDS:-3}"
psql -X -qAt -d "${DB}" -f "$ROOT/sql/biteboss-1.0.2-verification.sql" > /dev/null
echo "1.0.2 verification SQL executed (read-only)."
psql -X -qAt -v ON_ERROR_STOP=1 -d "${DB}" -f "$ROOT/sql/biteboss-1.0.2-schema-baseline.sql" > /dev/null
echo "1.0.2 schema baseline SQL executed (read-only)."

PLANS_BEFORE=$(psql -X -qAt -d "${DB}" -c "select md5(string_agg(to_jsonb(p)::text, '|' order by store_id)) from public.biteboss_store_plans_v102 p")
HIST_BEFORE=$(psql -X -qAt -d "${DB}" -c "select (select count(*) from public.biteboss_store_plan_history_v102) || '/' || (select count(*) from public.biteboss_partner_contract_history_v102) || '/' || (select count(*) from public.biteboss_billing_month_history_v102)")
run "$ROOT/sql/biteboss-1.0.2-rollback.sql"
run "$ROOT/test/db/rollback-checks-1.0.2.sql"
run "$ROOT/sql/biteboss-1.0.2-stabilization.sql" 2> /dev/null
PLANS_AFTER=$(psql -X -qAt -d "${DB}" -c "select md5(string_agg(to_jsonb(p)::text, '|' order by store_id)) from public.biteboss_store_plans_v102 p")
HIST_AFTER=$(psql -X -qAt -d "${DB}" -c "select (select count(*) from public.biteboss_store_plan_history_v102) || '/' || (select count(*) from public.biteboss_partner_contract_history_v102) || '/' || (select count(*) from public.biteboss_billing_month_history_v102)")
CONFIG_LEFT=$(psql -X -qAt -d "${DB}" -c "select count(*) from public.biteboss_app_config where key = 'store_plans'")
if [ "$PLANS_BEFORE" != "$PLANS_AFTER" ] || [ "$HIST_BEFORE" != "$HIST_AFTER" ] || [ "$CONFIG_LEFT" != "0" ]; then
  echo "FAIL 1.0.2 re-apply after rollback: plans $PLANS_BEFORE/$PLANS_AFTER history $HIST_BEFORE/$HIST_AFTER config $CONFIG_LEFT"; exit 1
fi
echo "1.0.2 rollback and re-apply passed (plans and history kept: $HIST_AFTER)."
