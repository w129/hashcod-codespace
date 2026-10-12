-- Visual builder: review links (read + comment access for people without an account) and threaded comments on elements.
-- A review link is a random token shown once to the owner; only its keyed hash is stored. Comments are tiny, capped per site and per link, and are not part of the
-- exported page. Deleting a site deletes its links and comments.
create table if not exists hashcod_shared.builder_reviews (
  id uuid primary key default gen_random_uuid(),
  site_id uuid not null references hashcod_shared.builder_sites(id) on delete cascade,
  owner_id uuid not null,
  token_hash text not null unique,
  label text not null default '' check (char_length(label) <= 60),
  can_comment boolean not null default true,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  revoked_at timestamptz
);
create index if not exists builder_reviews_site on hashcod_shared.builder_reviews(site_id, created_at desc);

create table if not exists hashcod_shared.builder_comments (
  id uuid primary key default gen_random_uuid(),
  site_id uuid not null references hashcod_shared.builder_sites(id) on delete cascade,
  review_id uuid references hashcod_shared.builder_reviews(id) on delete set null,
  parent_id uuid references hashcod_shared.builder_comments(id) on delete cascade,
  node text not null default '' check (char_length(node) <= 40),
  page text not null default '' check (char_length(page) <= 20),
  author text not null check (char_length(author) between 1 and 40),
  by_owner boolean not null default false,
  body text not null check (char_length(body) between 1 and 500),
  done boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists builder_comments_site on hashcod_shared.builder_comments(site_id, created_at);
create index if not exists builder_comments_review on hashcod_shared.builder_comments(review_id);

alter table hashcod_shared.builder_reviews enable row level security;
alter table hashcod_shared.builder_comments enable row level security;
revoke all on hashcod_shared.builder_reviews from public, anon, authenticated;
revoke all on hashcod_shared.builder_comments from public, anon, authenticated;
