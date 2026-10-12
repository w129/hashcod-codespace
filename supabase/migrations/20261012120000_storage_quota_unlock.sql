-- Cloud storage quota per access identity (the same reference the payments admin uses) and Biscuit unlock tokens that raise it.
-- Files uploaded before this migration have no owner and are not counted (grandfathered); every new upload records its owner.
alter table hashcod_shared.files add column if not exists owner_id uuid;
create index if not exists files_owner_usage on hashcod_shared.files(owner_id, status, created_at);

create table if not exists hashcod_shared.storage_accounts (
  period_id uuid primary key,
  extra_bytes bigint not null default 0 check (extra_bytes >= 0),
  -- serial of the unlock token that is currently redeemable: it moves forward every time one is used, which kills every older token
  unlock_serial integer not null default 1 check (unlock_serial >= 1),
  updated_at timestamptz not null default now()
);
-- one row per redeemed token: the primary key makes "used once" a database guarantee
create table if not exists hashcod_shared.storage_unlocks (
  period_id uuid not null,
  serial integer not null,
  bytes bigint not null check (bytes > 0),
  redeemed_at timestamptz not null default now(),
  primary key (period_id, serial)
);
-- audit trail of tokens handed out by the administrator (the token itself is never stored)
create table if not exists hashcod_shared.storage_token_issues (
  id uuid primary key default gen_random_uuid(),
  period_id uuid not null,
  serial integer not null,
  bytes bigint not null check (bytes > 0),
  issued_by uuid not null,
  issued_at timestamptz not null default now(),
  expires_at timestamptz not null
);
create index if not exists storage_token_issues_owner on hashcod_shared.storage_token_issues(period_id, issued_at desc);
alter table hashcod_shared.storage_accounts enable row level security;
alter table hashcod_shared.storage_unlocks enable row level security;
alter table hashcod_shared.storage_token_issues enable row level security;
revoke all on hashcod_shared.storage_accounts, hashcod_shared.storage_unlocks, hashcod_shared.storage_token_issues from public, anon, authenticated;
