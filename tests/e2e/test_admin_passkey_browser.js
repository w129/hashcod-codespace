// The administrator's passkey with a REAL browser authenticator: Chromium's WebAuthn (virtual CTAP2 authenticator with user verification)
// produces the attestation and the assertions, the platform's browser code (components/admin-device.js and admin/adminPasskey.js) carries
// them, and the real server functions (admin-passkey-lib.php, through tests/fixtures/admin-passkey-harness.php) verify them.
// The page is http://localhost (the one origin where a browser offers WebAuthn without the production certificate; APP_ENV=test only).
const assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');
const { chromium } = require('playwright');
const root = path.join(__dirname, '../..');
const esbuild = require(path.join(root, 'center-empty-state-build/node_modules/esbuild'));
const ORIGIN = 'http://localhost:9977';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'admin-passkey-'));
const env = { ...process.env, APP_ENV: 'test', HASHCOD_ADMIN_PASSKEY_TEST_ORIGIN: ORIGIN, L8_AUTH_PEPPER: 'p'.repeat(40), HASHCOD_SEAL_DB: path.join(tmp, 'db.sqlite'), HASHCOD_SEAL_DATA_DIR: path.join(tmp, 'data'), HASHCOD_STATE_DATABASE_URL: '' };
const server = body => JSON.parse(execFileSync('php', [path.join(root, 'tests/fixtures/admin-passkey-harness.php')], { input: JSON.stringify(body), env, encoding: 'utf8' }));

