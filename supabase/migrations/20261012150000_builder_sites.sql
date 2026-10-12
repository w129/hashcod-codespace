-- Visual builder: sites (draft + published + a few earlier published versions) per access identity. Their size counts against the same
-- cloud-storage quota as Files (see storage-quota.ts), so free use is limited and more space is bought with a Biscuit unlock token.
create table if not exists hashcod_shared.builder_sites (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null,
  name text not null check (char_length(name) between 1 and 80),
  draft jsonb not null,
  published jsonb,
  versions jsonb not null default '[]'::jsonb,         -- earlier published snapshots, newest first: [{at, data}]
  revision integer not null default 1,                  -- optimistic concurrency: a save must name the revision it started from
  size bigint not null check (size >= 0),               -- bytes of draft + published + versions (what counts against the quota)
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  published_at timestamptz
);
create index if not exists builder_sites_owner on hashcod_shared.builder_sites(owner_id, updated_at desc);
alter table hashcod_shared.builder_sites enable row level security;
revoke all on hashcod_shared.builder_sites from public, anon, authenticated;
