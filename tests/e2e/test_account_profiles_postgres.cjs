'use strict';
// Hashcod accounts migration, against the isolated test PostgreSQL (never production): a profile row appears when an account is created,
// it keeps the sign-in provider, is deleted with the account, and anon/authenticated cannot read or write it.
const assert = require('node:assert/strict'), fs = require('node:fs');
const postgres = require('postgres');
if (!process.env.HASHCOD_TEST_POSTGRES_URL) throw Error('Isolated test database URL required');
const sql = postgres(process.env.HASHCOD_TEST_POSTGRES_URL, { max: 2, prepare: false });
(async () => { try {
  await sql.unsafe(`create schema hashcod_shared; do $$ begin if not exists (select from pg_roles where rolname='anon') then create role anon; end if; if not exists (select from pg_roles where rolname='authenticated') then create role authenticated; end if; end $$; create schema auth;
    create table auth.users(id uuid primary key default gen_random_uuid(), email text, raw_app_meta_data jsonb default '{}'::jsonb);`);
  await sql`insert into auth.users(email) values ('antes@example.com')`;
  await sql.unsafe(fs.readFileSync('supabase/migrations/20261016120000_account_profiles.sql', 'utf8'));
  assert.equal((await sql`select email, provider from hashcod_shared.account_profiles`)[0].email, 'antes@example.com', 'earlier accounts get a profile');
  const [{ id }] = await sql`insert into auth.users(email, raw_app_meta_data) values ('nuevo@example.com', '{"provider":"google"}') returning id`;
  assert.equal((await sql`select provider from hashcod_shared.account_profiles where user_id = ${id}`)[0].provider, 'google', 'the trigger records the provider');
  const [{ id: mail }] = await sql`insert into auth.users(email) values ('otro@example.com') returning id`;
  assert.equal((await sql`select provider from hashcod_shared.account_profiles where user_id = ${mail}`)[0].provider, 'email');
  const rls = await sql`select relrowsecurity from pg_class where relname = 'account_profiles'`; assert(rls[0].relrowsecurity, 'RLS is on');
  for (const role of ['anon', 'authenticated']) for (const priv of ['select', 'insert', 'update', 'delete']) {
    assert.equal((await sql`select has_table_privilege(${role}, 'hashcod_shared.account_profiles', ${priv}) as ok`)[0].ok, false, role + ' has no ' + priv);
  }
  await sql`delete from auth.users where id = ${id}`;
  assert.equal((await sql`select count(*)::int as n from hashcod_shared.account_profiles where user_id = ${id}`)[0].n, 0, 'the profile goes with the account');
  console.log('OK account profiles migration');
} finally { await sql.end(); } })().catch(e => { console.error(e); process.exit(1); });
