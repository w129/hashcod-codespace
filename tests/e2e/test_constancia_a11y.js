'use strict';
// Accessibility audit of the public constancia pages (/constancias, /verify/HC-…, /verificar-lote, /verificar-manifiesto,
// /transparencia, /integraciones), light and dark, and the account's tools in the platform (Mis constancias with the
// Novedades card, Solicitar una constancia): WCAG AA text contrast, accessible names, one h1 and no skipped
// heading levels, lang/title, every control reachable with Tab and a visible focus indicator. Own rules, no extra deps.
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { execFileSync } = require('node:child_process');
const { trustedTls, httpsPhp } = require('./lib/https-front');
const { proAccountService } = require('./lib/pro-accounts');
const tls = trustedTls();   // HTTPS only, also in tests (php-cgi behind a local HTTPS server)
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), crypto = require('node:crypto');
const root = path.resolve(__dirname, '../..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cst-a11y-'));
const tsaDir = path.join(tmp, 'tsa'); fs.mkdirSync(tsaDir);
const sh = cmd => execFileSync('bash', ['-c', cmd], { stdio: 'pipe' });
sh(`cd ${tsaDir} && openssl req -x509 -newkey rsa:2048 -nodes -keyout ca.key -out cacert.pem -subj '/CN=Test CA' -days 2 2>/dev/null && openssl req -newkey rsa:2048 -nodes -keyout tsa.key -out tsa.csr -subj '/CN=Test TSA' 2>/dev/null && printf 'extendedKeyUsage=critical,timeStamping\\n' > ext.cnf && openssl x509 -req -in tsa.csr -CA cacert.pem -CAkey ca.key -CAcreateserial -out tsa.crt -days 2 -extfile ext.cnf 2>/dev/null && echo 01 > tsaserial`);
fs.writeFileSync(path.join(tsaDir, 'tsa.cnf'), `[ tsa ]\ndefault_tsa = t\n[ t ]\ndir = ${tsaDir}\nserial = $dir/tsaserial\ncrypto_device = builtin\nsigner_cert = $dir/tsa.crt\ncerts = $dir/cacert.pem\nsigner_key = $dir/tsa.key\nsigner_digest = sha256\ndefault_policy = 1.2.3.4.1\ndigests = sha256, sha512\naccuracy = secs:1\nordering = yes\ntsa_name = yes\ness_cert_id_alg = sha256\n`);
const tsaPort = 21000 + Math.floor(Math.random() * 5000), appPort = 27000 + Math.floor(Math.random() * 5000);
const env = { ...process.env, HASHCOD_ADDONS_OPEN: '1', TSA_DIR: tsaDir, HASHCOD_SEAL_DB: path.join(tmp, 'db.sqlite'), HASHCOD_SEAL_DATA_DIR: path.join(tmp, 'data'), HASHCOD_SEAL_ED25519_SEED_B64: crypto.randomBytes(32).toString('base64'),
  HASHCOD_TSA_URL: `https://127.0.0.1:${tsaPort}/`, HASHCOD_TSA2_URL: 'off', HASHCOD_SEAL_DOMAIN: 'hashcodcodespace.dev', HASHCOD_TSA_CA_FILE: path.join(tsaDir, 'cacert.pem'),
  HASHCOD_OTS_CALENDARS: 'off', RENDER: 'true', L8_AUTH_PEPPER: 'p'.repeat(40), APP_ENV: 'test',
  // «Mis servidores» with https addresses (no Cloudflare call on these routes), servers in local files
  CLOUDFLARE_API_TOKEN: 'test-token', CLOUDFLARE_ACCOUNT_ID: 'a'.repeat(32), CLOUDFLARE_ZONE_ID: 'b'.repeat(32), HASHCOD_STATE_DATABASE_URL: '' };
