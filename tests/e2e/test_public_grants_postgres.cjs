'use strict';
// The public-schema grants migration, against the isolated test PostgreSQL (never production): anon/authenticated lose every privilege on the platform's public tables, the
// service role keeps its own, tables that do not exist are skipped, and it can run twice.
const assert = require('node:assert/strict'), fs = require('node:fs');
const postgres = require('postgres');
if (!process.env.HASHCOD_TEST_POSTGRES_URL) throw Error('Isolated test database URL required');
const sql = postgres(process.env.HASHCOD_TEST_POSTGRES_URL, { max: 1, prepare: false });
(async () => { try {
  await sql.unsafe(`do $$ begin if not exists (select from pg_roles where rolname='anon') then create role anon; end if; if not exists (select from pg_roles where rolname='authenticated') then create role authenticated; end if; end $$; create role service_role;
    create table public.l8_app_states(id int); create table public.l8_chat_messages(id int);
    grant all on public.l8_app_states, public.l8_chat_messages to anon, authenticated, service_role;`);
  const migration = fs.readFileSync('supabase/migrations/20261016130000_revoke_public_api_grants.sql', 'utf8');
  await sql.unsafe(migration); await sql.unsafe(migration);
  for (const table of ['l8_app_states', 'l8_chat_messages']) {
    assert.equal((await sql`select relrowsecurity from pg_class where relname = ${table}`)[0].relrowsecurity, true, table + ' has RLS');
    for (const role of ['anon', 'authenticated']) for (const priv of ['select', 'insert', 'update', 'delete']) assert.equal((await sql`select has_table_privilege(${role}, ${'public.' + table}, ${priv}) as ok`)[0].ok, false, `${role} has no ${priv} on ${table}`);
    assert.equal((await sql`select has_table_privilege('service_role', ${'public.' + table}, 'select') as ok`)[0].ok, true, 'the server keeps its access');
  }
  console.log('OK public grants migration');
} finally { await sql.end(); } })().catch(e => { console.error(e); process.exit(1); });
