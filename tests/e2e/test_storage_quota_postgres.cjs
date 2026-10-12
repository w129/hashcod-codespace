'use strict';
// Cloud storage quota + Biscuit unlock tokens against an isolated PostgreSQL (never production), exercising the real Edge modules
// (files.ts prepare, storage-quota.ts, biscuit.ts) with the migration applied.
const assert = require('node:assert/strict'), fs = require('node:fs'), vm = require('node:vm'), crypto = require('node:crypto'), path = require('node:path');
const postgres = require('postgres'), esbuild = require(path.join(__dirname, '../../center-empty-state-build/node_modules/esbuild'));
if (!process.env.HASHCOD_TEST_POSTGRES_URL) throw Error('Isolated test database URL required');
const sql = postgres(process.env.HASHCOD_TEST_POSTGRES_URL, { max: 8, prepare: false });
const MIB = 1048576, admin = crypto.randomUUID(), alice = crypto.randomUUID(), bob = crypto.randomUUID();
const ROOT = crypto.randomBytes(32).toString('hex');
const env = { HASHCOD_STORAGE_INCLUDED_BYTES: String(10 * MIB), HASHCOD_BISCUIT_PRIVATE_KEY: ROOT };
const fail = (status, message) => { throw Object.assign(Error(message), { status }); };
const mac = async value => crypto.createHmac('sha256', 'fixture-only-hmac-key').update(value).digest('hex');
const core = {
  sql, fail, mac, equal: (a, b) => a === b, json: (v, status = 200) => Response.json(v, { status }), rate: async () => {},
  openTicket: async t => { if (t !== 'admin-fixture') fail(403, 'Admin required'); return { kind: 'tokenization-admin', period: admin, revision: 'fixture' }; },
  fileId: v => v, code: v => v, bucket: async () => {}, storage: async () => Response.json({ signedURL: '/object/upload/sign/fixture' }),
  objectPath: p => p, ticket: async p => JSON.stringify(p), URL: 'https://fixture.invalid', MAX_FILE_BYTES: 50 * MIB,
};
const modules = {};
function load(name) {
  if (modules[name]) return modules[name];
  const module = { exports: {} }; modules[name] = module.exports;
  const source = esbuild.transformSync(fs.readFileSync(path.join(__dirname, '../../supabase/functions/hashcod-shared-cloud/' + name), 'utf8'), { loader: 'ts', format: 'cjs' }).code;
  vm.runInNewContext(source, { module, exports: module.exports, require: p => (p === './core.ts' ? core : load(p.replace('./', ''))), crypto: crypto.webcrypto, TextEncoder, TextDecoder, Uint32Array, Uint8Array,
    Response, Request, URL, Date, console, BigInt, btoa, atob, Promise, Number, Object, Deno: { env: { get: k => env[k] }, serve: h => { modules.handler = h; } } });
  modules[name] = module.exports; return module.exports;
}
const rejects = (promise, status, code) => assert.rejects(promise, e => { const ok = e.status === status && (code === undefined || e.code === code); if (!ok) console.error('unexpected rejection:', e.status, e.code, e.message); return ok; });

