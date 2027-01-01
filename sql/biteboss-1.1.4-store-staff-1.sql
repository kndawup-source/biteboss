-- BiteBoss 1.1.4 매장 스태프 1/4: 표. 1부터 차례로 실행합니다. 여러 번 실행해도 됩니다.
begin;
create table if not exists public.biteboss_store_staff(
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references public.biteboss_stores(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 20),
  username text not null,
  pin_hash text not null,
  pin_change_required boolean not null default true,
  failed_attempts integer not null default 0,
  locked_until timestamptz,
  last_seen_at timestamptz,
  created_at timestamptz not null default now()
);
create unique index if not exists biteboss_store_staff_username_idx on public.biteboss_store_staff(lower(username));
create index if not exists biteboss_store_staff_store_idx on public.biteboss_store_staff(store_id);
create table if not exists public.biteboss_store_staff_sessions(
  auth_user_id uuid primary key,
  staff_id uuid not null references public.biteboss_store_staff(id) on delete cascade,
  expires_at timestamptz not null
);
alter table public.biteboss_store_staff enable row level security;
alter table public.biteboss_store_staff_sessions enable row level security;
revoke all on public.biteboss_store_staff, public.biteboss_store_staff_sessions from public, anon, authenticated;
alter table public.biteboss_benefit_token_guard_v850 add column if not exists handled_by text;

-- 사장님 ID와 스태프 ID는 겹칠 수 없다
create or replace function public.biteboss_store_username_guard_v114() returns trigger
language plpgsql security definer set search_path = pg_catalog, public as $fn$
begin
  if exists (select 1 from public.biteboss_store_staff where lower(username) = lower(new.username)) then raise unique_violation using message = 'USERNAME_TAKEN'; end if;
  return new;
end $fn$;
drop trigger if exists biteboss_store_username_guard_v114 on public.biteboss_store_accounts;
create trigger biteboss_store_username_guard_v114 before insert or update of username on public.biteboss_store_accounts for each row execute function public.biteboss_store_username_guard_v114();

create or replace function public.biteboss_store_staff_new_pin_v114() returns text
language plpgsql volatile security definer set search_path = pg_catalog, public, extensions as $fn$
declare b bytea; p text;
begin
  loop
    b := gen_random_bytes(4);
    p := lpad(((get_byte(b,0)::bigint * 16777216 + get_byte(b,1) * 65536 + get_byte(b,2) * 256 + get_byte(b,3)) % 1000000)::text, 6, '0');
    exit when p !~ '^(.)\1{5}$' and p not in ('123456','654321','012345');
  end loop;
  return p;
end $fn$;

do $sec$ declare f record; begin
  for f in select p.oid::regprocedure as sig, p.proname from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname ~ '^biteboss_store_.*_v114$' loop
    execute format('revoke all on function %s from public, anon, authenticated', f.sig);
    if f.proname not in ('biteboss_store_username_guard_v114', 'biteboss_store_staff_new_pin_v114', 'biteboss_store_staff_me_v114') then execute format('grant execute on function %s to authenticated', f.sig); end if;
  end loop;
end $sec$;
notify pgrst, 'reload schema';
commit;
select '1/4' as "순서", count(*) as "기능 (2)" from pg_proc where pronamespace = 'public'::regnamespace and proname ~ '^biteboss_store_.*_v114$';
