-- Free month: every platform session counts a trial window from its first entry. The server keeps the start; the browser is never shown a date.
-- The trial opens the tools (Files, shared state, the Toolbook tools); first tokenization, the PSOT certificate and AI review stay paid, and the
-- storage quota keeps applying. trial_starts caps how many trials one network can start in 30 days (HMAC of the address, never the address).
create table hashcod_shared.trials (
  period_id uuid primary key,
  started_at timestamptz not null default now()
);
create table hashcod_shared.trial_starts (
  ip_hash text not null check(ip_hash ~ '^[a-f0-9]{64}$'),
  started_at timestamptz not null default now()
);
create index trial_starts_ip on hashcod_shared.trial_starts(ip_hash, started_at);
alter table hashcod_shared.trials enable row level security;
alter table hashcod_shared.trial_starts enable row level security;
revoke all on hashcod_shared.trials, hashcod_shared.trial_starts from public,anon,authenticated;
