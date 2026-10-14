-- The private ledger is shared by hosted PHP and the local desktop facade.
create table hashcod_shared.founder_offer(id smallint primary key check(id=1),is_open boolean not null default false);
insert into hashcod_shared.founder_offer values(1,false);
create table hashcod_shared.founder_registrations(period_id uuid primary key,utm_source text not null check(utm_source ~ '^[A-Za-z0-9_-]{1,40}$'),created_at timestamptz not null default now(),invited_by uuid,requested_founder boolean not null default false);
create table hashcod_shared.founder_grants(period_id uuid primary key,slot smallint not null unique check(slot between 1 and 50),created_at timestamptz not null default now(),lost_at timestamptz);
create table hashcod_shared.founder_invites(id uuid primary key default gen_random_uuid(),founder_id uuid not null references hashcod_shared.founder_grants(period_id),secret_hash text not null unique check(secret_hash ~ '^[a-f0-9]{64}$'),created_at timestamptz not null default now(),accepted_by uuid unique,check(accepted_by is null or accepted_by<>founder_id));
alter table hashcod_shared.subscriptions add column founder boolean not null default false,add column price_usd_cents integer,add column canceled_at timestamptz;
alter table hashcod_shared.subscription_codes add column founder boolean not null default false,add column founder_new boolean not null default false,add column price_usd_cents integer;
alter table hashcod_shared.founder_offer enable row level security;
alter table hashcod_shared.founder_registrations enable row level security;
alter table hashcod_shared.founder_grants enable row level security;
alter table hashcod_shared.founder_invites enable row level security;
revoke all on hashcod_shared.founder_offer,hashcod_shared.founder_registrations,hashcod_shared.founder_grants,hashcod_shared.founder_invites from public,anon,authenticated;
create index founder_pending on hashcod_shared.subscription_codes(expires_at) where founder_new and consumed_at is null;

create table hashcod_shared.ai_monthly_usage(period_id uuid not null,month_utc date not null,requests smallint not null check(requests between 1 and 25),primary key(period_id,month_utc));
alter table hashcod_shared.ai_monthly_usage enable row level security;
revoke all on hashcod_shared.ai_monthly_usage from public,anon,authenticated;
