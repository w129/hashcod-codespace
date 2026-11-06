// Screenshots for the platform manual: local platform over HTTPS with sample data, Chromium at 1440x900 (and a phone).
const start = require('./env.cjs');
const { chromium } = require('playwright');
const https = require('node:https'), tlsMod = require('node:tls'), crypto = require('node:crypto'), fs = require('node:fs');
const OUT = __dirname + '/shots';
const sha = s => crypto.createHash('sha512').update(s).digest('hex');
const log = [];

(async () => {
  const e = await start();
  const { base } = e;
  const u = new URL(base);
  const req = (host, method, p, { body, headers = {} } = {}) => new Promise((resolve, reject) => {
    const data = body === undefined ? null : (Buffer.isBuffer(body) ? body : Buffer.from(typeof body === 'string' ? body : JSON.stringify(body)));
    const q = https.request({ hostname: u.hostname, port: u.port, path: p, method, checkServerIdentity: (_, cert) => tlsMod.checkServerIdentity(u.hostname, cert),
      headers: { Host: host, ...headers, ...(data ? { 'Content-Length': data.length } : {}) } }, res => { const c = []; res.on('data', d => c.push(d)); res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(c) })); });
    q.on('error', reject); if (data) q.write(data); q.end();
  });
  const admin = (method, p, body) => req('hashcodcodespace.dev', method, p, { body, headers: { 'X-L8-Render-CF-IP': e.ADMIN_IP, Cookie: e.gate, ...(body !== undefined ? { Origin: 'https://hashcodcodespace.dev', 'Content-Type': 'application/json' } : { 'Sec-Fetch-Site': 'same-origin' }) } });
  const account = async (p, json, raw) => { const r = await fetch(base + p, { method: json || raw ? 'POST' : 'GET', headers: { Cookie: e.cookieHeader, Origin: base, ...(json ? { 'Content-Type': 'application/json' } : {}), ...(raw ? { 'Content-Type': 'application/octet-stream' } : {}) }, body: json ? JSON.stringify(json) : raw }); return r.json(); };
  const sealAs = async body => { const r = await fetch(base + '/api/constancia/seal', { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: e.gate, 'X-L8-Render-CF-IP': e.ADMIN_IP }, body: JSON.stringify(body) }); const j = await r.json(); if (!j.ok) throw new Error('seal ' + JSON.stringify(j)); return j.number; };
  const wait = ms => new Promise(r => setTimeout(r, ms));
  const nodeId = 'nman' + crypto.randomBytes(4).toString('hex').slice(0, 7);
  let reportId = '';

  // ---------- sample data ----------
  const form = { holderType: 'persona_fisica', holderName: 'Ana Creadora', assetType: 'output', version: '1', aiUse: 'generated', visibility: 'public', declaration: true, ownerEmail: e.email };
  const site = { 'index.html': '<!doctype html><html lang="es"><head><meta charset="utf-8"><title>Estudio Ana</title><link rel="stylesheet" href="style.css"></head><body><main><h1>Estudio Ana</h1><p>Portafolio creado con IA y tokenizado en Hashcod.</p><a href="obra.html">Ver la obra</a></main></body></html>',
    'style.css': 'body{margin:0;min-height:100vh;display:grid;place-items:center;background:#f6f6f3;font:16px/1.5 system-ui;color:#141413}main{max-width:560px;padding:32px;border:1px solid #e3e3de;border-radius:16px;background:#fff}h1{margin:0 0 8px;color:#1d7a46}',
    'obra.html': '<!doctype html><html lang="es"><head><meta charset="utf-8"><title>La obra</title><link rel="stylesheet" href="style.css"></head><body><main><h1>La obra</h1><p>Serie de ilustraciones generadas con IA y editadas a mano.</p></main></body></html>' };
  const retrato = await sealAs({ ...form, assetName: 'Retrato al óleo', digest: sha('retrato'), aiProvenance: { generator: 'Modelo de imagen', humanContribution: 'Selección y retoque' } });
  const web = await sealAs({ ...form, assetName: 'Estudio Ana (web)', manifest: Object.entries(site).map(([p, c]) => ({ path: p, sha512: sha(c) })) });
  await account('/api/constancia/mine/requests', { holderType: 'persona_fisica', holderName: 'Ana Creadora', assetName: 'Canción «Mar»', assetType: 'output', version: '1', aiUse: 'assisted', visibility: 'public', declaration: true, digest: sha('cancion') });
  let j = await account('/api/constancia/mine/projects', { action: 'create', number: web, slug: 'estudio-ana' });
  for (const [p, c] of Object.entries(site)) await account(`/api/constancia/mine/projects/file?number=${web}&path=${encodeURIComponent(p)}`, null, c);
  j = await account('/api/constancia/mine/projects', { action: 'publish', number: web });
  e.php(`require 'hashcod-nodes-lib.php'; hnodesPut('node:' . $argv[1], ['id' => $argv[1], 'number' => 7, 'name' => 'PC del estudio', 'owner_uid' => $argv[2], 'owner_email' => $argv[3], 'status' => 'active', 'visibility' => 'public', 'port' => 3000, 'os' => 'Windows 11', 'agent' => '1.4.0', 'created_at' => time() - 86400 * 3, 'owner_pro_until' => time() + 86400 * 30]); hnodesPut('seen:' . $argv[1], ['at' => time() + 7200, 'os' => 'Windows 11', 'agent' => '1.4.0', 'tunnel' => 'running', 'appUp' => true]);`, [nodeId, e.uid, e.email]);
  await account('/api/constancia/mine/servers', { action: 'link', number: web, server: nodeId });
  const rep = await (await fetch(base + '/api/nodes/report', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: base, 'X-Requested-With': 'XMLHttpRequest' }, body: JSON.stringify({ server: 'https://estudio-ana.p.hashcodcodespace.dev/', reason: 'copyright', details: 'Ejemplo de denuncia: dice que la ilustración es suya.' }) })).json();
  reportId = rep.id || '';
  console.log('data', retrato, web, j.ok, reportId);

  // ---------- browser ----------
  const browser = await chromium.launch();
  const period = { ok: true, state: 'active', subscription: { tier: 'pro', expiresAt: e.exp + 800000 }, days: 10, expiresAt: e.exp, serverNow: Math.floor(Date.now() / 1000) };
  const newPage = async (width = 1440, height = 900, scheme = 'light') => {
    const ctx = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width, height }, deviceScaleFactor: 1, colorScheme: scheme });
    await ctx.addCookies(e.cookies);
    const p = await ctx.newPage();
    await p.route('**/api/platform-period', r => r.fulfill({ json: period }));
    return p;
  };
  const shot = async (name, fn, opts = {}) => {
    try { await fn(); await wait(opts.settle ?? 1800); await opts.page.screenshot({ path: `${OUT}/${name}.png`, fullPage: !!opts.full, ...(opts.clip ? { clip: opts.clip } : {}) }); log.push(['ok', name]); }
    catch (err) { log.push(['FAIL', name, String(err.message).split('\n')[0]]); }
  };
  const home = async p => { await p.goto(base + '/', { waitUntil: 'domcontentloaded' }); await p.waitForSelector('#d5SealTrigger', { timeout: 30000 }); await wait(3500); };
  // numbered badges over areas (for the overview pictures)
  const badges = (p, items) => p.evaluate(items => {
    document.querySelectorAll('.manual-badge').forEach(n => n.remove());
    items.forEach(([sel, n]) => {
      const el = typeof sel === 'string' ? document.querySelector(sel) : null; if (!el) return;
      const r = el.getBoundingClientRect();
      const b = document.createElement('div'); b.className = 'manual-badge'; b.textContent = n;
      Object.assign(b.style, { position: 'fixed', left: Math.max(2, r.left - 12) + 'px', top: Math.max(2, r.top - 12) + 'px', width: '26px', height: '26px', borderRadius: '50%', background: '#d93025', color: '#fff',
        font: '700 13px/26px system-ui', textAlign: 'center', zIndex: 2147483647, boxShadow: '0 0 0 3px #fff, 0 2px 8px #0005' });
      document.body.appendChild(b);
      const o = document.createElement('div'); o.className = 'manual-badge';
      Object.assign(o.style, { position: 'fixed', left: r.left - 4 + 'px', top: r.top - 4 + 'px', width: r.width + 8 + 'px', height: r.height + 8 + 'px', border: '2px solid #d93025', borderRadius: '10px', zIndex: 2147483646, pointerEvents: 'none' });
      document.body.appendChild(o);
    });
  }, items);

  const p = await newPage();
  // 1. home overview
  await home(p);
  await shot('01-portada', async () => {}, { page: p });
  await shot('02-portada-areas', () => badges(p, [['[aria-label="Abrir Hashcod Codespace"]', 1], ['#d5ExpandingAction1', 3], ['[aria-label="Página 1"]', 4], ['#d5MagpieTrigger', 5],
    ['#d5FormsTrigger', 6], ['#d5TortoiseTrigger', 7], ['#hashcodPageMascot', 9], ['[aria-label="Clic en el puntero"]', 10], ['#hashcodCloudLauncher', 11]]).then(() => p.evaluate(() => {
      const cmd = [...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Hashcod Command'); if (cmd) cmd.setAttribute('data-manual', 'cmd');
      const files = [...document.querySelectorAll('*')].find(n => n.childElementCount < 4 && n.textContent.trim() === 'Files'); if (files) files.closest('div')?.setAttribute('data-manual', 'files');
    })).then(() => p.evaluate(() => {})).then(async () => {
      await p.evaluate(() => {
        const add = (el, n) => { if (!el) return; const r = el.getBoundingClientRect(); const b = document.createElement('div'); b.className = 'manual-badge'; b.textContent = n;
          Object.assign(b.style, { position: 'fixed', left: Math.max(2, r.left - 12) + 'px', top: Math.max(2, r.top - 12) + 'px', width: '26px', height: '26px', borderRadius: '50%', background: '#d93025', color: '#fff', font: '700 13px/26px system-ui', textAlign: 'center', zIndex: 2147483647, boxShadow: '0 0 0 3px #fff, 0 2px 8px #0005' }); document.body.appendChild(b);
          const o = document.createElement('div'); o.className = 'manual-badge'; Object.assign(o.style, { position: 'fixed', left: r.left - 4 + 'px', top: r.top - 4 + 'px', width: r.width + 8 + 'px', height: r.height + 8 + 'px', border: '2px solid #d93025', borderRadius: '10px', zIndex: 2147483646, pointerEvents: 'none' }); document.body.appendChild(o); };
        add(document.querySelector('[data-manual=cmd]'), 2);
        const files = [...document.querySelectorAll('div')].filter(d => d.textContent.trim().startsWith('Files') && d.getBoundingClientRect().width > 300 && d.getBoundingClientRect().width < 700).pop(); add(files, 8);
        add([...document.querySelectorAll('button, a')].find(b => b.textContent.includes('Ver planes de Hashcod Pro')), 12);
        add([...document.querySelectorAll('button, a, div')].filter(b => b.textContent.trim().startsWith('Control IA') && b.getBoundingClientRect().width < 200).pop(), 13);
      });
    }), { page: p });
  // full page with the toolbook
  await home(p);
  await shot('03-portada-completa', async () => {}, { page: p, full: true });
  await shot('04-toolbook', async () => { await p.evaluate(() => document.querySelector('[aria-label="Abrir Cuaderno de IA"]').scrollIntoView({ block: 'center' })); }, { page: p });

  // 2. action bar pages
  for (const n of [2, 3]) { await home(p); await shot(`05-barra-pagina-${n}`, () => p.click(`[aria-label="Página ${n}"]`), { page: p, clip: { x: 320, y: 300, width: 1000, height: 220 } }); }

  // 3. each area opened
  const areas = [
    ['10-hashcod-command', async () => { const b = p.locator('button', { hasText: 'Hashcod Command' }).first(); await b.click(); }],
    ['11-tokenizacion', () => p.click('#d5ExpandingAction1')],
    ['12-ubicacion', () => p.click('#d5ExpandingAction4')],
    ['13-roles-skills', () => p.click('#d5ExpandingAction3')],
    ['14-magpie', () => p.click('#d5MagpieTrigger')],
    ['15-archivos', () => p.click('#d5FileVaultTrigger')],
    ['16-analizar-pdf', () => p.click('#d5PdfExtractTrigger')],
    ['17-fabrica-hin', () => p.click('#d5HinFactoryTrigger')],
    ['18-biblioteca-analisis', () => p.click('#d5AnalysisLibraryTrigger')],
    ['19-formularios', () => p.click('#d5FormsTrigger')],
    ['20-tortuga', () => p.click('#d5TortoiseTrigger')],
    ['21-hashcod-cloud', () => p.click('#hashcodCloudLauncher')],
    ['22-barra-superior', () => p.click('[aria-label="Abrir Hashcod Codespace"]')],
    ['23-control-ia', async () => { await p.locator('text=Control IA').last().click(); }],
    ['24-panda', () => p.click('#hashcodPageMascot')],
    ['25-vista-archivo', () => p.click('[aria-label^="Preview para"]')],
  ];
  for (const [name, fn] of areas) { await home(p); await shot(name, fn, { page: p, settle: 3000 }); }
  const tools = ['Cuaderno de IA', 'Diagramas', 'Backend', 'drawDB', 'Empaquetador', 'Espacio de agentes', 'Hashcod Bash', 'Constructor visual', 'Escáner OCR', 'Hashcod Craft', 'Anatomy', 'OpenCode',
    'OpenDesign', 'TwinDesk', 'Instalador APK', 'Sistema de Diseño', 'OpenFilm Studio', 'Enviar archivos', 'Mis servidores'];
  let i = 30;
  for (const t of tools) { await home(p); await shot(`${i++}-tool-${t.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-')}`, () => p.click(`[aria-label="Abrir ${t}"]`), { page: p, settle: 3500 }); }

  // 4. constancias (account)
  await home(p);
  await shot('60-mis-constancias', async () => { await p.click('#d5SealTrigger'); await p.waitForSelector('.hst-mine li', { timeout: 30000 }); }, { page: p });
  await shot('61-mis-constancias-detalle', async () => { await p.evaluate(() => { const d = document.querySelector('#d5SealTool .hst-mine li:last-child details'); if (d) d.open = true; document.querySelector('#d5SealTool .hst-body')?.scrollTo(0, 400); }); }, { page: p });
  await shot('62-solicitar-constancia', async () => { await p.click('#d5SealTool button:has-text("Solicitar una constancia")'); await p.waitForSelector('#d5SealTool .hst-self'); }, { page: p });
  await home(p);
  await shot('63-proyecto-panel', async () => { await p.click('#d5SealTrigger'); await p.waitForSelector('.hst-mine li', { timeout: 30000 }); await p.click('.hst-mine button.hst-project-open'); await p.waitForSelector('.hst-project-head'); }, { page: p });
  await shot('64-proyecto-servidor', async () => { await p.evaluate(() => document.querySelector('.hst-server')?.scrollIntoView({ block: 'center' })); }, { page: p });
  await home(p);
  await shot('65-proyecto-nuevo', async () => { await p.click('#d5SealTrigger'); await p.waitForSelector('.hst-mine li', { timeout: 30000 }); await p.click('.hst-mine button:has-text("Publicar como proyecto")'); await p.waitForSelector('.hst-project-create'); }, { page: p });

  // 5. public pages
  const pub = await newPage();
  for (const [name, path, full] of [['70-constancias', '/constancias', true], ['71-verificar', `/verify/${web}`, true], ['72-verificar-lote', '/verificar-lote', false], ['73-verificar-manifiesto', '/verificar-manifiesto', false],
    ['74-transparencia', '/transparencia', false], ['75-integraciones', '/integraciones', false], ['76-denunciar', '/denunciar?p=estudio-ana', false], ['77-planes', '/pricing', false], ['78-estado', '/status', false]]) {
    await shot(name, () => pub.goto(base + path, { waitUntil: 'load' }), { page: pub, full });
  }
  const dark = await newPage(1440, 900, 'dark');
  await shot('79-verificar-oscuro', () => dark.goto(`${base}/verify/${web}`, { waitUntil: 'load' }), { page: dark });
  // the hosted project, on its own origin
  const proj = await newPage();
  await proj.route('https://estudio-ana.p.hashcodcodespace.dev/**', async r => { const res = await req('estudio-ana.p.hashcodcodespace.dev', 'GET', new URL(r.request().url()).pathname); await r.fulfill({ status: res.status, headers: res.headers, body: res.body }); });
  await shot('80-proyecto-publicado', () => proj.goto('https://estudio-ana.p.hashcodcodespace.dev/'), { page: proj });
  await shot('81-proyecto-404', () => proj.goto('https://estudio-ana.p.hashcodcodespace.dev/no-existe'), { page: proj });

  // 6. admin dashboard (built bundle, real admin API through the platform host)
  const ad = await newPage();
  await ad.route(url => url.href.startsWith(base), async r => {
    const url = new URL(r.request().url());
    if (url.pathname === '/admin-test') return r.fulfill({ contentType: 'text/html', body: '<!doctype html><html lang="es"><head><meta charset="utf-8"><title>Administración</title><link rel="stylesheet" href="/components/admin-dashboard.bundle.css"></head><body><div id="hashcodAdminRoot"></div><script src="/components/admin-dashboard.bundle.js"></script></body></html>' });
    if (url.pathname.startsWith('/api/admin/') || url.pathname.startsWith('/api/constancia/')) {
      const q = r.request(); const body = q.postData();
      const res = await req('hashcodcodespace.dev', q.method(), url.pathname + url.search, { body: body || undefined, headers: { 'X-L8-Render-CF-IP': e.ADMIN_IP, Cookie: e.gate, ...(body ? { Origin: 'https://hashcodcodespace.dev', 'Content-Type': q.headers()['content-type'] || 'application/json' } : { 'Sec-Fetch-Site': 'same-origin' }) } });
      return r.fulfill({ status: res.status, headers: { 'content-type': res.headers['content-type'] || 'application/json' }, body: res.body });
    }
    return r.continue();
  });
  for (const v of ['panel', 'cuentas', 'sesiones', 'suscripciones', 'solicitudes-ia', 'solicitudes-tokenizacion', 'servidores', 'denuncias', 'fabrica-hin']) {
    await shot(`9${['panel', 'cuentas', 'sesiones', 'suscripciones', 'solicitudes-ia', 'solicitudes-tokenizacion', 'servidores', 'denuncias', 'fabrica-hin'].indexOf(v)}-admin-${v}`, async () => { await ad.goto(`${base}/admin-test#${v}`); await wait(2500); }, { page: ad, settle: 2500 });
  }
  for (const tab of ['Emitir', 'Emitidas', 'Solicitudes', 'Integraciones', 'Resumen']) {
    await shot(`99-admin-constancias-${tab.toLowerCase()}`, async () => { await ad.goto(`${base}/admin-test#constancias`); await ad.waitForSelector('#d5SealTool', { timeout: 30000 }); await ad.click(`#d5SealTool [role=tab]:has-text("${tab}")`); }, { page: ad, settle: 2500 });
  }

  // 7. phone
  const ph = await newPage(390, 844);
  await shot('A0-movil-portada', () => home(ph), { page: ph });
  await shot('A1-movil-constancias', async () => { await ph.click('#d5SealTrigger'); await ph.waitForSelector('.hst-mine li', { timeout: 30000 }); }, { page: ph });

  await browser.close();
  try { e.php(`require 'hashcod-nodes-lib.php'; hnodesDel('node:' . $argv[1]); hnodesDel('seen:' . $argv[1]); if ($argv[2] !== '') hnodesDel('report:' . $argv[2]);`, [nodeId, reportId || '']); } catch {}
  e.close();
  fs.writeFileSync(OUT + '/_log.json', JSON.stringify(log, null, 1));
  console.log(log.map(l => l.join(' ')).join('\n'));
  process.exit(0);
})().catch(err => { console.error(err); process.exit(1); });
