const assert = require('node:assert/strict');
const path = require('node:path');
const vm = require('node:vm');
const esbuild = require(path.resolve(__dirname, '../../center-empty-state-build/node_modules/esbuild'));
const source = esbuild.buildSync({ entryPoints: [path.resolve(__dirname, '../../center-empty-state-build/markdown-font-loader.js')], bundle: true, platform: 'node', format: 'cjs', write: false }).outputFiles[0].text;

function fixture() {
  const faces = new Set(), constructed = [], delays = new Map();
  let behavior = face => Promise.resolve(face);
  class FontFace {
    constructor(family, url, descriptors) { this.family = family; this.url = url; this.descriptors = descriptors; constructed.push(this); }
    load() { return behavior(this); }
  }
  const sandbox = { module: { exports: {} }, FontFace, document: { fonts: { add: face => faces.add(face), delete: face => faces.delete(face) } }, setTimeout: (callback, delay) => setTimeout(callback, delay === 15000 ? 30 : delay), clearTimeout };
  vm.runInNewContext(source, sandbox);
  return { api: sandbox.module.exports, faces, constructed, sandbox, delays, behavior: next => { behavior = next; } };
}
const font = id => ({ id, weight: 400, url: `/components/markdown/fonts/${id}.woff2` });
const owner = '12345678-1234-4234-8234-123456789abc';
const secondOwner = 'abcdefab-1234-4234-8234-123456789abc';

async function main() {
  const f = fixture();
  for (const value of [null, font('../secret'), { ...font('inter'), url: 'https://example.com/font.woff2' }, { ...font('inter'), url: '/components/markdown/fonts/inter.woff2?x=1' }]) await assert.rejects(() => f.api.loadMarkdownFont(value), /no es válida/);
  assert.equal(f.constructed.length, 0, 'rejected URLs never reach FontFace');
  const first = await f.api.loadMarkdownFont(font('inter'));
  assert.match(first, /HashcodMarkdown-inter/);
  assert.equal(await f.api.loadMarkdownFont(font('inter')), first);
  assert.equal(f.constructed.length, 1, 'cache avoids repeated loads');
  assert.deepEqual(JSON.parse(JSON.stringify(f.constructed[0].descriptors)), { style: 'normal', weight: '400', display: 'swap' });
  assert.equal(f.constructed[0].url, 'url("/components/markdown/fonts/inter.woff2")');

  const pending = fixture();
  let resolve;
  pending.behavior(face => new Promise(done => { resolve = () => done(face); }));
  const a = pending.api.loadMarkdownFont(font('lato'));
  const b = pending.api.loadMarkdownFont(font('lato'));
  assert.equal(pending.constructed.length, 1, 'concurrent requests coalesce');
  resolve(); assert.equal(await a, await b);

  const retry = fixture();
  retry.behavior(() => Promise.reject(new Error('network')));
  await assert.rejects(() => retry.api.loadMarkdownFont(font('roboto')), /network/);
  retry.behavior(face => Promise.resolve(face));
  await retry.api.loadMarkdownFont(font('roboto'));
  assert.equal(retry.constructed.length, 2, 'a failed load can be retried');
  assert.equal(retry.faces.size, 1);
  const timeout = fixture();
  timeout.behavior(() => new Promise(() => {}));
  await assert.rejects(() => timeout.api.loadMarkdownFont(font('lora')), /tardó demasiado/);
  assert.equal(timeout.faces.size, 0, 'timeouts never install unresolved fonts');

  const bounded = fixture();
  for (let index = 0; index < 9; index++) await bounded.api.loadMarkdownFont(font(`family-${index}`));
  assert.equal(bounded.faces.size, 6, 'only six loaded faces are retained');
  assert(![...bounded.faces].some(face => face.family === 'HashcodMarkdown-family-0'));
  await bounded.api.loadMarkdownFont(font('family-3'));
  await bounded.api.loadMarkdownFont(font('family-9'));
  assert([...bounded.faces].some(face => face.family === 'HashcodMarkdown-family-3'), 'cache hits refresh recency');

  const raced = fixture();
  const completions = new Map();
  raced.behavior(face => new Promise(done => completions.set(face.family, () => done(face))));
  const requests = [];
  for (let index = 0; index < 7; index++) requests.push(raced.api.loadMarkdownFont(font(`raced-${index}`)));
  completions.get('HashcodMarkdown-raced-6')(); await requests[6];
  for (let index = 0; index < 6; index++) { completions.get(`HashcodMarkdown-raced-${index}`)(); await requests[index]; }
  assert.equal(raced.faces.size, 6);
  assert([...raced.faces].some(face => face.family === 'HashcodMarkdown-raced-6'), 'late obsolete completions must not evict the latest selection');

  const values = new Map();
  values.set(`hashcod-markdown-appearance-v1-${owner}`, JSON.stringify({ fontId: 'inter', scale: 'xl' }));
  values.set(`hashcod-markdown-appearance-v1-${secondOwner}`, JSON.stringify({ fontId: 'lato', scale: 'sm' }));
  const storage = { getItem: key => values.get(key) ?? null }, ids = new Set(['inter', 'lato']);
  assert.deepEqual(JSON.parse(JSON.stringify(f.api.readMarkdownAppearance(storage, owner, ids))), { ownerId: owner, fontId: 'inter', scale: 'xl' });
  assert.deepEqual(JSON.parse(JSON.stringify(f.api.readMarkdownAppearance(storage, secondOwner, ids))), { ownerId: secondOwner, fontId: 'lato', scale: 'sm' });
  for (const value of ['{', 'null', 'false', JSON.stringify({ fontId: 'https://example.com', scale: '100px' })]) {
    values.set(`hashcod-markdown-appearance-v1-${owner}`, value);
    assert.deepEqual(JSON.parse(JSON.stringify(f.api.readMarkdownAppearance(storage, owner, ids))), { ownerId: owner, fontId: 'default', scale: 'base' });
  }
  assert.equal(f.api.readMarkdownAppearance({ getItem() { throw Error('blocked'); } }, owner, ids).fontId, 'default');
  assert.equal(f.api.readMarkdownAppearance(undefined, owner, ids).scale, 'base');
  let reads = 0;
  assert.equal(f.api.readMarkdownAppearance({ getItem() { reads++; } }, '../wrong', ids).fontId, 'default');
  assert.equal(reads, 0);
  const noFonts = fixture(); noFonts.sandbox.FontFace = undefined;
  await assert.rejects(() => noFonts.api.loadMarkdownFont(font('inter')), /no permite/);
  console.log('PASS: local-only font URLs, request deduplication, retries/timeouts, bounded faces, selection races and account-scoped validated preferences');
}
main().catch(error => { console.error(error); process.exitCode = 1; });