(async () => {
  const guard = setTimeout(() => { console.error('TIMEOUT'); process.exit(2); }, 90000);
  const moduleJs = (await esbuild.build({ entryPoints: [path.join(root, 'center-empty-state-build/admin/adminPasskey.js')], bundle: true, format: 'iife', globalName: 'AP', write: false })).outputFiles[0].text;
  const deviceJs = fs.readFileSync(path.join(root, 'components/admin-device.js'), 'utf8');
  const browser = await chromium.launch({ headless: true });
  try {
    const context = await browser.newContext(); const page = await context.newPage();
    const cdp = await context.newCDPSession(page);
    await cdp.send('WebAuthn.enable');
    const { authenticatorId } = await cdp.send('WebAuthn.addVirtualAuthenticator', { options: { protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true } });
    let half = false; const seen = [];
    await page.route(ORIGIN + '/**', async route => {
      const u = new URL(route.request().url()); const body = route.request().postData() ? JSON.parse(route.request().postData()) : {};
      const json = (data, status = 200) => route.fulfill({ status, json: data });
      if (u.pathname === '/') return route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>t</title><body><div id="hashcodAuth" class="hau-backdrop" style="position:fixed;inset:0;z-index:2147483647;background:#fff"></div><script src="/components/admin-device.js"></script><script src="/ap.js"></script></body>' });
      if (u.pathname === '/components/admin-device.js') return route.fulfill({ contentType: 'application/javascript', body: deviceJs });
      if (u.pathname === '/ap.js') return route.fulfill({ contentType: 'application/javascript', body: moduleJs });
      const r = u.pathname.replace('/api/admin-device/', ''); seen.push(r);
      if (r === 'status') return json({ ok: true, ipAllowed: true, authenticated: false, keyEntry: true, dual: true, passkeyPending: half });
      if (r === 'passkey-register-options') return json(server({ op: 'register-options' }));
      if (r === 'passkey-register') { const out = server({ op: 'register', ...body }); return json(out, out.ok ? 200 : 400); }
      if (r === 'passkey-challenge') return json(server({ op: 'challenge', purpose: 'entry' }));
      if (r === 'passkey') { const out = server({ op: 'assert', purpose: 'entry', ...body }); return out.ok ? json({ ok: true, authenticated: true, via: 'dual', dual: true, expiresIn: 600 }) : json({ ok: false, error: 'La llave de hardware no fue aceptada. ' + out.reason }, 403); }
      if (r === 'action-challenge') return json(server({ op: 'challenge', purpose: 'action', bind: { a: body.action, t: body.target } }));
      if (r === 'action') { const out = server({ op: 'assert', purpose: 'action', ...body }); return out.ok ? json({ ok: true, required: true, action: out.bind.a, actionToken: 'token-for-' + out.bind.a + '-' + out.bind.t }) : json({ ok: false, error: out.reason }, 403); }
      return route.fulfill({ status: 404, body: '' });
    });
    await page.goto(ORIGIN + '/');
    await page.waitForFunction(() => window.HashcodAdmin && window.AP);
    assert.equal(await page.evaluate(() => AP.passkeysSupported()), true);

    // --- enrollment: Chromium creates the credential, the real server code parses the attestation (CBOR, COSE, P-256 point) and stores the key
    const reg = await page.evaluate(() => AP.registerPasskey('Chromium de prueba'));
    assert.equal(reg.ok, true, JSON.stringify(reg));
    let list = server({ op: 'list' }).passkeys;
    assert.equal(list.length, 1); assert.equal(list[0].label, 'Chromium de prueba');
    const creds = (await cdp.send('WebAuthn.getCredentials', { authenticatorId })).credentials;
    assert.equal(Buffer.from(creds[0].credentialId, 'base64').toString('base64url'), list[0].id, 'the stored credential is the one the authenticator created');
    assert.match(await page.evaluate(() => AP.registerPasskey('otra').catch(e => e.message)), /ya está registrada/, 'the same authenticator is not enrolled twice');

    // --- entry, second step: the half-session is pending → the passkey window → a press → the real server accepts the assertion
    half = true;
    const entry = page.evaluate(() => window.HashcodAdmin.keyEntry());
    const dialog = page.locator('#hashcodAdminPasskey'); await dialog.waitFor();
    assert.equal(await dialog.getAttribute('role'), 'dialog');
    // the window must be ON TOP of the account screen (which uses the maximum z-index): the element under the button's centre is the button
    assert.equal(await page.evaluate(() => { const b = [...document.querySelectorAll('#hashcodAdminPasskey button')].pop(), r = b.getBoundingClientRect(); return document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2) === b; }), true, 'the passkey window is not hidden behind the account screen');
    await dialog.getByRole('button', { name: 'Usar mi llave de hardware' }).click();
    assert.equal(await entry, true, 'the admin opens after the passkey');
    assert.equal(await page.evaluate(() => document.documentElement.dataset.adminAuthenticated), 'true');
    await dialog.waitFor({ state: 'detached' });
    const used = server({ op: 'list' }).passkeys[0].signCount;
    assert(used >= 1, 'the signature counter advanced: ' + used);

    // --- per-action proof through the dashboard module: the challenge commits to the action and its target
    assert.equal(await page.evaluate(() => AP.actionProof('account-delete', 'abc-123')), 'token-for-account-delete-abc-123');
    assert(server({ op: 'list' }).passkeys[0].signCount > used);

    // --- a second authenticator that was never enrolled is refused by the server, and the window says so and lets the owner retry
    await cdp.send('WebAuthn.removeVirtualAuthenticator', { authenticatorId });
    const stranger = await cdp.send('WebAuthn.addVirtualAuthenticator', { options: { protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true } });
    await cdp.send('WebAuthn.addCredential', { authenticatorId: stranger.authenticatorId, credential: { credentialId: creds[0].credentialId, isResidentCredential: false, rpId: 'localhost', signCount: 50,
      privateKey: crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' }).privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64') } });
    const second = page.evaluate(() => window.HashcodAdmin.keyEntry().catch(e => 'error: ' + e.message));
    await dialog.waitFor();
    await dialog.getByRole('button', { name: 'Usar mi llave de hardware' }).click();
    await dialog.getByText(/no fue aceptada/).waitFor();
    assert.equal(await dialog.getByRole('button', { name: 'Intentar de nuevo' }).isEnabled(), true);
    await dialog.getByRole('button', { name: 'Cancelar' }).click();
    assert.match(await second, /cancelada/);
    console.log('OK admin passkey in Chromium: real attestation parsed and stored by the server code, entry window, assertion verified, counter advances, per-action proof, a cloned id with another key refused');
  } catch (e) { console.error(e); process.exitCode = 1; }
  finally { clearTimeout(guard); await browser.close(); fs.rmSync(tmp, { recursive: true, force: true }); }
})();
