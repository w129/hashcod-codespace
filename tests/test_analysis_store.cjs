const { test, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { webcrypto } = require('node:crypto');
const { join } = require('node:path');

const source = readFileSync(join(__dirname, '../center-empty-state-build/analysis-store.js'), 'utf8');
let sequence = 0;
const load = () => import(`data:text/javascript;base64,${Buffer.from(source).toString('base64')}#${sequence++}`);
const originalIDB = Object.getOwnPropertyDescriptor(globalThis, 'indexedDB');
const originalCrypto = Object.getOwnPropertyDescriptor(globalThis, 'crypto');
const valid = { title: ' Análisis inicial ', summary: ' De qué trata ', description: ' Detalles ' };
const image = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aP1sAAAAASUVORK5CYII=';

beforeEach(() => {
  Object.defineProperty(globalThis, 'indexedDB', { value: undefined, writable: true, configurable: true });
  Object.defineProperty(globalThis, 'crypto', { value: webcrypto, writable: true, configurable: true });
});
after(() => {
  if (originalIDB) Object.defineProperty(globalThis, 'indexedDB', originalIDB);
  else delete globalThis.indexedDB;
  if (originalCrypto) Object.defineProperty(globalThis, 'crypto', originalCrypto);
  else delete globalThis.crypto;
});

// A narrow event-driven adapter: successful requests and transaction commit are
// separate events. This catches premature UI success without a test dependency.
function fakeDatabase({ records = [], failCommit = false, pauseCommit = false } = {}) {
  let rows = [...records];
  let release;
  let notifyAdd;
  const addSucceeded = new Promise(resolve => { notifyAdd = resolve; });
  const queue = [];
  let busy = false;
  function pump() {
    if (busy || !queue.length) return;
    busy = true;
    queue.shift()();
  }
  const finish = () => { busy = false; queueMicrotask(pump); };
  const db = {
    close() {},
    objectStoreNames: { contains: () => true },
    transaction(name, mode) {
      assert.equal(name, 'analyses');
      let operation;
      let request;
      let added;
      let aborted = false;
      const tx = {
        objectStore() {
          return {
            getAll() { operation = 'all'; return (request = {}); },
            count() { operation = 'count'; return (request = {}); },
            add(value) {
              assert.equal(mode, 'readwrite');
              added = structuredClone(value);
              notifyAdd();
              return {};
            },
          };
        },
        abort() {
          aborted = true;
          queueMicrotask(() => { tx.onabort?.(); finish(); });
        },
      };
      queue.push(() => {
        request.result = operation === 'all' ? structuredClone(rows) : rows.length;
        request.onsuccess?.();
        if (aborted) return;
        const commit = () => {
          if (failCommit && added) {
            tx.error = { name: 'QuotaExceededError' };
            tx.onabort?.();
          } else {
            if (added) rows.push(added);
            tx.oncomplete?.();
          }
          finish();
        };
        if (pauseCommit && added) release = commit;
        else queueMicrotask(commit);
      });
      queueMicrotask(pump);
      return tx;
    },
  };
  return {
    indexedDB: { open(name, version) {
      assert.equal(name, 'hashcod-analysis-library');
      assert.equal(version, 1);
      const request = { result: db };
      queueMicrotask(() => request.onsuccess?.());
      return request;
    } },
    addSucceeded,
    releaseCommit: () => release(),
    rows: () => rows,
  };
}

test('normalizes only allowed fields and creates fresh secure identifiers', async () => {
  const { normalizeAnalysis, LIMITS } = await load();
  const record = normalizeAnalysis({ ...valid, image, id: 'untrusted', createdAt: 1, extra: 'omit' });
  assert.equal(record.title, 'Análisis inicial');
  assert.equal(record.summary, 'De qué trata');
  assert.equal(record.description, 'Detalles');
  assert.equal(record.image, image);
  assert.match(record.id, /^[a-f0-9-]{36}$/);
  assert.notEqual(record.id, normalizeAnalysis(valid).id);
  assert.ok(record.createdAt > 1);
  assert.equal(record.extra, undefined);
  assert.equal(normalizeAnalysis({ title: 'A', summary: 'B' }).description, '');
  assert.equal(normalizeAnalysis({ title: 'A', summary: 'B' }).image, '');
  assert.equal(Object.isFrozen(LIMITS), true);
});

test('rejects missing fields, non-text inputs, oversized text and unsafe images', async () => {
  const { normalizeAnalysis, LIMITS } = await load();
  for (const input of [null, [], {}, { ...valid, title: ' ' }, { ...valid, summary: '' }, { ...valid, title: 123 }]) {
    assert.throws(() => normalizeAnalysis(input));
  }
  for (const key of ['title', 'summary', 'description']) {
    assert.throws(() => normalizeAnalysis({ ...valid, [key]: 'a'.repeat(LIMITS[key] + 1) }), /caracteres/);
  }
  for (const value of ['https://example.com/a.png', 'data:image/svg+xml;base64,PHN2Zy8+', 'data:image/png;base64,abc', 'data:image/png;base64,a===', 45]) {
    assert.throws(() => normalizeAnalysis({ ...valid, image: value }));
  }
  const tooLarge = `data:image/png;base64,${Buffer.alloc(LIMITS.image + 1).toString('base64')}`;
  assert.throws(() => normalizeAnalysis({ ...valid, image: tooLarge }), /2 MB/);
  const atLimit = `data:image/png;base64,${Buffer.alloc(LIMITS.image).toString('base64')}`;
  assert.equal(normalizeAnalysis({ ...valid, image: atLimit }).image, atLimit);
});

test('fails explicitly when persistence or secure ID generation is unavailable', async () => {
  const store = await load();
  await assert.rejects(store.listAnalyses(), /navegador/);
  await assert.rejects(store.saveAnalysis(valid), /navegador/);
  const fake = fakeDatabase();
  globalThis.indexedDB = fake.indexedDB;
  await store.saveAnalysis(valid); // A transient open failure can be retried.
  assert.equal(fake.rows().length, 1);
  globalThis.crypto = undefined;
  assert.throws(() => store.normalizeAnalysis(valid), /identificador seguro/);
});

test('reports success only after commit and lists persisted records newest first', async () => {
  const fake = fakeDatabase({ pauseCommit: true, records: [{ id: 'older', createdAt: 1 }] });
  globalThis.indexedDB = fake.indexedDB;
  const store = await load();
  let saved = false;
  const pending = store.saveAnalysis(valid).then(record => { saved = true; return record; });
  await fake.addSucceeded;
  await Promise.resolve();
  assert.equal(saved, false);
  assert.equal(fake.rows().length, 1);
  fake.releaseCommit();
  const record = await pending;
  assert.deepEqual(await store.listAnalyses(), [record, { id: 'older', createdAt: 1 }]);
});

test('rejects commit failures without reporting a saved record', async () => {
  const fake = fakeDatabase({ failCommit: true });
  globalThis.indexedDB = fake.indexedDB;
  const store = await load();
  await assert.rejects(store.saveAnalysis(valid), /espacio suficiente/);
  assert.deepEqual(await store.listAnalyses(), []);
});

test('counts and inserts atomically at the 200-card capacity', async () => {
  const fake = fakeDatabase({ records: Array.from({ length: 199 }, (_, i) => ({ id: `existing-${i}`, createdAt: i })) });
  globalThis.indexedDB = fake.indexedDB;
  const store = await load();
  const results = await Promise.allSettled([store.saveAnalysis(valid), store.saveAnalysis(valid)]);
  assert.equal(results.filter(result => result.status === 'fulfilled').length, 1);
  assert.match(results.find(result => result.status === 'rejected').reason.message, /200 fichas/);
  assert.equal(fake.rows().length, 200);
});
