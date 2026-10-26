const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

async function main() {
  const build = path.resolve(__dirname, '../../center-empty-state-build');
  const esbuild = require(path.join(build, 'node_modules/esbuild'));
  const compiled = path.join(build, '.markdown-store-test.mjs');
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'hashcod-markdown-'));
  await esbuild.build({ entryPoints: [path.join(build, 'markdown-store.js')], outfile: compiled, bundle: true, packages: 'external', platform: 'node', format: 'esm', logLevel: 'silent' });
  const { PGlite } = await import(pathToFileURL(path.join(build, 'node_modules/@electric-sql/pglite/dist/index.js')));
  const { vector } = await import(pathToFileURL(path.join(build, 'node_modules/@electric-sql/pglite-pgvector/dist/index.js')));
  const { createMarkdownStore, openMarkdownStore } = await import(pathToFileURL(compiled));
  let store;
  try {
    await assert.rejects(() => openMarkdownStore('../other-account'), { code: 'INVALID' });
    const fullDisk = await createMarkdownStore({
      async exec() {},
      async query() { throw new DOMException('The quota has been exceeded.', 'QuotaExceededError'); },
      async close() {},
    });
    await assert.rejects(() => fullDisk.stats(), { code: 'QUOTA' });
    await fullDisk.close();
    store = await createMarkdownStore(new PGlite(directory, { extensions: { vector } }));
    const doc = await store.save({ title: 'Despliegue Python', content: '# Python Docker\n\nMigrar PostgreSQL y reiniciar Docker.' });
    const other = await store.save({ title: 'Receta de cocina', content: 'Tomates frescos con pasta y aceite de oliva.' });
    assert.equal((await store.list()).length, 2);
    assert.equal((await store.get(doc.id)).content, doc.content);
    const matches = await store.list('python docker');
    assert.equal(matches[0].id, doc.id, 'pgvector + ParadeDB cosine ranks matching content first');
    assert(matches[0].score > 0 && matches[0].score <= 1);
    const punctuation = await store.list('!!!');
    assert.deepEqual(punctuation, []);
    const changed = await store.save({ ...doc, expectedUpdatedAt: doc.updatedAt, content: 'Nueva versión de Python Docker.' });
    assert(changed.updatedAt > doc.updatedAt);
    await assert.rejects(() => store.save({ ...doc, expectedUpdatedAt: doc.updatedAt, content: 'Stale text' }), { code: 'CONFLICT' });
    await assert.rejects(() => store.save({ ...changed, content: 'No revision' }), { code: 'CONFLICT' });
    await assert.rejects(() => store.save({ title: '', content: 'x' }), { code: 'INVALID' });
    await assert.rejects(() => store.save({ title: 'x', content: '🔥'.repeat(262145) }), { code: 'INVALID' });
    await assert.rejects(() => store.save({ title: 'x', content: '\0' }), { code: 'INVALID' });
    await assert.rejects(() => store.get("'); DROP TABLE markdown_documents;--"), { code: 'INVALID' });
    const injection = await store.save({ title: "'); DROP TABLE markdown_documents;--", content: '`<script>alert(1)</script>`' });
    assert.equal((await store.get(injection.id)).title, injection.title);
    const stats = await store.stats();
    assert.equal(stats.count, 3);
    assert.equal(stats.documentBytes, [changed, other, injection].reduce((sum, item) => sum + Buffer.byteLength(item.title + item.content), 0));
    await store.close();
    await assert.rejects(() => store.list(), { code: 'CLOSED' });
    store = await createMarkdownStore(new PGlite(directory, { extensions: { vector } }));
    assert.equal((await store.get(doc.id)).content, changed.content, 'content persists across database restart');
    await store.remove(other.id);
    assert.equal(await store.get(other.id), null);
    assert.equal((await store.stats()).count, 2);
    console.log('PASS: local Markdown persistence, pgvector ranking, optimistic concurrency, SQL safety, UTF-8 bounds, quota error, stats and deletion');
  } finally {
    if (store) await store.close();
    await fs.rm(directory, { recursive: true, force: true });
    await fs.rm(compiled, { force: true });
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
