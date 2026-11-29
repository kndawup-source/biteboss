#!/usr/bin/env bash
# Runs the 82.89 and 82.90 migrations against a MOCK Supabase-like schema on a
# local PostgreSQL. Requires PG client tools and a database you can drop.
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
