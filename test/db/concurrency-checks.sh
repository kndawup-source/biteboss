#!/usr/bin/env bash
# Concurrency regression checks for sql/biteboss-82.90-stabilization.sql
# (MOCK schema only). Every scenario releases all workers at the same instant
# through an advisory-lock barrier, so the check-then-write windows that 82.89
# left open are actually exercised.
#   usage: concurrency-checks.sh <database> [rounds]
set -euo pipefail
DB="$1"
ROUNDS="${2:-3}"
STORE='44444444-4444-4444-4444-444444444444'
OWNER='00000000-0000-0000-0000-0000000000a4'
AD_USER='00000000-0000-0000-0000-0000000000c1'
AD_USER2='00000000-0000-0000-0000-0000000000c2'
BARRIER=8290001
WORK="$(mktemp -d "${TMPDIR:-/tmp}/biteboss-race.XXXXXX")"
trap 'rm -rf "$WORK"' EXIT

q(){ psql -X -qAt -v ON_ERROR_STOP=1 -d "$DB" -c "$1"; }
fail(){ echo "FAIL $1"; exit 1; }

# Runs N copies of a SQL snippet ({i} = worker number) released together.
race(){
  local n="$1" sql="$2" label="$3"
  rm -f "$WORK"/err_*
  psql -X -qAt -d "$DB" -c "
    select pg_advisory_lock(${BARRIER});
    do \$\$ declare t timestamptz := clock_timestamp(); begin
      while (select count(*) from pg_locks where locktype='advisory' and objid=${BARRIER} and not granted) < ${n} loop
        if clock_timestamp() - t > interval '30 seconds' then raise exception 'barrier timeout'; end if;
        perform pg_sleep(0.02);
      end loop;
    end \$\$;
    select pg_advisory_unlock(${BARRIER});" > /dev/null &
  local master=$!
  sleep 0.3
  for i in $(seq 1 "$n"); do
    psql -X -qAt -d "$DB" -c "select pg_advisory_lock_shared(${BARRIER}); select pg_advisory_unlock_shared(${BARRIER});" -c "${sql//\{i\}/$i}" > /dev/null 2> "$WORK/err_$i" &
  done
  wait
  if grep -h "ERROR" "$WORK"/err_* > "$WORK/errors" 2>/dev/null && [ -s "$WORK/errors" ]; then
    sort "$WORK/errors" | uniq -c | head -5
    fail "$label: $(wc -l < "$WORK/errors") worker error(s)"
  fi
}

as_owner="begin; set local role authenticated; set local request.jwt.claim.sub='${OWNER}';"

reset_store(){
  q "insert into public.biteboss_stores(id,name,status,partnership_status,owner_user)
       values ('${STORE}','Race Store','active','partnered','${OWNER}') on conflict (id) do nothing;
     delete from public.biteboss_store_photos where store_id='${STORE}';
     delete from public.biteboss_menu_items where store_id='${STORE}';
     update public.biteboss_stores set photo_url=null where id='${STORE}';"
}

assert_cover_consistent(){
  local label="$1" expected_photos="$2"
  local photos covers matches
  photos=$(q "select count(*) from public.biteboss_store_photos where store_id='${STORE}'")
  covers=$(q "select count(*) from public.biteboss_store_photos where store_id='${STORE}' and is_cover")
  matches=$(q "select coalesce((select photo_url from public.biteboss_stores where id='${STORE}') =
                 (select image_url from public.biteboss_store_photos where store_id='${STORE}' and is_cover limit 1), false)")
  [ "$photos" = "$expected_photos" ] || fail "$label: photos=$photos expected $expected_photos"
  [ "$covers" = "1" ] || fail "$label: cover rows=$covers expected exactly 1"
  [ "$matches" = "t" ] || fail "$label: biteboss_stores.photo_url does not match the cover row"
}