const a11yServer = 'na' + crypto.randomBytes(4).toString('hex') + 's';   // n + 10 characters, like a real server id
const servers = [];
const base = `https://127.0.0.1:${appPort}`;
// The platform's per-IP API limiter (120 a minute) answers 429 when this test calls it fast from 127.0.0.1: wait as told and retry,
// like any client would (same as the other constancia tests).
const rawFetch = globalThis.fetch;
globalThis.fetch = async (url, opts) => { for (let i = 0; ; i++) { const r = await rawFetch(url, opts); if (r.status !== 429 || i >= 4) return r; await new Promise(d => setTimeout(d, Math.min(20, Math.max(1, Number(r.headers.get('retry-after')) || 5)) * 1000)); } };
const ADMIN_IP = '38.196.115.4';
const gate = '__Host-hashcod_admin_ticket=' + execFileSync('php', ['-r', 'require "admin-device.php"; echo adminIssueTicket($argv[1]);', ADMIN_IP], { cwd: root, env, encoding: 'utf8' }).trim();
const sleep = ms => new Promise(r => setTimeout(r, ms));
const sealCookie = o => execFileSync('php', ['-r', "require 'mldsa-access.php'; echo mldsaSeal(json_decode($argv[1],true));", JSON.stringify(o)], { cwd: root, encoding: 'utf8' }).trim();

// Runs in the page: every rule returns a list of problems (empty = pass).
function audit(scope) {
  const problems = [], rootEl = scope ? document.querySelector(scope) : document.body;
  if (!rootEl) return [`scope not found: ${scope}`];
  const describe = el => { const id = el.id ? '#' + el.id : ''; const cls = typeof el.className === 'string' && el.className ? '.' + el.className.trim().split(/\s+/).join('.') : '';
    const attrs = ['type', 'name', 'placeholder', 'role'].map(a => el.getAttribute(a) ? `[${a}=${el.getAttribute(a)}]` : '').join('');
    return `${el.tagName.toLowerCase()}${id}${cls}${attrs} «${(el.innerText || el.getAttribute('aria-label') || '').trim().slice(0, 40)}» in ${el.parentElement?.className || el.parentElement?.tagName}`; };
  const visible = el => { const r = el.getBoundingClientRect(), s = getComputedStyle(el); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none' && !el.closest('[hidden], details:not([open]) > :not(summary)'); };
  // --- contrast (WCAG AA): text over its composited background
  const parse = c => { const m = /rgba?\(([^)]+)\)/.exec(c || ''); if (!m) return null; const p = m[1].split(/[\s,/]+/).filter(Boolean).map(Number); return { r: p[0], g: p[1], b: p[2], a: p.length > 3 ? p[3] : 1 }; };
  const over = (top, under) => ({ r: top.r * top.a + under.r * (1 - top.a), g: top.g * top.a + under.g * (1 - top.a), b: top.b * top.a + under.b * (1 - top.a), a: 1 });
  const lum = c => { const f = v => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b); };
  const background = el => {
    const layers = [];
    for (let n = el; n; n = n.parentElement) {
      const s = getComputedStyle(n);
      if (s.backgroundImage && s.backgroundImage !== 'none') return null;   // gradients / images: not computable, skipped
      const c = parse(s.backgroundColor);
      if (c && c.a > 0) { layers.push(c); if (c.a >= 1) break; }
    }
    let result = matchMedia('(prefers-color-scheme: dark)').matches ? { r: 0, g: 0, b: 0, a: 1 } : { r: 255, g: 255, b: 255, a: 1 };
    for (const layer of layers.reverse()) result = over(layer, result);
    return result;
  };
  const walker = document.createTreeWalker(rootEl, NodeFilter.SHOW_TEXT);
  const seen = new Set();
  while (walker.nextNode()) {
    const el = walker.currentNode.parentElement;
    if (!el || seen.has(el) || !walker.currentNode.textContent.trim() || el.closest('svg, script, style, noscript') || !visible(el)) continue;
    seen.add(el);
    const s = getComputedStyle(el), bg = background(el), fg = parse(s.color);
    if (!bg || !fg) continue;
    const text = over(fg, bg), [hi, lo] = [lum(text), lum(bg)].sort((a, b) => b - a), ratio = (hi + 0.05) / (lo + 0.05);
    const size = parseFloat(s.fontSize), bold = Number(s.fontWeight) >= 700, large = size >= 24 || (bold && size >= 18.66);
    if (ratio < (large ? 3 : 4.5)) problems.push(`contrast ${ratio.toFixed(2)} < ${large ? 3 : 4.5}: ${describe(el)}`);
  }
  // --- accessible names
  const name = el => {
    const by = el.getAttribute('aria-labelledby');
    return (el.getAttribute('aria-label') || (by && by.split(/\s+/).map(id => document.getElementById(id)?.textContent || '').join(' ')) || [...(el.labels || [])].map(l => l.textContent).join(' ')
      || el.innerText || el.getAttribute('title') || [...el.querySelectorAll('img[alt]')].map(i => i.alt).join(' ') || '').trim();
  };
  for (const el of rootEl.querySelectorAll('a[href], button, input:not([type=hidden]), select, textarea, [role=button], summary')) {
    if (!visible(el) && !(el.tagName === 'INPUT' && el.type === 'file')) continue;
    if (el.closest('[aria-hidden="true"]')) continue;   // hidden from assistive technology (e.g. Radix's native bubble input next to its role=checkbox)
    if (!name(el)) problems.push(`no accessible name: ${describe(el)}`);
  }
  for (const img of rootEl.querySelectorAll('img')) if (!img.hasAttribute('alt')) problems.push(`img without alt: ${img.src.slice(-40)}`);
  // --- document: lang, title, one h1, no skipped heading levels
  if (!document.documentElement.lang) problems.push('html without lang');
  if (!document.title.trim()) problems.push('empty <title>');
  const headings = [...rootEl.querySelectorAll('h1, h2, h3, h4, h5, h6')].filter(visible).map(h => Number(h.tagName[1]));
  if (!scope && headings.filter(l => l === 1).length !== 1) problems.push(`expected one h1, found ${headings.filter(l => l === 1).length}`);
  if (scope && !headings.length) problems.push(`${scope}: no heading names this region`);
  if (scope && rootEl.closest('[role=dialog]') && !(rootEl.closest('[role=dialog]').getAttribute('aria-labelledby') || rootEl.closest('[role=dialog]').getAttribute('aria-label'))) problems.push('dialog without an accessible name');
  headings.forEach((l, i) => { if (i && l > headings[i - 1] + 1) problems.push(`heading level jumps from h${headings[i - 1]} to h${l}`); });
  return problems;
}

