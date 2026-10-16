-- Hashcod accounts: Supabase Auth keeps the credentials (auth.users); this table keeps one row per account for the platform. It is written by a trigger
-- when an account is created and read only by the server (service role); browsers never see it, so RLS stays on with no policy for anon/authenticated.
create table if not exists hashcod_shared.account_profiles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  email text check(email is null or length(email) <= 254),
  provider text not null default 'email' check(length(provider) <= 40),
  created_at timestamptz not null default now()
);
alter table hashcod_shared.account_profiles enable row level security;
revoke all on hashcod_shared.account_profiles from public, anon, authenticated;

create or replace function hashcod_shared.account_profile_from_auth() returns trigger
language plpgsql security definer set search_path = hashcod_shared, pg_temp as $$
begin
  insert into hashcod_shared.account_profiles(user_id, email, provider)
  values (new.id, new.email, coalesce(new.raw_app_meta_data->>'provider', 'email'))
  on conflict (user_id) do nothing;
  return new;
end $$;
revoke all on function hashcod_shared.account_profile_from_auth() from public, anon, authenticated;

drop trigger if exists hashcod_account_profile_on_signup on auth.users;
create trigger hashcod_account_profile_on_signup after insert on auth.users
  for each row execute function hashcod_shared.account_profile_from_auth();

-- Accounts that existed before this migration (none are expected; the platform used anonymous sessions) get their profile too.
insert into hashcod_shared.account_profiles(user_id, email, provider)
select id, email, coalesce(raw_app_meta_data->>'provider', 'email') from auth.users on conflict (user_id) do nothing;