for round in $(seq 1 "$ROUNDS"); do
  # S1. Concurrent first uploads on a store without a cover -> exactly one cover.
  reset_store
  race 12 "${as_owner} select public.biteboss_store_add_photo_v8289('${STORE}','https://img/r{i}.jpg','race/r{i}.jpg'); commit;" "S1 photo add"
  assert_cover_consistent "S1 round $round" 12

  # S2. Deleting the only (cover) photo while 11 uploads run -> the store must
  #     end with exactly one cover that matches photo_url (82.89 could end with
  #     11 photos and no cover).
  reset_store
  q "insert into public.biteboss_store_photos(id,store_id,image_url,storage_path,is_cover,sort_order)
       values ('aaaaaaaa-4444-0000-0000-000000000001','${STORE}','https://img/old1.jpg','old/1',true,0);
     update public.biteboss_stores set photo_url='https://img/old1.jpg' where id='${STORE}';"
  race 12 "${as_owner} select case when {i} = 1
             then public.biteboss_store_delete_photo_v8289('aaaaaaaa-4444-0000-0000-000000000001')
             else public.biteboss_store_add_photo_v8289('${STORE}','https://img/new{i}.jpg','new/{i}.jpg') end; commit;" "S2 photo add/delete"
  assert_cover_consistent "S2 round $round" 11
  [ "$(q "select count(*) from public.biteboss_store_photos where store_id='${STORE}' and image_url like 'https://img/old%'")" = "0" ] || fail "S2 round $round: the delete was lost"

  # S3. Concurrent signature menus -> all saved, exactly one signature, no errors.
  reset_store
  race 12 "${as_owner} select public.biteboss_store_add_menu_item_v8289('${STORE}','Menu {i}',1000,'',true); commit;" "S3 signature menu"
  [ "$(q "select count(*) from public.biteboss_menu_items where store_id='${STORE}'")" = "12" ] || fail "S3 round $round: menus lost"
  [ "$(q "select count(*) from public.biteboss_menu_items where store_id='${STORE}' and is_signature")" = "1" ] || fail "S3 round $round: signature count"

  # S4. 50 concurrent impressions, daily cap 30 per user/creative.
  q "delete from public.biteboss_ad_creative_events where user_id in ('${AD_USER}','${AD_USER2}')"
  race 50 "begin; set local request.jwt.claim.sub='${AD_USER}'; select public.biteboss_track_ad_creative_event_v8211('cR','kR','impression','imp-${round}-{i}',null,'list'); commit;" "S4 impression cap"
  n=$(q "select count(*) from public.biteboss_ad_creative_events where user_id='${AD_USER}' and event_type='impression'")
  [ "$n" = "30" ] || fail "S4 round $round: impressions=$n expected 30"

  # S5. 20 concurrent clicks (impression exists), daily cap 10.
  race 20 "begin; set local request.jwt.claim.sub='${AD_USER}'; select public.biteboss_track_ad_creative_event_v8211('cR','kR','click','clk-${round}-{i}',null,'list'); commit;" "S5 click cap"
  n=$(q "select count(*) from public.biteboss_ad_creative_events where user_id='${AD_USER}' and event_type='click'")
  [ "$n" = "10" ] || fail "S5 round $round: clicks=$n expected 10"

  # S6. Velocity limit 120 events / 10 min per user across creatives.
  q "begin; set local request.jwt.claim.sub='${AD_USER2}';
     do \$\$ begin
       for c in 1..10 loop for i in 1..10 loop
         perform public.biteboss_track_ad_creative_event_v8211('cV','k'||c,'impression','pre-'||c||'-'||i,null,'list');
       end loop; end loop;
     end \$\$; commit;"
  [ "$(q "select count(*) from public.biteboss_ad_creative_events where user_id='${AD_USER2}'")" = "100" ] || fail "S6 round $round: setup"
  race 40 "begin; set local request.jwt.claim.sub='${AD_USER2}'; select public.biteboss_track_ad_creative_event_v8211('cV','kx'||({i} % 2),'impression','vel-${round}-{i}',null,'list'); commit;" "S6 velocity"
  n=$(q "select count(*) from public.biteboss_ad_creative_events where user_id='${AD_USER2}'")
  [ "$n" = "120" ] || fail "S6 round $round: events=$n expected 120"

  echo "Concurrency round $round passed (photo add, photo add/delete, signature menu, impression/click caps, velocity)."
done
