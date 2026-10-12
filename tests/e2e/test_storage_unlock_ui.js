// Storage lock + Biscuit unlock screens (StorageQuota in Files, StorageUnlockAdmin in "Administrar pagos") rendered in JSDOM with the real
// components and a scripted backend. The server rules themselves are covered by test_storage_quota_postgres.cjs and test_shared_cloud_proxy.js.
const assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { JSDOM } = require('jsdom');
const root = path.resolve(__dirname, '../..'), build = path.join(root, 'center-empty-state-build');
const esbuild = require(path.join(build, 'node_modules/esbuild'));
const wait = ms => new Promise(r => setTimeout(r, ms));
async function until(check, what = 'condition') { for (let i = 0; i < 600; i++) { try { if (check()) return; } catch {} await wait(15); } throw Error('Timed out waiting for ' + what); }

(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'storage-ui-'));
  fs.writeFileSync(path.join(dir, 'entry.jsx'), `import React from 'react'; import { createRoot } from 'react-dom/client'; import { flushSync } from 'react-dom';
    import StorageQuota from ${JSON.stringify(path.join(build, 'StorageQuota.jsx'))}; import StorageUnlockAdmin from ${JSON.stringify(path.join(build, 'StorageUnlockAdmin.jsx'))};
    function Admin() { const [ref, setRef] = React.useState(''); return <StorageUnlockAdmin reference={ref} onReference={setRef} />; }
    window.mountQuota = el => createRoot(el).render(<StorageQuota active={true} />); window.mountAdmin = el => createRoot(el).render(<Admin />);`);
  esbuild.buildSync({ entryPoints: [path.join(dir, 'entry.jsx')], bundle: true, format: 'iife', outfile: path.join(dir, 'out.js'), loader: { '.css': 'empty' }, nodePaths: [path.join(build, 'node_modules')],
    define: { 'process.env.NODE_ENV': '"production"' }, jsx: 'automatic', logLevel: 'error' });
  const code = fs.readFileSync(path.join(dir, 'out.js'), 'utf8');
  function page() {
    const dom = new JSDOM('<body><div id="d5FileVaultMeterSlot"></div><div id="root"></div></body>', { url: 'http://localhost/', runScripts: 'outside-only', pretendToBeVisual: true });
    const w = dom.window; w.fetch = async () => { throw Error('no backend'); }; w.Response = Response; w.scrollTo = () => {}; w.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
    return w;
  }
  const REF = '12345678-1234-1234-1234-123456789abc';

  // ---- customer: meter, block on a refused upload, redeem a token ----
  {
    const w = page(), calls = []; let state = { ok: true, reference: REF, included: 10485760, extra: 0, allowed: 10485760, used: 10485760, remaining: 0, locked: true };
    w.fetch = async (url, options = {}) => {
      calls.push({ url, body: options.body && JSON.parse(options.body) });
      if (options.method === 'POST') {
        const { biscuit } = JSON.parse(options.body);
        if (biscuit !== 'T'.repeat(60)) return new Response(JSON.stringify({ ok: false, error: 'Token Biscuit no válido.' }), { status: 403 });
        state = { ...state, extra: 26214400, allowed: 36700160, remaining: 26214400, locked: false };
        return new Response(JSON.stringify({ ok: true, unlocked: 26214400, ...state }));
      }
      return new Response(JSON.stringify(state));
    };
    let unlockedEvents = 0; w.addEventListener('hashcod:storage-unlocked', () => unlockedEvents++);
    w.eval(code); w.mountQuota(w.document.getElementById('root'));
    await until(() => w.document.querySelector('.hsq-meter'), 'meter');
    const meter = () => w.document.querySelector('.hsq-meter').textContent;
    assert.match(meter(), /Almacenamiento agotado/); assert.match(meter(), /10 MiB de 10 MiB/); assert.equal(w.document.querySelector('.hsq-meter').dataset.locked, 'true');
    assert.equal(w.document.querySelector('[role=alertdialog]'), null, 'no dialog until an upload is refused or the user asks');
    // an upload refused by the server (the upload layer fires this event) blocks with the explanation
    w.dispatchEvent(new w.CustomEvent('hashcod:storage-locked', { detail: { message: 'Tu almacenamiento en la nube está agotado. Pide un token.', storage: { allowed: 10485760, used: 10485760, requested: 1 } } }));
    await until(() => w.document.querySelector('[role=alertdialog]'), 'lock dialog');
    const dialog = () => w.document.querySelector('[role=alertdialog]');
    assert.match(dialog().textContent, /Almacenamiento agotado/); assert.match(dialog().textContent, /pagar más almacenamiento/); assert.match(dialog().textContent, /token Biscuit/); assert.match(dialog().textContent, /Tu almacenamiento en la nube está agotado/);
    assert.match(dialog().querySelector('a.hsq-whatsapp').href, new RegExp(`wa\\.me/18294721257\\?text=.*${REF}`), 'the WhatsApp request carries the customer reference');
    const submit = () => dialog().querySelector('button[type=submit]'), field = () => dialog().querySelector('textarea');
    assert.equal(submit().disabled, true, 'cannot submit an empty/short token');
    const type = value => { const setter = Object.getOwnPropertyDescriptor(w.HTMLTextAreaElement.prototype, 'value').set; setter.call(field(), value); field().dispatchEvent(new w.Event('input', { bubbles: true })); };
    type('X'.repeat(60)); await until(() => !submit().disabled); submit().click();
    await until(() => dialog().querySelector('.hsq-error'), 'error'); assert.match(dialog().querySelector('.hsq-error').textContent, /no válido/);
    assert.match(meter(), /agotado/, 'a wrong token does not unlock'); assert.equal(unlockedEvents, 0);
    type('T'.repeat(60)); await until(() => !submit().disabled); submit().click();
    await until(() => /Almacenamiento ampliado/.test(dialog().textContent), 'success');
    assert.match(dialog().textContent, /\+25 MiB/); assert.equal(unlockedEvents, 1);
    const post = calls.filter(c => c.body).pop(); assert.deepEqual(post.body, { action: 'unlock', biscuit: 'T'.repeat(60) }, 'only the Biscuit is sent');
    await until(() => !/agotado/.test(meter()), 'meter refreshed'); assert.match(meter(), /10 MiB de 35 MiB/); assert.equal(w.document.querySelector('.hsq-meter').dataset.locked, undefined);
    dialog().querySelector('.hsq-close').click(); await until(() => !dialog(), 'dialog closed');
    w.close();
  }

  // ---- administrator: needs the confirmation, shows the token, replaces it after the customer uses it ----
  {
    const w = page(), calls = []; let serial = 1, n = 0; const tokens = [];
    let tick; const nativeInterval = w.setInterval.bind(w); w.setInterval = (f, ms, ...a) => { if (ms === 6000) { tick = f; return 0; } return nativeInterval(f, ms, ...a); };
    const status = () => ({ ok: true, reference: REF, serial, included: 10485760, extra: 0, allowed: 10485760, used: 10485760, remaining: 0, locked: true });
    w.fetch = async (url, options = {}) => {
      assert.equal(url, '/api/platform-subscription'); const body = JSON.parse(options.body); calls.push(body);
      if (body.action === 'storage_inspect') return new Response(JSON.stringify(status()));
      if (body.action === 'storage_issue') { assert.equal(body.confirmedPayment, true); const token = `BISCUIT-${serial}-${++n}`.padEnd(60, 'x'); tokens.push(token); return new Response(JSON.stringify({ ...status(), token, grantBytes: body.grantMiB * 1048576, expiresAt: Math.floor(Date.now() / 1000) + 604800 })); }
      throw Error('unexpected ' + body.action);
    };
    w.eval(code); w.mountAdmin(w.document.getElementById('root'));
    await until(() => w.document.querySelector('.hco-admin-storage'), 'admin section');
    const q = s => w.document.querySelector(s), setInput = (el, value) => { const proto = el instanceof w.HTMLSelectElement ? w.HTMLSelectElement : w.HTMLInputElement; Object.getOwnPropertyDescriptor(proto.prototype, 'value').set.call(el, value); el.dispatchEvent(new w.Event(el instanceof w.HTMLSelectElement ? 'change' : 'input', { bubbles: true })); };
    const buttons = () => [...w.document.querySelectorAll('.hco-admin-storage button')], show = () => buttons().find(b => /Mostrar token/.test(b.textContent)), inspect = () => buttons().find(b => /Ver estado/.test(b.textContent));
    assert.equal(show().disabled, true, 'needs a reference'); setInput(q('#hco-storage-ref'), REF); await until(() => !inspect().disabled);
    assert.equal(show().disabled, true, 'needs the payment confirmation'); assert.equal(calls.length, 0);
    inspect().click(); await until(() => /BLOQUEADO/.test(q('.hco-admin-storage').textContent), 'status'); assert.match(q('.hco-admin-storage').textContent, /token n\.º 1/);
    q('.hco-admin-storage input[type=checkbox]').click(); await until(() => !show().disabled);
    setInput(q('#hco-storage-grant'), '50'); show().click();
    await until(() => q('.hco-admin-result textarea'), 'token'); assert.equal(q('.hco-admin-result textarea').value, tokens[0]);
    assert.deepEqual(calls.find(c => c.action === 'storage_issue'), { action: 'storage_issue', reference: REF, grantMiB: 50, confirmedPayment: true });
    assert.match(q('.hco-admin-result').textContent, /\+50 MiB/); assert.match(q('.hco-admin-result a').href, /wa\.me\/\?text=.*BISCUIT-1/);
    // the customer redeems it: the account moves to the next serial and the window shows a different token by itself
    serial = 2; await tick();
    await until(() => q('.hco-admin-result textarea').value !== tokens[0], 'token replaced');
    assert.equal(q('.hco-admin-result textarea').value, tokens[1]); assert.notEqual(tokens[0], tokens[1]);
    assert.match(q('.hco-admin-storage').textContent, /token n\.º 2/); assert.match(q('.hco-admin-storage').textContent, /El cliente usó el token anterior: este es el nuevo/);
    assert.equal(calls.filter(c => c.action === 'storage_issue').pop().grantMiB, 50, 'the next token keeps the chosen amount');
    // without the confirmation ticked, a used token is not silently replaced
    q('.hco-admin-storage input[type=checkbox]').click(); await wait(20); serial = 3; await tick();
    await until(() => !q('.hco-admin-result'), 'token removed'); assert.match(q('.hco-admin-storage').textContent, /Confirma el siguiente pago/);
    w.close();
  }
  console.log('Storage unlock UI: lock dialog, wrong/valid Biscuit, meter refresh, admin confirmation, token display and automatic replacement OK');
})().catch(e => { console.error(e); process.exitCode = 1; });
