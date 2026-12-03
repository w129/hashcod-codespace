'use strict';
// Negocio > Gasto RaaS in the admin (2026-12-03), in Chromium, at 1280 and 390 px:
//  1. The real PHP router: /api/admin/raas-spend is an admin route (refused without the admin ticket) that never asks for «Entrar gratis».
//  2. The data the view shows comes from the real library: a PHP script charges two accounts through the real journal and builds the
//     report with admin-raas-spend-lib.php (plus months back to 2025, and a deleted account); the real admin bundle renders it:
//     totals, every month (no 3-month cut), each account expanding into months and tools, the «Con gasto» filter, search, the CSV
//     with every account × month × tool, and the black «Premium+» tag.
// RAAS_SPEND_SHOT=<file.png> saves screenshots (-<width>.png).
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { spawn, execFileSync } = require('node:child_process');
const path = require('node:path'), fs = require('node:fs'), os = require('node:os');
const root = path.resolve(__dirname, '../..');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'raas-spend-'));

// the report, built by the real library from real journal entries (file storage), then the journal files are removed
const script = path.join(tmp, 'report.php');
fs.writeFileSync(script, `<?php
putenv('REDIS_URL'); putenv('L8_SHARED_STATE_URL'); putenv('HASHCOD_STATE_DATABASE_URL'); putenv('HASHCOD_SEAL_DATABASE_URL');
require ${JSON.stringify(path.join(root, 'platform-raas-lib.php'))};
require ${JSON.stringify(path.join(root, 'admin-raas-spend-lib.php'))};
$uuid = fn() => sprintf('%08x-0000-4000-8000-%012x', random_int(0, 0xffffffff), random_int(0, 0xffffffffffff));
[$ana, $luis, $sin, $gone] = [$uuid(), $uuid(), $uuid(), $uuid()];   // fresh ids: no journal from other runs
$files = [pjFile('u:' . $ana), pjFile('u:' . $luis), raasFile(raasAccountBucket($ana))];
try {
  raasChargeAccount(['uid' => $ana, 'email' => 'ana@example.com'], 'psot-cert', 'Certificado PSOT HC-2026-000123 emitido a tu cuenta');
  pjAppend('u:' . $ana, 'raas', 'Abrió PdfCraft', raasPrice('m-pdfcraft'));
  pjAppend('u:' . $ana, 'raas', 'Abrió PdfCraft', raasPrice('m-pdfcraft'));
  pjAppend('u:' . $luis, 'raas', 'Entró a Jupyter MFA', raasPrice('m-jupyter'));
  $entries = adminRaasSpendEntries([$ana, $luis, $sin]);
} finally { foreach ($files as $f) @unlink($f); }
// older months: the same entry shape the journal writes, with the timestamps of 2025 (the journal itself always stamps «now»)
$at = fn($d) => (new DateTimeImmutable($d, new DateTimeZone('UTC')))->getTimestamp();
$entries[$ana][] = ['t' => $at('2025-02-10 15:00'), 'kind' => 'raas', 'label' => 'Abrió Cuaderno de IA', 'usd' => 0.5];
$entries[$ana][] = ['t' => $at('2025-07-04 09:00'), 'kind' => 'raas', 'label' => 'Abrió Hashcod Craft', 'usd' => 3.0];
$entries[$gone] = [['t' => $at('2026-01-20 12:00'), 'kind' => 'raas', 'label' => 'Abrió Sherlock', 'usd' => 1.67]];
$now = time();
$accounts = [['id' => $ana, 'email' => 'ana@example.com', 'pro' => ['plan' => 'month', 'until' => $now + 86400]], ['id' => $luis, 'email' => 'luis@example.com', 'pro' => null], ['id' => $sin, 'email' => 'sin@example.com', 'pro' => null]];
echo json_encode(adminRaasSpendReport($accounts, $entries, $now) + ['truncated' => false], JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
`);
const report = JSON.parse(execFileSync('php', [script], { cwd: root, encoding: 'utf8' }));
const month = new Date().toISOString().slice(0, 7);