async function keyboard(page, scope = null) {
  // every visible focusable control must be reached with Tab, and show a focus indicator when it is
  const expected = await page.evaluate(scope => [...(scope ? document.querySelector(scope) : document).querySelectorAll('a[href], button:not([disabled]), input:not([type=hidden]):not([disabled]), select, textarea, summary, [tabindex]:not([tabindex="-1"])')]
    .filter(el => { const r = el.getBoundingClientRect(), s = getComputedStyle(el); return r.width > 1 && r.height > 1 && s.visibility !== 'hidden' && el.tabIndex >= 0 && !el.closest('[hidden], details:not([open]) > :not(summary)'); })
    .map((el, i) => { el.dataset.a11yIdx = String(i); return i; }).length, scope);
  const reached = new Set(), problems = [];
  if (scope) await page.evaluate(scope => { const first = document.querySelector(scope).querySelector('[data-a11y-idx="0"]'); first?.focus(); first?.blur(); }, scope);
  else await page.evaluate(() => document.activeElement?.blur());
  if (scope) await page.evaluate(scope => { const el = document.querySelector(scope).querySelector('[data-a11y-idx="0"]'); el.setAttribute('data-a11y-start', ''); }, scope);
  // keyboard modality first: a focus() after a mouse click does not show :focus-visible rings in Chromium
  if (scope) { await page.keyboard.press('Shift'); await page.focus(`${scope} [data-a11y-start]`); const first = await page.evaluate(() => document.activeElement.dataset.a11yIdx); reached.add(first);
    const ring = await page.evaluate(() => { const s = getComputedStyle(document.activeElement); return (s.outlineStyle !== 'none' && parseFloat(s.outlineWidth) > 0) || (s.boxShadow && s.boxShadow !== 'none'); });
    if (!ring) problems.push('no visible focus on the first control'); }
  for (let i = 0; i < 400; i++) {
    await page.keyboard.press('Tab');
    const info = await page.evaluate(scope => {
      const el = document.activeElement;
      if (!el || el === document.body || (scope && !document.querySelector(scope).contains(el))) return null;
      const s = getComputedStyle(el), ring = (s.outlineStyle !== 'none' && parseFloat(s.outlineWidth) > 0) || (s.boxShadow && s.boxShadow !== 'none');
      return { idx: el.dataset.a11yIdx ?? null, ring, label: `${el.tagName.toLowerCase()}${el.id ? '#' + el.id : ''} «${(el.innerText || el.getAttribute('aria-label') || '').trim().slice(0, 30)}»` };
    }, scope);
    if (!info) break;
    if (info.idx !== null && reached.has(info.idx)) break;   // wrapped around
    if (info.idx !== null) reached.add(info.idx);
    if (!info.ring) problems.push(`no visible focus: ${info.label}`);
  }
  if (reached.size < expected) {
    const missing = await page.evaluate(got => [...document.querySelectorAll('[data-a11y-idx]')].filter(el => !got.includes(el.dataset.a11yIdx)).slice(0, 5)
      .map(el => `${el.tagName.toLowerCase()}${el.id ? '#' + el.id : ''}`), [...reached]);
    problems.push(`Tab reached ${reached.size} of ${expected} controls; missing: ${missing.join(', ')}`);
  }
  return problems;
}

