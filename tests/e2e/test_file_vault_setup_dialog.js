'use strict';
// The Files upload dialog (file-vault-totp bundle, rendered in jsdom): the platform issues the file code
// (HC-XXXXX-XXXXX-XXXXX, hashcod-file-code-lib.php), the uploader adds contact details that only the admin sees,
// nothing calls the TOTP verifier, and Escape releases the upload without a code.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');
const bundle = fs.readFileSync(path.resolve(__dirname, '../../components/file-vault-totp.bundle.js'), 'utf8');
const pause = () => new Promise(resolve => setTimeout(resolve, 20));
async function until(check) { for (let i = 0; i < 150; i++) { if (check()) return; await pause(); } throw new Error('File code dialog did not reach the expected state'); }
(async () => {
  const dom = new JSDOM('<!doctype html><body><button id="outside">Vault</button></body>', { url: 'https://hashcodcodespace.dev', runScripts: 'dangerously', pretendToBeVisual: true });
  const w = dom.window;
  try {
    w.TextEncoder = TextEncoder; w.TextDecoder = TextDecoder;
    w.matchMedia = () => ({ matches: true, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {} });
    w.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
    const ISSUED = 'HC-7KQ4M-P2XRT-9HCVA';
    const calls = [];
    let contactSent = null;
    w.fetch = async (url, options = {}) => {
      const body = JSON.parse(String(options.body || '{}'));
      calls.push(String(url) + ' ' + (body.action || ''));
      if (String(url).includes('/api/hashcod-file-code') && body.action === 'issue') return new Response(JSON.stringify({ ok: true, code: ISSUED }), { status: 200 });
      if (String(url).includes('/api/hashcod-file-code') && body.action === 'contact') { contactSent = body; return new Response('{"ok":true}', { status: 200 }); }
      throw new Error('unexpected request ' + url);
    };
    w.eval(bundle);
    await until(() => w.HashcodFileVaultTotp);

    const result = w.HashcodFileVaultTotp.requestSetup('document.pdf');
    await until(() => (w.document.querySelector('#hfvGeneratedCode')?.textContent || '') === ISSUED);
    assert.equal(w.document.querySelector('#hfvTotpCode'), null, 'the uploader does not type a code');
    for (const [id, value] of [['hfvContact-name', 'Ana Pérez'], ['hfvContact-email', 'ana@example.com'], ['hfvContact-phone', '+1 809 555 1234']]) {
      const field = w.document.getElementById(id);
      Object.getOwnPropertyDescriptor(w.HTMLInputElement.prototype, 'value').set.call(field, value);
      field.dispatchEvent(new w.Event('input', { bubbles: true }));
    }
    await pause();
    w.document.querySelector('form.hfv-totp-dialog').dispatchEvent(new w.Event('submit', { bubbles: true, cancelable: true }));
    const setup = await result;
    assert.equal(setup.code, ISSUED, 'the upload carries the platform-issued code');
    assert.deepEqual(contactSent, { action: 'contact', code: ISSUED, name: 'Ana Pérez', email: 'ana@example.com', phone: '+1 809 555 1234' }, 'contact details go with the issued code');
    assert(calls.every(call => call.startsWith('/api/hashcod-file-code')), 'the setup never calls the TOTP verifier: ' + calls.join(', '));
    await until(() => !w.document.querySelector('form.hfv-totp-dialog'));

    const cancelled = w.HashcodFileVaultTotp.requestSetup('cancelled.pdf');
    await until(() => w.document.querySelector('form.hfv-totp-dialog'));
    w.document.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    assert.equal(await cancelled, null, 'Cancel must release the upload without a code');
    console.log('Rendered file-code dialog: platform-issued code, admin-only contact, no TOTP call and cancellation verified');
  } finally { w.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
