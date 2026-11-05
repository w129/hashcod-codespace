'use strict';
// Accessibility audit of the public constancia pages (/constancias, /verify/HC-…, /verificar-lote, /verificar-manifiesto,
// /transparencia, /integraciones), light and dark: WCAG AA text contrast, accessible names, one h1 and no skipped
// heading levels, lang/title, every control reachable with Tab and a visible focus indicator. Own rules, no extra deps.
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { spawn, execFileSync } = require('node:child_process');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), crypto = require('node:crypto');
const root = path.resolve(__dirname, '../..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cst-a11y-'));
const tsaDir = path.join(tmp, 'tsa'); fs.mkdirSync(tsaDir);
const sh = cmd => execFileSync('bash', ['-c', cmd], { stdio: 'pipe' });
sh(`cd ${tsaDir} && openssl req -x509 -newkey rsa:2048 -nodes -keyout ca.key -out cacert.pem -subj '/CN=Test CA' -days 2 2>/dev/null && openssl req -newkey rsa:2048 -nodes -keyout tsa.key -out tsa.csr -subj '/CN=Test TSA' 2>/dev/null && printf 'extendedKeyUsage=critical,timeStamping\\n' > ext.cnf && openssl x509 -req -in tsa.csr -CA cacert.pem -CAkey ca.key -CAcreateserial -out tsa.crt -days 2 -extfile ext.cnf 2>/dev/null && echo 01 > tsaserial`);
fs.writeFileSync(path.join(tsaDir, 'tsa.cnf'), `[ tsa ]\ndefault_tsa = t\n[ t ]\ndir = ${tsaDir}\nserial = $dir/tsaserial\ncrypto_device = builtin\nsigner_cert = $dir/tsa.crt\ncerts = $dir/cacert.pem\nsigner_key = $dir/tsa.key\nsigner_digest = sha256\ndefault_policy = 1.2.3.4.1\ndigests = sha256, sha512\naccuracy = secs:1\nordering = yes\ntsa_name = yes\ness_cert_id_alg = sha256\n`);
const tsaPort = 21000 + Math.floor(Math.random() * 5000), appPort = 27000 + Math.floor(Math.random() * 5000);
const env = { ...process.env, TSA_DIR: tsaDir, HASHCOD_SEAL_DB: path.join(tmp, 'db.sqlite'), HASHCOD_SEAL_DATA_DIR: path.join(tmp, 'data'), HASHCOD_SEAL_ED25519_SEED_B64: crypto.randomBytes(32).toString('base64'),
  HASHCOD_TSA_URL: `http://127.0.0.1:${tsaPort}/`, HASHCOD_TSA2_URL: 'off', HASHCOD_SEAL_DOMAIN: 'hashcodcodespace.dev', HASHCOD_TSA_CA_FILE: path.join(tsaDir, 'cacert.pem'),
  HASHCOD_OTS_CALENDARS: 'off', RENDER: 'true', L8_AUTH_PEPPER: 'p'.repeat(40), APP_ENV: 'test' };
const tsa = spawn('php', ['-S', `127.0.0.1:${tsaPort}`, path.join(root, 'tests/fixtures/local-tsa.php')], { env, stdio: 'ignore' });
const app = spawn('php', ['-S', `127.0.0.1:${appPort}`, 'router.php'], { env, cwd: root, stdio: 'ignore' });
const base = `http://127.0.0.1:${appPort}`;
const ADMIN_IP = '38.196.115.4';
const gate = '__Host-hashcod_admin_ticket=' + execFileSync('php', ['-r', 'require "admin-device.php"; echo adminIssueTicket($argv[1]);', ADMIN_IP], { cwd: root, env, encoding: 'utf8' }).trim();
const sleep = ms => new Promise(r => setTimeout(r, ms));

// Runs in the page: every rule returns a list of problems (empty = pass).
function audit() {
  const problems = [];
  const describe = el => { const id = el.id ? '#' + el.id : ''; const cls = typeof el.className === 'string' && el.className ? '.' + el.className.trim().split(/\s+/).join('.') : '';
    return `${el.tagName.toLowerCase()}${id}${cls} «${(el.innerText || el.getAttribute('aria-label') || '').trim().slice(0, 40)}»`; };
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
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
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
  for (const el of document.querySelectorAll('a[href], button, input:not([type=hidden]), select, textarea, [role=button], summary')) {
    if (!visible(el) && !(el.tagName === 'INPUT' && el.type === 'file')) continue;
    if (!name(el)) problems.push(`no accessible name: ${describe(el)}`);
  }
  for (const img of document.querySelectorAll('img')) if (!img.hasAttribute('alt')) problems.push(`img without alt: ${img.src.slice(-40)}`);
  // --- document: lang, title, one h1, no skipped heading levels
  if (!document.documentElement.lang) problems.push('html without lang');
  if (!document.title.trim()) problems.push('empty <title>');
  const headings = [...document.querySelectorAll('h1, h2, h3, h4, h5, h6')].filter(visible).map(h => Number(h.tagName[1]));
  if (headings.filter(l => l === 1).length !== 1) problems.push(`expected one h1, found ${headings.filter(l => l === 1).length}`);
  headings.forEach((l, i) => { if (i && l > headings[i - 1] + 1) problems.push(`heading level jumps from h${headings[i - 1]} to h${l}`); });
  return problems;
}

async function keyboard(page) {
  // every visible focusable control must be reached with Tab, and show a focus indicator when it is
  const expected = await page.evaluate(() => [...document.querySelectorAll('a[href], button:not([disabled]), input:not([type=hidden]):not([disabled]), select, textarea, summary, [tabindex]:not([tabindex="-1"])')]
    .filter(el => { const r = el.getBoundingClientRect(), s = getComputedStyle(el); return r.width > 1 && r.height > 1 && s.visibility !== 'hidden' && el.tabIndex >= 0 && !el.closest('[hidden], details:not([open]) > :not(summary)'); })
    .map((el, i) => { el.dataset.a11yIdx = String(i); return i; }).length);
  const reached = new Set(), problems = [];
  await page.evaluate(() => document.activeElement?.blur());
  for (let i = 0; i < 400; i++) {
    await page.keyboard.press('Tab');
    const info = await page.evaluate(() => {
      const el = document.activeElement;
      if (!el || el === document.body) return null;
      const s = getComputedStyle(el), ring = (s.outlineStyle !== 'none' && parseFloat(s.outlineWidth) > 0) || (s.boxShadow && s.boxShadow !== 'none');
      return { idx: el.dataset.a11yIdx ?? null, ring, label: `${el.tagName.toLowerCase()}${el.id ? '#' + el.id : ''} «${(el.innerText || el.getAttribute('aria-label') || '').trim().slice(0, 30)}»` };
    });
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
  const browser = await chromium.launch();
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
    if (report.length) { console.error(report.join('\n')); }
    assert.deepEqual(report, [], `${report.length} accessibility problems`);
    console.log(`Constancia a11y: ${pages.length} public pages, light and dark — contrast, names, headings, keyboard and focus OK`);
  } catch (e) { console.error(e.message || e); process.exitCode = 1; }
  finally { await browser.close(); app.kill(); tsa.kill(); fs.rmSync(tmp, { recursive: true, force: true }); }
})();