(async () => {
  // Hashcod Pro comes from the account's grant on the server (lib/pro-accounts.js): Ana has one.
  const pro = await proAccountService({ tls, uids: ['33333333-2222-4333-8444-555555555555'] });
  Object.assign(env, pro.env);
  servers.push(pro.server, await httpsPhp({ script: path.join(root, 'tests/fixtures/local-tsa.php'), cwd: tsaDir, env, tls, port: tsaPort }),
    await httpsPhp({ script: path.join(root, 'router.php'), cwd: root, env, tls, port: appPort }));
  const browser = await chromium.launch();
  // every page trusts the throwaway test certificate
  const newContext = browser.newContext.bind(browser), newPage = browser.newPage.bind(browser);
  browser.newContext = (o = {}) => newContext({ ignoreHTTPSErrors: true, ...o }); browser.newPage = (o = {}) => newPage({ ignoreHTTPSErrors: true, ...o });
  try {
    for (let i = 0; i < 60; i++) { try { if ((await fetch(base + '/robots.txt')).ok) break; } catch {} await sleep(150); }
    const sealed = await (await fetch(base + '/api/constancia/seal', { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: gate, 'X-L8-Render-CF-IP': ADMIN_IP },
      body: JSON.stringify({ holderType: 'persona_fisica', holderName: 'Ana Creadora', assetName: 'Retrato', assetType: 'output', version: '1', aiUse: 'generated', visibility: 'public', declaration: true,
        ownerEmail: 'ana@example.com', digest: crypto.createHash('sha512').update('obra').digest('hex'), aiProvenance: { generator: 'Modelo X', promptSha512: crypto.createHash('sha512').update('un prompt').digest('hex'), humanContribution: 'Selección' } }) })).json();
    assert(sealed.ok, 'a public constancia to audit: ' + JSON.stringify(sealed));
    const pages = ['/constancias', `/verify/${sealed.number}`, '/verificar-lote', '/verificar-manifiesto', '/transparencia', '/integraciones'];
    const report = [];
    for (const scheme of ['light', 'dark']) {
      const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, colorScheme: scheme });
      const page = await context.newPage();
      for (const p of pages) {
        await page.goto(base + p, { waitUntil: 'load' });
        await page.evaluate(() => document.querySelectorAll('details').forEach(d => { d.open = true; }));   // audit the folded content too
        for (const problem of await page.evaluate(audit)) report.push(`[${scheme}] ${p}: ${problem}`);
        if (scheme === 'light') for (const problem of await keyboard(page)) report.push(`[keyboard] ${p}: ${problem}`);
      }
      await context.close();
    }
    // the account's tools inside the platform (.htk-shell dialog, light only like every Toolbook tool):
    // «Mis constancias» with a «Novedades» card (a rejected request), then «Solicitar una constancia»
    const exp = Math.floor(Date.now() / 1000) + 86400, host = `127.0.0.1:${appPort}`;
    const cookies = { period: sealCookie({ kind: 'platform-period-v1', host, state: 'active', subscription: { tier: 'pro', expiresAt: exp + 800000 }, days: 10, expiresAt: exp, proExpiresAt: exp, token: 't' }),
      consent: sealCookie({ kind: 'policy-consent-v1', host, version: '2026.12.03-1', receipt: '0b9c1f3e-1a2b-4c3d-8e4f-5a6b7c8d9e0f', acceptedAt: Math.floor(Date.now() / 1000) }),
      auth: sealCookie({ kind: 'auth-v1', host, uid: '33333333-2222-4333-8444-555555555555', email: 'ana@example.com', exp, ca: 0, ep: 0 }) };
    const accountCookie = `hashcod_platform_period_v1=${cookies.period}; hashcod_policy_consent_v1=${cookies.consent}; hashcod_auth_v1=${cookies.auth}`;
    const asked = await (await fetch(base + '/api/constancia/mine/requests', { method: 'POST', headers: { Cookie: accountCookie, Origin: base, 'Content-Type': 'application/json' },
      body: JSON.stringify({ holderType: 'persona_fisica', holderName: 'Ana Creadora', assetName: 'Boceto', assetType: 'output', version: '1', aiUse: 'assisted', visibility: 'public', declaration: true,
        digest: crypto.createHash('sha512').update('boceto').digest('hex') }) })).json();
    assert(asked.ok, 'a self-service request: ' + JSON.stringify(asked));
    const rejected = await (await fetch(base + '/api/constancia/requests', { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: gate, 'X-L8-Render-CF-IP': ADMIN_IP },
      body: JSON.stringify({ action: 'reject', id: asked.request.id, reason: 'Falta la versión final del archivo.' }) })).json();
    assert(rejected.ok, 'the admin rejects it with a reason');
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    await context.addCookies([['hashcod_platform_period_v1', cookies.period], ['hashcod_policy_consent_v1', cookies.consent], ['hashcod_auth_v1', cookies.auth]]
      .map(([name, value]) => ({ name, value, url: base + '/', httpOnly: true, sameSite: 'Strict' })));
    const page = await context.newPage();
    await page.route('**/api/platform-period', route => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, state: 'active', subscription: { tier: 'pro', expiresAt: exp + 800000 }, days: 10, expiresAt: exp, serverNow: Math.floor(Date.now() / 1000) }) }));
    await page.route('**/api/hashcod-shared-*', route => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, files: [], state: {}, text: '', updatedAt: 0 }) }));
    await page.goto(base + '/#constancias', { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('#d5SealTool .hst-updates', { timeout: 30000 });
    await page.waitForSelector(`#d5SealTool .hst-mine li:has-text("${sealed.number}")`);
    for (const problem of await page.evaluate(audit, '#d5SealTool')) report.push(`[tool] Mis constancias: ${problem}`);
    for (const problem of await keyboard(page, '#d5SealTool')) report.push(`[keyboard] Mis constancias: ${problem}`);
    // «Publicar proyecto»: the address form, then the project with its files, drop zone and actions
    await page.click('#d5SealTool button:has-text("Publicar como proyecto")');
    await page.waitForSelector('#d5SealTool .hst-project-create');
    for (const problem of await page.evaluate(audit, '#d5SealTool')) report.push(`[tool] Publicar proyecto: ${problem}`);
    for (const problem of await keyboard(page, '#d5SealTool')) report.push(`[keyboard] Publicar proyecto: ${problem}`);
    await page.click('#d5SealTool .hst-project-create button[type=submit]');
    await page.waitForSelector('#d5SealTool .hst-project-head', { timeout: 15000 });
    for (const problem of await page.evaluate(audit, '#d5SealTool')) report.push(`[tool] Proyecto: ${problem}`);
    for (const problem of await keyboard(page, '#d5SealTool')) report.push(`[keyboard] Proyecto: ${problem}`);
    await page.click('#d5SealTool button:has-text("Volver a mis constancias")');
    await page.waitForSelector('#d5SealTool .hst-mine');
    // publish that project, then audit the verification page with its «Proyecto alojado» card, light and dark
    const upload = await fetch(`${base}/api/constancia/mine/projects/file?number=${sealed.number}&path=obra.txt`, { method: 'POST', headers: { Cookie: accountCookie, Origin: base, 'Content-Type': 'application/octet-stream' }, body: 'obra' });
    assert.equal(upload.status, 201, 'the registered file uploads');
    const published = await (await fetch(`${base}/api/constancia/mine/projects`, { method: 'POST', headers: { Cookie: accountCookie, Origin: base, 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'publish', number: sealed.number }) })).json();
    assert.equal(published.project?.status, 'published', 'published: ' + JSON.stringify(published));
    // and link one of the account's servers (mode B): the page then also shows «Servidor del titular»
    execFileSync('php', ['-r', "require 'hashcod-nodes-lib.php'; hnodesPut('node:' . $argv[1], ['id' => $argv[1], 'number' => 9801, 'name' => 'Backend', 'owner_uid' => '33333333-2222-4333-8444-555555555555', 'owner_email' => 'ana@example.com', 'status' => 'active', 'visibility' => 'public', 'port' => 3000, 'created_at' => time(), 'owner_pro_until' => time() + 86400]);", a11yServer], { cwd: root, env });
    const linked = await (await fetch(`${base}/api/constancia/mine/servers`, { method: 'POST', headers: { Cookie: accountCookie, Origin: base, 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'link', number: sealed.number, server: a11yServer }) })).json();
    assert.equal(linked.links?.[sealed.number], a11yServer, 'server linked: ' + JSON.stringify(linked));
    for (const scheme of ['light', 'dark']) {
      const vctx = await browser.newContext({ viewport: { width: 390, height: 860 }, colorScheme: scheme });
      const vp = await vctx.newPage();
      await vp.goto(`${base}/verify/${sealed.number}`, { waitUntil: 'load' });
      await vp.waitForSelector('.cv-project a:has-text("Ver proyecto")');
      await vp.waitForSelector('.cv-project--declared a:has-text("Proyecto en vivo")');
      for (const problem of await vp.evaluate(audit)) report.push(`[${scheme}] /verify with project: ${problem}`);
      if (scheme === 'light') for (const problem of await keyboard(vp)) report.push(`[keyboard] /verify with project: ${problem}`);
      await vctx.close();
    }
    await page.click('#d5SealTool button:has-text("Solicitar una constancia")');
    await page.waitForSelector('#d5SealTool .hst-self');
    for (const problem of await page.evaluate(audit, '#d5SealTool')) report.push(`[tool] Solicitar una constancia: ${problem}`);
    for (const problem of await keyboard(page, '#d5SealTool')) report.push(`[keyboard] Solicitar una constancia: ${problem}`);
    await context.close();

    // the administrator's side of Constancias (admin dashboard): Emitir, Emitidas, Solicitudes, Integraciones, Resumen.
    // admin-dashboard.bundle.* is generated (never committed): build it here when it is missing.
    if (!fs.existsSync(path.join(root, 'components/admin-dashboard.bundle.js'))) {
      execFileSync('npx', ['esbuild', 'admin-entry.jsx', '--bundle', '--minify', '--format=iife', '--target=es2020', '--jsx=automatic', '--outfile=../components/admin-dashboard.bundle.js',
        "--define:process.env.NODE_ENV='\"production\"'".replace(/'/g, ''), '--external:/assets/*', '--external:/components/markdown/*'], { cwd: path.join(root, 'center-empty-state-build'), stdio: 'pipe' });
    }
    const pending = await (await fetch(base + '/api/constancia/mine/requests', { method: 'POST', headers: { Cookie: accountCookie, Origin: base, 'Content-Type': 'application/json' },
      body: JSON.stringify({ holderType: 'persona_fisica', holderName: 'Ana Creadora', assetName: 'Serie', assetType: 'output', version: '2', aiUse: 'generated', visibility: 'public', declaration: true,
        digest: crypto.createHash('sha512').update('serie').digest('hex') }) })).json();
    assert(pending.ok, 'a pending request for the admin queue');
    const adminCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const admin = await adminCtx.newPage();
    await admin.route(u => u.href.startsWith(base), async route => {
      const url = route.request().url();
      if (url === base + '/admin-test') return route.fulfill({ contentType: 'text/html', body: '<!doctype html><html lang="es"><head><meta charset="utf-8"><title>Administración · Constancias</title><link rel="stylesheet" href="/components/admin-dashboard.bundle.css"></head><body><div id="hashcodAdminRoot"></div><script src="/components/admin-dashboard.bundle.js"></script></body></html>' });
      if (url.includes('/api/admin/accounts')) return route.fulfill({ json: { ok: true, accounts: [{ email: 'ana@example.com' }] } });
      if (url.includes('/api/admin/')) return route.fulfill({ json: { ok: true } });
      const headers = { ...route.request().headers(), 'x-l8-render-cf-ip': ADMIN_IP };
      headers.cookie = [headers.cookie, gate].filter(Boolean).join('; ');
      return route.fulfill({ response: await route.fetch({ headers }) });
    });
    await admin.goto(base + '/admin-test#constancias');
    await admin.waitForSelector('#d5SealTool form.hst-body', { timeout: 30000 });
    const tabs = [['Emitir', '#d5SealTool form.hst-body'], ['Emitidas', '#d5SealTool .hst-list li'], ['Solicitudes', '#d5SealTool .hst-queue li'], ['Integraciones', '#d5SealTool .hst-integrations'], ['Resumen', '#d5SealTool .hss-tiles']];
    for (const [tab, ready] of tabs) {
      await admin.click(`#d5SealTool [role=tab]:has-text("${tab}")`);
      await admin.waitForSelector(ready, { timeout: 20000 });
      await admin.waitForTimeout(300);
      for (const problem of await admin.evaluate(audit, '#d5SealTool')) report.push(`[admin] ${tab}: ${problem}`);
      for (const problem of await keyboard(admin, '#d5SealTool')) report.push(`[admin keyboard] ${tab}: ${problem}`);
    }
    await admin.unrouteAll({ behavior: 'ignoreErrors' });
    await adminCtx.close();

    if (report.length) { console.error(report.join('\n')); }
    assert.deepEqual(report, [], `${report.length} accessibility problems`);
    console.log(`Constancia a11y: ${pages.length} public pages (light and dark; /verify also with its hosted project and the owner's server, on a phone), the account's tools (Mis constancias with Novedades, Publicar proyecto, Solicitar una constancia) and the admin tabs (Emitir, Emitidas, Solicitudes, Integraciones, Resumen) — contrast, names, headings, keyboard and focus OK`);
  } catch (e) { console.error(e.message || e); process.exitCode = 1; }
  finally { try { execFileSync('php', ['-r', "require 'hashcod-nodes-lib.php'; hnodesDel('node:' . $argv[1]); hnodesDel('seen:' . $argv[1]);", a11yServer], { cwd: root, env }); } catch {}
    await browser.close(); servers.forEach(s => s.close()); fs.rmSync(tmp, { recursive: true, force: true }); setImmediate(() => process.exit(process.exitCode || 0)); }
})();
