'use strict';
// Visual builder storage against an isolated PostgreSQL: ownership, revisions, publish/restore, free access and the shared storage quota
// (files + sites), including the Biscuit unlock. Uses the real Edge modules.
const assert = require('node:assert/strict'), fs = require('node:fs'), vm = require('node:vm'), crypto = require('node:crypto'), path = require('node:path');
const postgres = require('postgres'), esbuild = require(path.join(__dirname, '../../center-empty-state-build/node_modules/esbuild'));
if (!process.env.HASHCOD_TEST_POSTGRES_URL) throw Error('Isolated test database URL required');
const sql = postgres(process.env.HASHCOD_TEST_POSTGRES_URL, { max: 8, prepare: false });
const KB = 1024, MIB = 1048576, admin = crypto.randomUUID(), alice = crypto.randomUUID(), bob = crypto.randomUUID(), proUser = crypto.randomUUID();
const ROOT = crypto.randomBytes(32).toString('hex');
const env = { HASHCOD_STORAGE_INCLUDED_BYTES: String(300 * KB), HASHCOD_BISCUIT_PRIVATE_KEY: ROOT };
const fail = (status, message) => { throw Object.assign(Error(message), { status }); };
const mac = async value => crypto.createHmac('sha256', 'fixture-only-hmac-key').update(value).digest('hex');
const core = {
  sql, fail, mac, equal: (a, b) => a === b, json: (v, status = 200) => Response.json(v, { status }), rate: async () => {},
  openTicket: async t => { if (t !== 'admin-fixture') fail(403, 'Admin required'); return { kind: 'tokenization-admin', period: admin, revision: 'fixture' }; },
  fileId: v => v, code: v => v, bucket: async () => {}, storage: async () => Response.json({ signedURL: '/object/upload/sign/fixture' }), objectPath: p => p, ticket: async p => JSON.stringify(p), URL: 'https://fixture.invalid', MAX_FILE_BYTES: 50 * MIB,
};
const modules = {};
function load(name) {
  if (modules[name]) return modules[name];
  const module = { exports: {} }; modules[name] = module.exports;
  const source = esbuild.transformSync(fs.readFileSync(path.join(__dirname, '../../supabase/functions/hashcod-shared-cloud/' + name), 'utf8'), { loader: 'ts', format: 'cjs' }).code;
  vm.runInNewContext(source, { module, exports: module.exports, require: p => (p === './core.ts' ? core : load(p.replace('./', ''))), crypto: crypto.webcrypto, TextEncoder, TextDecoder, Uint32Array, Uint8Array, Response, Request, URL, Date, console, BigInt, btoa, atob, Promise, Number, Object, Math, JSON, Set,
    Deno: { env: { get: k => env[k] }, serve: h => { modules.handler = h; } } });
  modules[name] = module.exports; return module.exports;
}
const rejects = (promise, status, code) => assert.rejects(promise, e => { const ok = e.status === status && (code === undefined || e.code === code); if (!ok) console.error('unexpected rejection:', e.status, e.code, e.message); return ok; });

