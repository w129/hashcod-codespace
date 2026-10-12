'use strict';
// Visual builder review against an isolated PostgreSQL: owner comments and replies, review links (hashed token, expiry, revoke, read-only), public comments and caps.
// Uses the real Edge modules.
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
      create table hashcod_shared.files(id text primary key, name text, mime text, size bigint, object_path text, price_usd_cents integer, code_hash text, status text, created_at timestamptz default now());`);
    for (const m of ['20261012120000_storage_quota_unlock.sql', '20261012150000_builder_sites.sql', '20261013120000_builder_review.sql']) await sql.unsafe(fs.readFileSync(path.join(__dirname, '../../supabase/migrations/' + m), 'utf8'));
    const { builder } = load('builder.ts'), review = load('builder-review.ts'), M = load('builder-model.ts');
    const req = new Request('https://fixture.invalid', { method: 'POST', headers: { 'x-forwarded-for': 'fixture-test' } });
    const call = (owner, action, body = {}) => builder(action, owner, body, req).then(r => r.json());
    const pub = (action, body = {}) => review.reviewPublic(action, body, req).then(r => r.json());
    const GET = new Request('https://fixture.invalid', { method: 'GET' });

    const site = M.emptySite('Con comentarios'); site.pages[0].root.c = [M.newNode('h1', { text: 'Hola' })];
    const made = await call(alice, 'create', { data: site }), id = made.site.id, pageId = made.data.pages[0].id, nodeId = made.data.pages[0].root.c[0].id;

    // 1. owner: comment, reply (always to the top level), resolve, delete (cascades), isolation, plain text, caps on text
    const c1 = (await call(alice, 'comment', { id, node: nodeId, page: pageId, body: '  Revisar <b>este</b> título  ' })).comment;
    assert.equal(c1.body, 'Revisar <b>este</b> título', 'plain text, trimmed (escaped when shown)'); assert.equal(c1.byOwner, true); assert.equal(c1.author, 'Propietario'); assert.equal(c1.node, nodeId); assert.equal(c1.done, false);
    const r1 = (await call(alice, 'comment', { id, parent: c1.id, body: 'Respuesta' })).comment; assert.equal(r1.parent, c1.id); assert.equal(r1.node, nodeId, 'a reply inherits the element of its thread');
    const r2 = (await call(alice, 'comment', { id, parent: r1.id, body: 'Respuesta a la respuesta' })).comment; assert.equal(r2.parent, c1.id, 'a reply to a reply stays in the same thread');
    assert.equal((await call(alice, 'comment', { id, node: '"><x', page: 'zz', body: 'x'.repeat(900) })).comment.body.length, 500, 'text capped at 500'); const dirty = (await call(alice, 'comments', { id })).comments.at(-1); assert.equal(dirty.node, '', 'a hostile node id is dropped'); assert.equal(dirty.page, '');
    await rejects(call(alice, 'comment', { id, body: '   ' }), 400); await rejects(call(alice, 'comment', { id: 'nope', body: 'x' }), 400); await rejects(call(alice, 'comment', { id, parent: crypto.randomUUID(), body: 'x' }), 404);
    for (const action of ['comments', 'comment', 'comment.done', 'comment.delete', 'share.create']) await rejects(call(bob, action, { id, body: 'x', cid: c1.id, parent: c1.id }), 404);        // another owner: nothing
    assert.equal((await call(alice, 'comment.done', { id, cid: c1.id, done: true })).comment.done, true); assert.equal((await call(alice, 'comment.done', { id, cid: c1.id, done: false })).comment.done, false);
    await rejects(call(bob, 'comment.done', { id: (await call(bob, 'create', { data: site })).site.id, cid: c1.id, done: true }), 404);       // a comment id of another site is not reachable through my site
    const del = await call(alice, 'comment.delete', { id, cid: c1.id }); assert.equal(del.id, c1.id);
    assert.equal((await sql`select count(*)::int as n from hashcod_shared.builder_comments where id in (${r1.id}, ${r2.id})`)[0].n, 0, 'deleting a comment deletes its replies');

    // 2. review links: random token shown once, only a keyed hash is stored
    const shared = await call(alice, 'share.create', { id, label: 'Cliente', days: 7 }); assert.match(shared.token, /^[A-Za-z0-9_-]{43}$/); assert.equal(shared.share.canComment, true);
    const stored = await sql`select * from hashcod_shared.builder_reviews`; assert.equal(stored.length, 1); assert(!JSON.stringify(stored[0]).includes(shared.token), 'the token itself is never stored'); assert.equal(stored[0].token_hash, await mac('builder-review|' + shared.token));
    assert(new Date(stored[0].expires_at) > new Date(Date.now() + 6 * 86400000) && new Date(stored[0].expires_at) < new Date(Date.now() + 8 * 86400000), 'expires in 7 days');
    assert.equal((await call(alice, 'share.create', { id, days: 9999 })).share.expiresAt > new Date(Date.now() + 59 * 86400000).toISOString(), true); assert((await sql`select max(expires_at) as m from hashcod_shared.builder_reviews`)[0].m < new Date(Date.now() + 61 * 86400000), 'capped at 60 days');

    // 3. whoever holds the link reads the draft and comments; nothing else
    const view = await pub('review.view', { review: shared.token }); assert.equal(view.ok, true); assert.equal(view.name, 'Con comentarios'); assert.equal(view.data.pages[0].root.c[0].text, 'Hola'); assert.equal(view.canComment, true);
    assert(!JSON.stringify(view).includes(alice) && !JSON.stringify(view).includes('owner_id'), 'no owner identity leaks'); assert.deepEqual(Object.keys(view).sort(), ['canComment', 'comments', 'data', 'expiresAt', 'name', 'ok']);
    for (const bad of [undefined, '', 'x'.repeat(43), 'A'.repeat(42), shared.token + 'A', shared.token.slice(1) + '=', { toString: () => shared.token }]) await rejects(pub('review.view', { review: bad }), 404);
    await rejects(review.reviewPublic('review.view', { review: shared.token }, GET), 405); await rejects(pub('review.nothing', { review: shared.token }), 400);
    const rc = (await pub('review.comment', { review: shared.token, author: ' Marta <img src=x> ', node: nodeId, page: pageId, body: 'Cambiar el titular' })).comment;
    assert.equal(rc.author, 'Marta <img src=x>'); assert.equal(rc.byOwner, false); assert.equal(rc.node, nodeId);
    const rr = (await pub('review.comment', { review: shared.token, author: 'Marta', parent: rc.id, body: 'Gracias' })).comment; assert.equal(rr.parent, rc.id);
    await rejects(pub('review.comment', { review: shared.token, author: '', body: 'x' }), 400); await rejects(pub('review.comment', { review: shared.token, author: 'M', body: '' }), 400); await rejects(pub('review.comment', { review: shared.token, author: 'M', parent: crypto.randomUUID(), body: 'x' }), 404);
    const other = (await call(bob, 'create', { data: site })).site.id; const foreign = (await call(bob, 'comment', { id: other, body: 'ajeno' })).comment.id;
    await rejects(pub('review.comment', { review: shared.token, author: 'M', parent: foreign, body: 'x' }), 404);                  // cannot reply into another site's thread
    assert.equal((await call(alice, 'comments', { id })).comments.filter(c => !c.byOwner).length, 2, 'the owner sees the reviewer\'s comments'); assert.equal((await call(alice, 'comments', { id })).shares.length, 2);

    // 4. read-only link, revoke, expiry, caps
    const ro = await call(alice, 'share.create', { id, canComment: false, label: 'Solo lectura' }); assert.equal((await pub('review.view', { review: ro.token })).canComment, false);
    await rejects(pub('review.comment', { review: ro.token, author: 'M', body: 'x' }), 403);
    await call(alice, 'share.revoke', { id, sid: ro.share.id }); await rejects(pub('review.view', { review: ro.token }), 404); await rejects(call(bob, 'share.revoke', { id, sid: shared.share.id }), 404);
    await sql`update hashcod_shared.builder_reviews set expires_at = now() - interval '1 second' where id = ${shared.share.id}`; await rejects(pub('review.view', { review: shared.token }), 404);
    const live = await call(alice, 'share.create', { id }); const links = []; for (let i = 0; i < 8; i++) links.push(await call(alice, 'share.create', { id }));
    await rejects(call(alice, 'share.create', { id }), 409); await call(alice, 'share.revoke', { id, sid: links[0].share.id }); await call(alice, 'share.create', { id });                // 10 active at most; revoking frees a slot
    const linkRow = (await sql`select id from hashcod_shared.builder_reviews where token_hash = ${await mac('builder-review|' + live.token)}`)[0].id;
    await sql`insert into hashcod_shared.builder_comments(site_id, review_id, author, body) select ${id}, ${linkRow}, 'bulk', 'x' from generate_series(1, 99)`;
    await pub('review.comment', { review: live.token, author: 'M', body: 'cuenta 100' }); await rejects(pub('review.comment', { review: live.token, author: 'M', body: 'excede' }), 409);   // 99 + 1 = 100 for this link
    await sql`update hashcod_shared.builder_comments set review_id = null where review_id = ${linkRow}`; const total = Number((await sql`select count(*)::int as n from hashcod_shared.builder_comments where site_id = ${id}`)[0].n);
    await sql`insert into hashcod_shared.builder_comments(site_id, author, body) select ${id}, 'bulk', 'x' from generate_series(1, ${400 - total})`; await rejects(call(alice, 'comment', { id, body: 'sobra' }), 409);

    // 5. deleting the site removes links and comments
    await call(alice, 'delete', { id }); assert.equal((await sql`select count(*)::int as n from hashcod_shared.builder_reviews where site_id = ${id}`)[0].n, 0); assert.equal((await sql`select count(*)::int as n from hashcod_shared.builder_comments where site_id = ${id}`)[0].n, 0);
    await rejects(pub('review.view', { review: live.token }), 404);
    console.log('Actual PostgreSQL: owner comments and threads, review links (hashed, expiring, revocable, read-only), public comments, isolation and caps');
  } finally { await sql.end(); }
})().catch(error => { console.error(error); process.exit(1); });
