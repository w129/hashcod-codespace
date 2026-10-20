// The small adapter uses original Magpie functions. Real CRUD is checked in E2E.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const source = fs.readFileSync(require('node:path').join(__dirname, '../magpie-build/library.js'), 'utf8');

function fixture({ disabled = false, gateway = false, fail = false, deferred = null, editing = false } = {}) {
  const listeners = {}, sent = [], calls = [], timers = new Map();
  let nextTimer = 0, observer, dialog = false, confirm;
  let selected = 'instructions', shown = 0, clicked = 0, closed = 0;
  const page = { hidden: false }, modal = { hidden: !editing, classList: { contains: () => false } };
  const ids = ['instructions', 'mcp', 'skills', 'hooks', 'subagents', 'rtk'];
  const buttons = ids.map(id => ({
    getAttribute: () => String(selected === id), click: () => { selected = id; clicked++; },
    getClientRects: () => [1], focus() {},
  }));
  const tabs = { dataset: { kind: ids.join('|') }, querySelectorAll: () => buttons };
  const document = { documentElement: { dataset: {} }, querySelector: selector => {
    if (selector === '#view-library') return page;
    if (selector === '#view-library .lib-tabs') return tabs;
    if (selector === '#modal') return modal;
    if (selector === 'dialog[open]') return dialog;
    return selector.includes('#nav') ? {} : null;
  } };
  const ctx = {
    HASHCOD_MAGPIE: { origin: 'https://hashcod.example' }, document, AbortController,
    parent: { postMessage: data => sent.push(data) }, state: { settings: {} }, prefs: null,
    addEventListener: (name, fn) => { listeners[name] = fn; },
    setTimeout: fn => { const id = ++nextTimer; timers.set(id, fn); return id; }, clearTimeout: id => timers.delete(id),
    MutationObserver: class { constructor(fn) { observer = fn; } observe() {} },
    matchMedia: () => ({ matches: false, addEventListener() {} }),
    magpie: { page: () => ({}), call: () => { closed++; modal.hidden = true; } },
    writingPrefs: promise => promise, applyFeatures() {}, setGatewayMode() {},
    show: async () => { shown++; return true; },
    confirmDiscard: () => new Promise(resolve => {
      dialog = true; observer();
      confirm = value => { dialog = false; observer(); resolve(value); };
    }),
    api: async (path, body) => {
      calls.push({ path, body });
      if (fail) throw new Error('private upstream details');
      if (deferred) await deferred;
      if (path === 'plugins/builtin') return [{ id: 'library', on: body ? true : !disabled }];
      return { gatewayMode: path === 'settings/gateway-mode' ? 'off' : gateway ? 'on' : 'off', gatewayOn: path !== 'settings/gateway-mode' && gateway, theme: 'dark' };
    },
  };
  ctx.window = ctx;
  vm.runInNewContext(source, ctx);
  listeners.DOMContentLoaded();
  const message = (data = {}, overrides = {}) => listeners.message({
    source: ctx.parent, origin: 'https://hashcod.example',
    data: { type: 'hashcod-magpie-library-open', section: 'roles', requestId: 'test-1', ...data }, ...overrides,
  });
  return { ctx, message, calls, sent, timers, confirm: value => confirm(value), counts: () => ({ shown, clicked, closed }) };
}

(async () => {
  const f = fixture();
  for (const [data, overrides] of [[{}, { source: {} }], [{}, { origin: 'https://attacker.example' }], [{ section: '__proto__' }, {}], [{ requestId: 'x'.repeat(97) }, {}], [{ type: 'other' }, {}]]) await f.message(data, overrides);
  assert.equal(f.calls.length, 0, 'Untrusted or malformed messages cannot change the instance');
  await f.message();
  assert.equal(f.counts().clicked, 1);
  assert.equal(f.sent.at(-1).ok, true);
  assert.equal(f.calls.some(call => call.body), false, 'Configured instance needs no settings writes');

  const enable = fixture({ disabled: true, gateway: true });
  await enable.message({ section: 'skills' });
  assert.deepEqual(enable.calls.filter(call => call.body).map(call => JSON.parse(JSON.stringify(call))), [
    { path: 'plugins/builtin', body: { id: 'library', on: true } },
    { path: 'settings/gateway-mode', body: { mode: 'off' } },
  ]);
  assert.equal(enable.ctx.state.settings.theme, 'dark', 'Keep unrelated instance preferences');
  assert.equal(enable.sent.at(-1).ok, true);

  const failed = fixture({ fail: true });
  await failed.message();
  assert.equal(failed.sent.at(-1).ok, false);
  assert.equal(JSON.stringify(failed.sent).includes('private upstream details'), false);
  assert.equal(failed.counts().clicked, 0);

  let release;
  const expired = fixture({ deferred: new Promise(resolve => { release = resolve; }) });
  const opening = expired.message();
  await new Promise(resolve => setImmediate(resolve));
  for (const timer of [...expired.timers.values()]) timer();
  release();
  await opening;
  assert.equal(expired.counts().shown, 0, 'An expired API request never navigates later');
  assert.equal(expired.counts().clicked, 0);
  assert.equal(expired.sent.at(-1).ok, false);

  const edits = fixture({ editing: true });
  const confirmation = edits.message({ section: 'skills' });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(edits.timers.size, 0, 'Human confirmation pauses the child deadline');
  assert.equal(edits.sent.at(-1).phase, 'confirmation');
  const repeated = edits.message({ requestId: 'test-2' });
  await repeated;
  assert.equal(edits.sent.at(-1).ok, false, 'Overlapping requests cannot race the active editor');
  edits.confirm(false);
  await confirmation;
  assert.equal(edits.sent.at(-1).cancelled, true);
  assert.deepEqual(edits.counts(), { shown: 0, clicked: 0, closed: 0 });
  assert.equal(edits.calls.length, 0, 'Cancelling keeps edits and instance settings');
  console.log('PASS: Magpie Library message boundary, native settings, safe errors, expired-request cancellation and unsaved-editor confirmation.');
})().catch(error => { console.error(error); process.exitCode = 1; });