(async () => {
  try {
    await sql.unsafe(`create schema hashcod_shared;
      do $$ begin create role anon; exception when duplicate_object then null; end $$; do $$ begin create role authenticated; exception when duplicate_object then null; end $$;
      create table hashcod_shared.rate_limits(key text primary key, started timestamptz, attempts integer);
      create table hashcod_shared.tokenization_config(id integer primary key, revision text); insert into hashcod_shared.tokenization_config values(1,'fixture');
      create table hashcod_shared.access_periods(id uuid primary key, days integer, expires_at bigint);
      create table hashcod_shared.subscriptions(period_id uuid primary key, plan text, expires_at timestamptz);
      create table hashcod_shared.files(id text primary key, name text, mime text, size bigint, object_path text, price_usd_cents integer, code_hash text, status text, created_at timestamptz default now());`);
    for (const m of ['20261012120000_storage_quota_unlock.sql', '20261012150000_builder_sites.sql', '20261014120000_free_trial.sql']) await sql.unsafe(fs.readFileSync(path.join(__dirname, '../../supabase/migrations/' + m), 'utf8'));
    const { builder } = load('builder.ts'), quota = load('storage-quota.ts'), { files } = load('files.ts'), M = load('builder-model.ts');
    const req = new Request('https://fixture.invalid', { method: 'POST', headers: { 'x-forwarded-for': 'fixture-test' } });
    const call = (owner, action, body = {}) => builder(action, owner, body, req).then(r => r.json());
    const used = owner => quota.storageUser('status', owner, {}, req).then(r => r.json());
    const siteWith = (kb, name = 'Sitio') => { const s = M.emptySite(name); s.pages[0].root.c = Array.from({ length: Math.ceil(kb * KB / 4900) }, () => M.newNode('p', { text: 'x'.repeat(4800) })); return s; };

    // 1. create / list / get, owner isolation, sanitised storage
    const hostile = M.emptySite('Hostil'); hostile.pages[0].root.c = [{ id: 'n1', t: 'script', text: 'alert(1)' }, { id: 'n2', t: 'a', text: 'x', a: { href: 'javascript:alert(1)' } }, { id: 'n3', t: 'p', text: 'ok', s: { base: { color: 'red; x:y', display: 'flex' } } }];
    const made = await call(alice, 'create', { data: hostile });
    assert.equal(made.ok, true); const id = made.site.id; assert.equal(made.site.revision, 1); assert.equal(made.site.name, 'Hostil');
    const kids = made.data.pages[0].root.c; assert.deepEqual(kids.map(k => k.t), ['a', 'p']); assert(!kids[0].a?.href, 'javascript: dropped'); assert.deepEqual(kids[1].s, { base: { display: 'flex' } }, 'only valid declarations stored');
    assert.equal((await call(alice, 'list')).sites.length, 1);
    await rejects(call(bob, 'get', { id }), 404); await rejects(call(bob, 'save', { id, revision: 1, data: hostile }), 404); await rejects(call(bob, 'delete', { id }), 404); await rejects(call(bob, 'publish', { id, revision: 1 }), 404);
    assert.equal((await call(bob, 'list')).sites.length, 0, 'another owner sees nothing');
    await rejects(call(alice, 'get', { id: 'not-a-uuid' }), 400); await rejects(call(alice, 'create', { data: { pages: [] } }), 400); await rejects(call(alice, 'save', { id, revision: 0, data: hostile }), 400);

    // 2. saving: revisions (optimistic concurrency), size counted in the shared quota
    const got = await call(alice, 'get', { id }); const edited = { ...got.data, name: 'Renombrado' };
    const saved = await call(alice, 'save', { id, revision: 1, data: edited }); assert.equal(saved.site.revision, 2); assert.equal(saved.site.name, 'Renombrado');
    await rejects(call(alice, 'save', { id, revision: 1, data: edited }), 409);                                // stale tab
    const race = await Promise.allSettled([call(alice, 'save', { id, revision: 2, data: edited }), call(alice, 'save', { id, revision: 2, data: edited })]);
    assert.equal(race.filter(r => r.status === 'fulfilled').length, 1, 'concurrent saves from the same revision: one wins'); assert.equal(race.find(r => r.status === 'rejected').reason.status, 409);
    const u0 = await used(alice); assert(u0.used > 0 && u0.used === Number((await call(alice, 'list')).sites[0].size), 'the site size is what counts'); assert.equal(u0.locked, false);

    // 3. quota (300 KB here): files and sites share it; growing is refused with the machine-readable 402, shrinking/deleting never is
    await sql`delete from hashcod_shared.builder_sites`;
    const big = await call(alice, 'create', { data: siteWith(150, 'Grande') }); assert(big.site.size > 140 * KB);
    const prep = await files('prepare', req, { id: 'fv_fixture000001', access_code: 'c', name: 'a.bin', type: 'application/octet-stream', size: 120 * KB }, alice).then(r => r.json()); assert.equal(prep.ok, true, 'a file fits next to the site');
    await rejects(files('prepare', req, { id: 'fv_fixture000002', access_code: 'c', name: 'b.bin', type: 'x', size: 60 * KB }, alice), 402, 'storage_quota');
    let refused; try { await call(alice, 'save', { id: big.site.id, revision: 1, data: siteWith(250) }); } catch (e) { refused = e; }
    assert(refused && refused.status === 402 && refused.code === 'storage_quota' && refused.storage.allowed === 300 * KB && refused.storage.requested > 90 * KB, '402 with the numbers for the unlock dialog');
    await rejects(call(alice, 'create', { data: siteWith(100) }), 402, 'storage_quota');
    assert.equal((await used(alice)).locked, false, 'room for a little more'); const small = await call(alice, 'save', { id: big.site.id, revision: 1, data: siteWith(10, 'Pequeño') }); assert(small.site.size < 20 * KB, 'shrinking is always allowed');
    assert.equal((await call(alice, 'save', { id: big.site.id, revision: 2, data: siteWith(40, 'Mediano') })).ok, true, 'and the freed space can be used again');
    const other = await call(bob, 'create', { data: siteWith(250, 'De Bob') }); assert.equal(other.ok, true, 'quotas are per owner');
    await call(alice, 'delete', { id: big.site.id }); const afterDelete = await used(alice); assert.equal(afterDelete.used, 120 * KB, 'deleting a site frees its space (the pending file remains)');

    // 4. publish / versions / restore (three versions max; publishing duplicates data and that is counted)
    await sql`delete from hashcod_shared.files`; await sql`delete from hashcod_shared.builder_sites`;
    let s = await call(alice, 'create', { data: siteWith(5, 'v0') }), sid = s.site.id, rev = s.site.revision;
    const draftOnly = s.site.size;
    for (let i = 1; i <= 5; i++) {
      const edit = await call(alice, 'save', { id: sid, revision: rev, data: siteWith(5, 'v' + i) }); rev = edit.site.revision;
      const pub = await call(alice, 'publish', { id: sid, revision: rev }); rev = pub.site.revision; assert(pub.site.publishedAt);
    }
    const state = await call(alice, 'get', { id: sid }); assert.equal(state.versions.length, 3, 'only the last three earlier versions are kept'); assert.equal(state.data.name, 'v5'); assert(state.published.pages >= 1);
    assert(state.site.size > draftOnly * 4, 'draft + published + versions all count');
    const old = await call(alice, 'version', { id: sid, version: 0 }); assert.equal(old.data.name, 'v4'); await rejects(call(alice, 'version', { id: sid, version: 9 }), 404);
    const restored = await call(alice, 'restore', { id: sid, revision: rev, version: 0 }); assert.equal(restored.data.name, 'v4'); assert.equal(restored.site.name, 'v4'); rev = restored.site.revision;
    await rejects(call(alice, 'restore', { id: sid, revision: rev, version: 7 }), 404); await rejects(call(alice, 'publish', { id: sid, revision: rev - 1 }), 409);

    // 5. at most 20 sites
    await sql`delete from hashcod_shared.builder_sites`; await sql`update hashcod_shared.storage_accounts set extra_bytes = 0`;
    for (let i = 0; i < 20; i++) await call(bob, 'create', { data: M.emptySite('s' + i) });
    await rejects(call(bob, 'create', { data: M.emptySite('uno más') }), 409);

    // 6. the Biscuit unlock raises the quota for sites too
    await sql`delete from hashcod_shared.builder_sites`;
    const filler = await call(alice, 'create', { data: siteWith(250, 'Casi lleno') });
    await rejects(call(alice, 'create', { data: siteWith(120) }), 402, 'storage_quota');
    const token = await quota.storageAdmin('issue', admin, { adminTicket: 'admin-fixture', reference: alice, grantMiB: 10 }).then(r => r.json());
    await sql`delete from hashcod_shared.rate_limits`; await quota.storageUser('unlock', alice, { biscuit: token.token }, req);
    assert.equal((await call(alice, 'create', { data: siteWith(500, 'Tras pagar') })).ok, true, 'paying more space lets the user build again'); void filler;

    // 7. through the real handler: free periods can build (no Pro needed), files still need Pro; a made-up session is refused
    load('index.ts');
    const periodToken = async id => id + '.' + await mac('period|' + id);
    await sql`insert into hashcod_shared.access_periods(id, days, expires_at) values (${proUser}, 10, floor(extract(epoch from now()))::bigint + 86400)`;
    const asFree = async (action, body = {}) => modules.handler(new Request('https://fixture.invalid?action=' + action, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token: await periodToken(proUser), ...body }) }));
    const listed = await asFree('builder.list'); assert.equal(listed.status, 200); assert.deepEqual((await listed.json()).sites, []);
    const createdFree = await asFree('builder.create', { data: M.emptySite('Gratis') }); assert.equal(createdFree.status, 200, 'a free access period can build');
    const denied = await asFree('files.prepare', { id: 'fv_fixture000009', access_code: 'c', name: 'a', size: 1 }); assert.equal(denied.status, 403, 'cloud files still need Pro');
    const forged = await modules.handler(new Request('https://fixture.invalid?action=builder.list', { method: 'POST', body: JSON.stringify({ token: proUser + '.' + 'f'.repeat(64) }) })); assert.equal(forged.status, 403);
    const noToken = await modules.handler(new Request('https://fixture.invalid?action=builder.list', { method: 'POST', body: '{}' })); assert.equal(noToken.status, 403);
    const tooBig = await asFree('builder.create', { data: siteWith(1900) }); assert.equal(tooBig.status, 400, 'over the per-site limit');
    const rls = await sql`select relrowsecurity from pg_class where relname = 'builder_sites'`; assert(rls[0].relrowsecurity, 'private table uses RLS');
    console.log('Actual PostgreSQL: builder sites (ownership, sanitising, revisions, publish/restore, 20-site limit, free access) and the shared storage quota with Biscuit unlock');
  } finally { await sql.end(); }
})().catch(e => { console.error(e); process.exitCode = 1; });