(async () => {
  // ---- 1. the real router
  const port = 44000 + Math.floor(Math.random() * 2000);
  const server = spawn('php', ['-S', `127.0.0.1:${port}`, 'router.php'], { cwd: root, stdio: 'ignore', env: { ...process.env, HASHCOD_SEAL_DB: path.join(tmp, 'seal.sqlite'), HASHCOD_SEAL_DATA_DIR: path.join(tmp, 'data'), HASHCOD_STATE_DATABASE_URL: '' } });
  const browser = await chromium.launch();
  try {
    for (let i = 0; i < 60; i++) { try { if ((await fetch(`http://127.0.0.1:${port}/robots.txt`)).ok) break; } catch {} await sleep(150); }
    const r = await fetch(`http://127.0.0.1:${port}/api/admin/raas-spend`);
    const body = await r.json().catch(() => ({}));
    assert.equal(r.status, 403, 'not the administrator: refused');
    assert.doesNotMatch(String(body.code || ''), /^platform_period/, 'an admin route: it never asks for «Entrar gratis»');
    assert.ok(!('accounts' in body), 'nothing about the accounts leaks');

    // ---- 2. the report from the real library
    assert.equal(report.accounts[0].email, 'ana@example.com', 'most spent first');
    assert.equal(report.accounts[0].totalUsd, 72.1, 'Ana: PSOT US$67 + 2 × PdfCraft US$0.80 + US$0.50 + US$3.00 = US$72.10');
    assert.deepEqual(report.accounts[0].months.map(m => m.month), [month, '2025-07', '2025-02'], 'every month, back to 2025');
    assert.equal(report.accounts.find(a => a.email === 'sin@example.com').totalUsd, 0, 'an account that never spent');
    assert.ok(report.accounts.find(a => a.deleted)?.totalUsd === 1.67, 'a deleted account keeps its spend');

    for (const width of [1280, 390]) {
      const context = await browser.newContext({ viewport: { width, height: 900 }, locale: 'es-ES', acceptDownloads: true });
      const page = await context.newPage();
      const errors = []; page.on('pageerror', e => errors.push(String(e)));
      const origin = 'https://admin.test';
      await context.route(origin + '/**', async route => {
        const url = new URL(route.request().url());
        if (url.pathname === '/') return route.fulfill({ contentType: 'text/html', body: '<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/components/admin-dashboard.bundle.css"></head><body><div id="hashcodAdminRoot"></div><script src="/components/admin-dashboard.bundle.js"></script></body></html>' });
        if (url.pathname.startsWith('/components/')) return route.fulfill({ path: path.join(root, url.pathname) });
        if (url.pathname === '/api/admin/raas-spend') return route.fulfill({ json: report });
        return route.fulfill({ json: { ok: false } });
      });
      await page.goto(origin + '/#gasto-raas');
      await page.getByRole('heading', { name: 'Gasto RaaS por cuenta' }).waitFor();
      await page.locator('[data-testid="spend-row"]').first().waitFor();
      assert.equal(await page.locator('[data-testid="spend-total"]').textContent(), `US$${report.totalUsd.toFixed(2)}`, 'all-time total');
      assert.equal(await page.locator('[data-testid="spend-month"]').textContent(), `US$${report.monthUsd.toFixed(2)}`, 'this month');
      assert.equal(await page.locator('.hrs-bars li').count(), report.months.length, 'one bar per month with spend');
      assert.equal(await page.locator('[data-testid="spend-row"]').count(), 4, 'every account, including the one that never spent and the deleted one');
      const ana = page.locator('[data-testid="spend-row"]').first();
      assert.match(await ana.textContent(), /ana@example\.comPremium\+.*US\$72\.10/);
      const tag = await page.locator('.hrs-premium').first().evaluate(el => ({ bg: getComputedStyle(el).backgroundColor, fg: getComputedStyle(el).color, plus: parseFloat(getComputedStyle(el.querySelector('b')).fontSize), text: parseFloat(getComputedStyle(el).fontSize) }));
      assert.deepEqual([tag.bg, tag.fg], ['rgb(10, 10, 10)', 'rgb(255, 255, 255)'], 'Premium+: black with white text');
      assert.ok(tag.plus > tag.text, 'its «+» a little bigger');
      // expand: every month with its tools
      await ana.locator('.hrs-acct-head').click();
      await ana.locator('.hrs-month').nth(2).waitFor();
      assert.equal(await ana.locator('.hrs-acct-head').getAttribute('aria-expanded'), 'true');
      const months = await ana.locator('.hrs-month-head span:first-child').allTextContents();
      assert.equal(months.length, 3); assert.match(months[1], /^Julio de 2025$|^Julio 2025$/i); assert.match(months[2], /febrero/i);
      assert.match(await ana.locator('.hrs-month').first().textContent(), /Certificado PSOT1 ×US\$67\.00PdfCraft2 ×US\$1\.60/);
      if (process.env.RAAS_SPEND_SHOT) { await page.waitForTimeout(350); await page.screenshot({ path: process.env.RAAS_SPEND_SHOT.replace(/\.png$/, `-${width}.png`), fullPage: true }); }
      // the zero-spend account cannot expand; the deleted one says so
      const sin = page.locator('[data-testid="spend-row"]', { hasText: 'sin@example.com' });
      await sin.locator('.hrs-acct-head').click();
      await sin.locator('[data-testid="debt-balance"]').waitFor();
      assert.equal(await sin.locator('.hrs-month').count(), 0, 'without spend it opens only the debt panel (no months)');
      assert.equal(await sin.locator('[data-testid="debt-balance"]').textContent(), 'US$0.00');
      assert.equal(await sin.locator('[data-testid="debt-state"]').count(), 0, 'an account up to date carries no debt pill');
      assert.equal(await sin.locator('[data-testid="pay-credit-hint"]').count(), 0);
      await sin.locator('[data-testid="pay-usd"]').fill('161.68');
      assert.match(await sin.locator('[data-testid="pay-credit-hint"]').textContent(), /No hay saldo que cubrir: deja US\$161\.68 a favor/, 'an amount above the balance says it stays as credit');
      await sin.locator('[data-testid="pay-usd"]').fill('');
      assert.match(await page.locator('[data-testid="spend-row"]', { hasText: 'Cuenta eliminada' }).textContent(), /su gasto se conserva.*US\$1\.67/);
      // filter and search
      await page.getByRole('button', { name: /^Con gasto/ }).click();
      assert.equal(await page.locator('[data-testid="spend-row"]').count(), 3, '«Con gasto» hides the account that never spent');
      await page.getByPlaceholder('Buscar por correo').fill('luis');
      assert.equal(await page.locator('[data-testid="spend-row"]').count(), 1);
      assert.match(await page.locator('[data-testid="spend-row"]').textContent(), /luis@example\.com.*US\$20\.00/);
      await page.getByPlaceholder('Buscar por correo').fill('');
      // CSV: every account × month × tool
      const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'CSV' }).click()]);
      const csv = fs.readFileSync(await download.path(), 'utf8').replace(/^﻿/, '').trim().split('\r\n');
      assert.equal(csv[0], 'cuenta,id,mes,herramienta,usos,usd');
      assert.equal(csv.length - 1, report.accounts.reduce((n, a) => n + a.months.reduce((k, m) => k + m.tools.length, 0), 0), 'one line per account, month and tool');
      assert.ok(csv.includes(`"ana@example.com","${report.accounts[0].id}",2025-02,"Cuaderno de IA",1,0.50`), 'months from 2025 are in the CSV');
      // no horizontal scroll on a phone
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), `no horizontal page scroll at ${width}px`);
      assert.deepEqual(errors, []);
      await context.close();
      console.log(`Gasto RaaS ${width}px: totals, every month, expand by month and tool, filter, search, CSV, black Premium+ tag OK`);
    }
  } finally { await browser.close(); server.kill(); fs.rmSync(tmp, { recursive: true, force: true }); }
})().catch(e => { console.error(e); process.exit(1); });
