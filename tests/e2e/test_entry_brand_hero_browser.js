// Cabecera de inicio (logotipo de Hashcod Codespace + OpencriptG by Hashcod, components/entry-brand-hero.css): el contenido central
// va centrado en vertical y, con muchos archivos, subía hasta pegarse o meterse debajo de la cabecera. Con 0 y con 25 archivos y a
// varias alturas de ventana de escritorio, el icono central queda siempre al menos a 20 px de la cabecera.
//   node tests/e2e/test_entry_brand_hero_browser.js
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const http = require('node:http'), fs = require('node:fs'), path = require('node:path');
const { execFileSync } = require('node:child_process');
const root = path.resolve(__dirname, '../..');
const html = execFileSync(process.env.PHP_BIN || 'php', ['-r', "putenv('L8_CODE_ACCESS_REQUIRED=0'); require 'mldsa-access.php'; echo mldsaGateHtml('/', true);"], { cwd: root }).toString();
const types = { '.css': 'text/css', '.js': 'application/javascript', '.mjs': 'application/javascript', '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp' };
let fileCount = 0;
const server = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x'); const now = Math.floor(Date.now() / 1000);
  const json = (data, status = 200) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(data)); };
  if (u.pathname === '/') { res.setHeader('Content-Type', 'text/html; charset=utf-8'); return res.end(html); }
  if (u.pathname === '/api/platform-period') return json({ ok: true, state: 'active', subscription: { tier: 'pro', expiresAt: now + 864000 }, days: 10, expiresAt: now + 864000, serverNow: now });
  if (u.pathname === '/api/platform-auth') return json({ ok: true, required: true, signedIn: true, userId: '12345678-1234-4234-8234-123456789abc' });
  if (u.pathname === '/api/hashcod-file-vault' || u.pathname === '/api/hashcod-shared-files')
    return json({ ok: true, files: Array.from({ length: fileCount }, (_, i) => ({ id: 'f' + i, name: 'Archivo_' + i + '.pdf', type: 'application/pdf', size: 1000 + i, uploadedAt: new Date().toISOString() })) });
  if (u.pathname.startsWith('/api/')) return json({ ok: false }, 503);
  const f = path.join(root, decodeURIComponent(u.pathname));
  if (!f.startsWith(root + path.sep) || !fs.existsSync(f) || !fs.statSync(f).isFile()) { res.writeHead(404); return res.end(); }
  res.setHeader('Content-Type', types[path.extname(f)] || 'application/octet-stream'); fs.createReadStream(f).pipe(res);
});
(async () => {
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
  try {
    for (const files of [0, 25]) {
      fileCount = files;
      for (const [w, h] of [[1335, 560], [1335, 620], [1440, 900]]) {
        const page = await browser.newPage({ viewport: { width: w, height: h } });
        await page.goto(`http://127.0.0.1:${server.address().port}/`);
        await page.waitForSelector('.center-empty-state-icon', { timeout: 20000 });
        if (files) await page.waitForFunction(n => document.querySelectorAll('#d5FilesExplorer li, #d5FilesExplorer [role="treeitem"], #d5FilesExplorer button').length >= n, Math.min(files, 5), { timeout: 20000 });
        await page.waitForTimeout(800);
        const gap = await page.evaluate(() => Math.round(document.querySelector('.center-empty-state-icon').getBoundingClientRect().top - document.querySelector('#d5BrandHero').getBoundingClientRect().bottom));
        assert(gap >= 20, `${files} archivos, ${w}x${h}: el icono central queda a ${gap} px de la cabecera (mínimo 20)`);
        await page.close();
      }
    }
    console.log('Cabecera de inicio: nunca se pega al contenido (0 y 25 archivos, 560–900 px de alto).');
  } finally { await browser.close(); server.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; });
