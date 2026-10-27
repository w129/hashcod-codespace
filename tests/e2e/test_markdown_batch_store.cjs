const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const { pathToFileURL } = require('node:url');
const root = path.resolve(__dirname, '../..');
const buildRoot = path.join(root, 'center-empty-state-build');
const esbuild = require(path.join(buildRoot, 'node_modules/esbuild'));
const { PGlite } = require(path.join(buildRoot, 'node_modules/@electric-sql/pglite'));
const { vector } = require(path.join(buildRoot, 'node_modules/@electric-sql/pglite-pgvector'));
const bundle = path.join(buildRoot, `.markdown-batch-test-${process.pid}.mjs`);

async function main() {
  await esbuild.build({ entryPoints: [path.join(buildRoot, 'markdown-store.js')], bundle: true, platform: 'node', format: 'esm', packages: 'external', outfile: bundle });
  const { createMarkdownStore } = await import(pathToFileURL(bundle));
  const database = new PGlite({ extensions: { vector } });
  await database.waitReady;
  let flushes = 0;
  const client = new Proxy(database, { get(target, property) {
    if (property === 'syncToFs') return async (...args) => { flushes++; return target.syncToFs(...args); };
    const value = Reflect.get(target, property, target);
    return typeof value === 'function' ? value.bind(target) : value;
  } });
  const store = await createMarkdownStore(client);
  try {
    const original = await store.save({ title: 'Documento existente', content: 'Contenido anterior' });
    const previousFlushes = flushes;
    const imported = await store.importDocuments([
      { title: '  Documento existente  ', content: 'Documento nuevo' },
      { title: 'Documento existente', content: '# Otro nuevo\n\nEspañol 🚀' },
    ]);
    assert.equal(imported.count, 2);
    assert.equal(new Set(imported.ids).size, 2);
    assert(!imported.ids.includes(original.id));
    assert.equal(flushes - previousFlushes, 1, 'one explicit durable flush after batch commit');
    assert.deepEqual(await store.get(original.id), original, 'existing version is unchanged');
    assert.equal((await store.get(imported.ids[0])).title, 'Documento existente');
    assert.equal((await store.get(imported.ids[1])).content, '# Otro nuevo\n\nEspañol 🚀');
    assert.equal((await store.stats()).count, 3);

    const rejected = [
      [], null, [{ title: 'Valido', content: 'Keep' }, { title: '', content: 'Bad' }],
      [{ title: 'x'.repeat(121), content: 'Bad' }],
      [{ title: 'Nulo', content: 'A\0B' }],
      [{ title: 'Nulo\0', content: 'Bad' }],
      [{ title: 'Unicode', content: 'é'.repeat(524289) }],
      Array.from({ length: 201 }, () => ({ title: 'x', content: 'y' })),
      Array.from({ length: 16 }, () => ({ title: 'x', content: 'a'.repeat(1024 * 1024) })),
    ];
    for (const items of rejected) {
      const before = flushes;
      await assert.rejects(store.importDocuments(items), error => error.code === 'INVALID');
      assert.equal((await store.stats()).count, 3, 'invalid batches insert no documents');
      assert.equal(flushes, before, 'invalid batches do not flush');
    }
    await database.exec("ALTER TABLE markdown_documents ADD CONSTRAINT batch_test_reject CHECK (title <> 'SQL_REJECT')");
    const before = flushes;
    await assert.rejects(store.importDocuments([{ title: 'First row', content: 'Must rollback' }, { title: 'SQL_REJECT', content: 'Second row rejects' }]), error => error.code === 'STORAGE');
    assert.equal((await store.stats()).count, 3, 'database error rolls back the whole batch');
    assert.equal(flushes, before);
    const next = await store.importDocuments([{ title: 'After rollback', content: 'Working again' }]);
    assert.equal(next.count, 1);
    assert.equal((await store.stats()).count, 4);
    const changed = await store.save({ ...original, content: 'Edición posterior', expectedUpdatedAt: original.updatedAt });
    assert.equal(changed.content, 'Edición posterior');
    assert(changed.updatedAt > original.updatedAt);
    await assert.rejects(store.save({ ...original, content: 'Stale', expectedUpdatedAt: original.updatedAt }), error => error.code === 'CONFLICT');
    console.log('PASS: real PGlite/pgvector batch creates fresh IDs, preserves documents, validates UTF-8 limits and rolls back SQL errors');
  } finally { await store.close(); }
}

main().catch(error => { console.error(error); process.exitCode = 1; }).finally(() => { fs.rmSync(bundle, { force: true }); });