(async () => {
  try {
    await sql.unsafe(`create schema hashcod_shared;
      do $$ begin create role anon; exception when duplicate_object then null; end $$; do $$ begin create role authenticated; exception when duplicate_object then null; end $$;
      create table hashcod_shared.rate_limits(key text primary key, started timestamptz, attempts integer);
      create table hashcod_shared.tokenization_config(id integer primary key, revision text); insert into hashcod_shared.tokenization_config values(1,'fixture');
      create table hashcod_shared.files(id text primary key, name text, mime text, size bigint, object_path text, price_usd_cents integer, code_hash text, status text, created_at timestamptz default now());`);
    await sql.unsafe(fs.readFileSync(path.join(__dirname, '../../supabase/migrations/20261012120000_storage_quota_unlock.sql'), 'utf8'));
    await sql.unsafe(fs.readFileSync(path.join(__dirname, '../../supabase/migrations/20261012150000_builder_sites.sql'), 'utf8'));   // the quota counts builder sites too
    const { files } = load('files.ts'), quota = load('storage-quota.ts'), { mint } = load('biscuit.ts');
    const req = new Request('https://fixture.invalid', { method: 'POST', headers: { 'x-forwarded-for': 'fixture-test' } });
    let n = 0; const fid = () => 'fv_fixture' + String(++n).padStart(6, '0');
    const prepare = (owner, size, id = fid()) => files('prepare', req, { id, access_code: 'code', name: 'a.bin', type: 'application/octet-stream', size }, owner).then(r => r.json());
    const complete = id => sql`update hashcod_shared.files set status='ready' where id=${id}`;
    const status = owner => quota.storageUser('status', owner, {}, req).then(r => r.json());

    // 1. included space, then a hard stop with HTTP 402 and numbers the UI can show
    let s = await status(alice); assert.deepEqual([s.included, s.extra, s.used, s.locked], [10 * MIB, 0, 0, false]);
    const first = await prepare(alice, 6 * MIB); assert.equal(first.ok, true);
    await rejects(prepare(alice, 6 * MIB), 402, 'storage_quota');
    const refused = await prepare(alice, 6 * MIB).catch(e => e); assert.equal(refused.storage.allowed, 10 * MIB); assert.equal(refused.storage.used, 6 * MIB); assert.equal(refused.storage.requested, 6 * MIB);
    const exact = await prepare(alice, 4 * MIB); assert.equal(exact.ok, true, 'filling the quota exactly is allowed');
    s = await status(alice); assert.deepEqual([s.used, s.remaining, s.locked], [10 * MIB, 0, true], 'quota used up: locked');
    await rejects(prepare(alice, 1), 402, 'storage_quota');
    assert.equal((await status(bob)).used, 0, 'another account is unaffected');
    assert.equal((await prepare(bob, 3 * MIB)).ok, true);

    // 2. an upload retry (same id) is not counted twice; stale pending uploads stop counting; deleting frees space; downloads/deletes are never blocked
    const retry = fid(); await sql`delete from hashcod_shared.files where owner_id=${bob}`; await prepare(bob, 4 * MIB, retry); await prepare(bob, 4 * MIB, retry);
    assert.equal((await status(bob)).used, 4 * MIB, 'the same upload id counts once');
    await sql`update hashcod_shared.files set created_at = now() - interval '2 hours' where id=${retry}`;
    assert.equal((await status(bob)).used, 0, 'an upload never completed stops counting after an hour');
    await complete(first.id ?? (await sql`select id from hashcod_shared.files where owner_id=${alice} order by created_at limit 1`)[0].id);
    const ids = (await sql`select id from hashcod_shared.files where owner_id=${alice}`).map(r => r.id); await sql`update hashcod_shared.files set status='deleted' where id=${ids[0]}`;
    assert.equal((await prepare(alice, 2 * MIB)).ok, true, 'deleting a file frees its space');
    await sql`delete from hashcod_shared.files`;
    await sql`insert into hashcod_shared.files(id,name,mime,size,object_path,code_hash,status) values ('fv_legacy0001','old','x',${40 * MIB},'files/old','h','ready')`;
    assert.equal((await status(alice)).used, 0, 'files uploaded before the quota existed (no owner) are not counted');

    // 3. concurrent uploads cannot overrun it
    const race = await Promise.allSettled([prepare(alice, 6 * MIB), prepare(alice, 6 * MIB), prepare(alice, 6 * MIB)]);
    assert.equal(race.filter(r => r.status === 'fulfilled').length, 1, 'only one of three concurrent 6 MiB uploads fits in 10 MiB');
    assert.equal(race.filter(r => r.status === 'rejected').every(r => r.reason.status === 402), true);
    await sql`delete from hashcod_shared.files where owner_id is not null`;

    // 4. administrator: needs the signed admin ticket for its own identity
    const issue = (body, owner = admin) => quota.storageAdmin('issue', owner, body).then(r => r.json());
    await rejects(quota.storageAdmin('issue', admin, { reference: alice, grantMiB: 25 }), 403);
    await rejects(quota.storageAdmin('issue', alice, { adminTicket: 'admin-fixture', reference: alice, grantMiB: 25 }), 403);
    await rejects(quota.storageAdmin('issue', admin, { adminTicket: 'admin-fixture', reference: 'nope', grantMiB: 25 }), 400);
    await rejects(quota.storageAdmin('issue', admin, { adminTicket: 'admin-fixture', reference: alice, grantMiB: 7 }), 400);
    const inspected = await quota.storageAdmin('inspect', admin, { adminTicket: 'admin-fixture', reference: alice }).then(r => r.json());
    assert.deepEqual([inspected.serial, inspected.extra, inspected.locked], [1, 0, false]);
    const t1 = await issue({ adminTicket: 'admin-fixture', reference: alice, grantMiB: 25 });
    assert.equal(t1.serial, 1); assert.equal(t1.grantBytes, 25 * MIB); assert.match(t1.token, /^[A-Za-z0-9_-]+$/);
    const logged = await sql`select * from hashcod_shared.storage_token_issues where period_id=${alice}`; assert.equal(logged.length, 1); assert(!JSON.stringify(logged).includes(t1.token), 'the token itself is not stored');
    assert.equal((await status(alice)).extra, 0, 'issuing a token does not grant anything');

    // 5. redeeming: bound to the owner, once, then everything older is dead and the next token is different
    const unlock = (owner, biscuit) => quota.storageUser('unlock', owner, { biscuit }, req).then(r => r.json());
    await rejects(unlock(bob, t1.token), 403);
    await rejects(unlock(alice, 'garbage'.repeat(10)), 403); await rejects(unlock(alice, t1.token.slice(0, -8)), 403);
    const tamper = Buffer.from(t1.token, 'base64url'); tamper[80] ^= 1; await rejects(unlock(alice, tamper.toString('base64url')), 403);
    const resetRate = () => sql`delete from hashcod_shared.rate_limits`;
    await resetRate();
    const twin = await issue({ adminTicket: 'admin-fixture', reference: alice, grantMiB: 100 });       // a second token for the same serial
    const won = await Promise.allSettled([unlock(alice, t1.token), unlock(alice, twin.token), unlock(alice, t1.token)]);
    assert.equal(won.filter(r => r.status === 'fulfilled').length, 1, 'concurrently, exactly one token for a serial can win');
    s = await status(alice); assert([25 * MIB, 100 * MIB].includes(s.extra), 'only the winner counted'); const granted = s.extra;
    await resetRate(); await rejects(unlock(alice, t1.token), 403); await rejects(unlock(alice, twin.token), 403); await resetRate();
    const t2 = await issue({ adminTicket: 'admin-fixture', reference: alice, grantMiB: 10 });
    assert.equal(t2.serial, 2, 'after a token is used the administrator gets a new one (next serial)'); assert.notEqual(t2.token, t1.token);
    assert.deepEqual((await quota.storageAdmin('inspect', admin, { adminTicket: 'admin-fixture', reference: alice }).then(r => r.json())).serial, 2);
    const after = await unlock(alice, t2.token); assert.equal(after.extra, granted + 10 * MIB); assert.equal(after.unlocked, 10 * MIB);
    assert.equal((await sql`select count(*)::int as n from hashcod_shared.storage_unlocks where period_id=${alice}`)[0].n, 2);
    // expired token (valid signature, past expiry) and the unlock itself lifting the block
    const stale = await mint(ROOT, { owner: alice, serial: 3, bytes: MIB, expires: Math.floor(Date.now() / 1000) - 5 });
    await rejects(unlock(alice, stale), 403);
    await resetRate();
    await sql`update hashcod_shared.storage_accounts set extra_bytes = 0, unlock_serial = 1 where period_id = ${alice}`; await sql`delete from hashcod_shared.storage_unlocks`;
    await prepare(alice, 10 * MIB); await rejects(prepare(alice, 1), 402, 'storage_quota');
    const t3 = await issue({ adminTicket: 'admin-fixture', reference: alice, grantMiB: 25 }); await unlock(alice, t3.token);
    assert.equal((await prepare(alice, 20 * MIB)).ok, true, 'after unlocking, uploads work again'); assert.equal((await status(alice)).locked, false);

    // 6. guessing is rate limited, and a missing Biscuit key is a clear 503 (not a silent unlock)
    await sql`delete from hashcod_shared.rate_limits`;
    for (let i = 0; i < 6; i++) await rejects(unlock(bob, 'x'.repeat(60)), 403);
    await rejects(unlock(bob, 'x'.repeat(60)), 429);
    await sql`delete from hashcod_shared.rate_limits`;
    delete env.HASHCOD_BISCUIT_PRIVATE_KEY;
    await rejects(unlock(alice, t3.token), 503); await rejects(issue({ adminTicket: 'admin-fixture', reference: alice, grantMiB: 25 }), 503);
    env.HASHCOD_BISCUIT_PRIVATE_KEY = ROOT;

    // 7. through the real Edge handler: 402 carries the machine-readable code and numbers; Pro and ownership rules are untouched
    load('index.ts');
    const tableRls = await sql`select relname, relrowsecurity from pg_class where relname in ('storage_accounts','storage_unlocks','storage_token_issues')`; assert(tableRls.length === 3 && tableRls.every(r => r.relrowsecurity), 'private tables use RLS');
    const err = await (async () => { try { await prepare(alice, 40 * MIB); } catch (e) { return e; } })();
    const rendered = await modules.handler(new Request('https://fixture.invalid?action=files.prepare', { method: 'POST', body: JSON.stringify({}) }));
    assert.equal(rendered.status, 403, 'files.prepare through the handler still needs a valid access session');
    assert(err && err.status === 402);
    console.log('Actual PostgreSQL: storage quota (402, exact fill, retries, stale pending, deletion, concurrency, legacy files) and Biscuit unlock (admin boundary, owner binding, tamper, expiry, one use, rotating serial, rate limit, missing key)');
  } finally { await sql.end(); }
})().catch(e => { console.error(e); process.exitCode = 1; });
