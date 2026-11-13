'use strict';
// Container Network Studio in the Hashcod JupyterLab (/jupyter/): a REAL JupyterLite build served by the platform over HTTPS and
// driven in Chromium. Checks: the «Container Network Studio» Launcher section (eight cards with their icons), the top-bar button
// with the owner's icon (after Vim Motion Studio's) and its menu; every tool opens; Network Designer creates networks and
// containers, connects them by dragging, saves, reopens and exports a CNI list that the official libcni (WebAssembly) accepts;
// IP Address Manager (calculator, real host-local allocation, address table); CNI Configuration Editor (templates, field errors,
// libcni verdict, versions, compare, add to design); Firewall Rules Studio (rules, analysis, flow test, matrix); Network Simulator
// (leases, traces, report); Connectivity Inspector; Network Monitor (simulated source labelled, start/stop, events); Diagnostics
// Center (run, history, compare, Markdown export); the optional :CniDesigner Ex command of Vim Motion Studio; no regressions in
// Go Dev Studio / Vim Motion Studio cards; phone layout. Needs JUPYTER_BUILD_DIR (or `jupyter lite` on PATH) and the engine
// (CNS_DIST, default jupyter-lite/extensions/container-network-studio/go/dist; build it with scripts/build-engine.sh).
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), crypto = require('node:crypto');
const root = path.resolve(__dirname, '../..');
const { trustedTls, httpsPhp } = require('./lib/https-front');
const { chromium } = require('playwright');
const shots = process.env.CNS_SHOT_DIR || os.tmpdir();
const step = s => process.env.CNS_DEBUG && console.log('·', s);
const TOOLS = ['Network Designer', 'IP Address Manager', 'Firewall Rules Studio', 'Network Monitor', 'CNI Configuration Editor', 'Network Simulator', 'Container Connectivity Inspector', 'Network Diagnostics Center'];

(async () => {
  const tls = trustedTls();
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cns-ui-'));
  let build = process.env.JUPYTER_BUILD_DIR;
  if (!build) { build = path.join(tmp, 'lite'); execFileSync(process.env.JUPYTER_BIN || 'jupyter', ['lite', 'build', '--output-dir', build], { cwd: path.join(root, 'jupyter-lite'), stdio: 'ignore' }); }
  const dist = process.env.CNS_DIST || path.join(root, 'jupyter-lite/extensions/container-network-studio/go/dist');
  assert(fs.existsSync(path.join(dist, 'cns.wasm')), 'engine built (scripts/build-engine.sh)');
  if (!fs.existsSync(path.join(build, 'cns', 'cns.json'))) fs.cpSync(dist, path.join(build, 'cns'), { recursive: true });
  const servers = []; let browser;
  try {
    const env = { HASHCOD_SEAL_DB: path.join(tmp, 'db.sqlite'), HASHCOD_SEAL_DATA_DIR: path.join(tmp, 'data'), HASHCOD_SEAL_DOMAIN: 'hashcodcodespace.dev', RENDER: 'true', L8_AUTH_PEPPER: 'p'.repeat(40),
      APP_ENV: 'test', L8_DATA_ENCRYPTION_KEY: crypto.randomBytes(32).toString('hex'), HASHCOD_OTS_CALENDARS: 'off', HASHCOD_STATE_DATABASE_URL: '', HASHCOD_JUPYTER_DIR: build, HASHCOD_JUPYTER_OPEN: '1' };
    const app = await httpsPhp({ script: path.join(root, 'router.php'), cwd: root, env, tls });
    servers.push(app);
    const r = await fetch(app.url + '/jupyter/cns/cns.json', { headers: {} }).catch(() => null);
    assert(r && r.ok, 'the engine is served at /jupyter/cns/');
    browser = await chromium.launch({ args: ['--ignore-certificate-errors'] });
    const ctx = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 1440, height: 900 }, acceptDownloads: true });
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(String(e)));
    page.on('dialog', d => d.accept(d.defaultValue() || 'escenario-prueba'));
    const run = (id, args) => page.evaluate(([i, a]) => window.__cns.app.commands.execute(i, a).then(() => true, e => String(e)), [id, args ?? {}]);
    // polls an async check in the page (waitForFunction does not await promises)
    const until = async (fn, arg, ms = 20000) => { const end = Date.now() + ms; for (;;) { if (await page.evaluate(fn, arg)) return; if (Date.now() > end) throw new Error('timeout waiting for ' + fn.toString().slice(0, 120) + ' ' + JSON.stringify(arg)); await page.waitForTimeout(150); } };
    const t0 = Date.now();
    await page.goto(app.url + '/jupyter/lab/index.html', { waitUntil: 'domcontentloaded' });

    step('Launcher section, icons, top-bar button');
    const section = page.locator('.jp-Launcher-section:has(.jp-Launcher-sectionTitle:text-is("Container Network Studio"))');
    await section.waitFor({ timeout: 120000 });
    const startup = Date.now() - t0;
    assert.deepEqual(await section.locator('.jp-LauncherCard-label').allTextContents(), TOOLS, 'eight cards in order');
    assert.equal(await section.locator('.jp-LauncherCard svg').count(), 8, 'each card has its SVG icon');
    for (const s of ['Go Dev Studio']) assert.equal(await page.locator(`.jp-Launcher-section:has(.jp-Launcher-sectionTitle:text-is("${s}")) .jp-LauncherCard`).count(), 9, 'Go Dev Studio section intact (8 tools + Vim)');
    const topCns = await page.locator('#cns-topbar .cns-topbar__btn').boundingBox(), topVim = await page.locator('#vim-studio-topbar').boundingBox();
    assert(topCns && topVim && topCns.x >= topVim.x + topVim.width - 2 && Math.abs(topCns.y - topVim.y) < 20, 'top-bar button after Vim Motion Studio: ' + JSON.stringify([topVim, topCns]));
    assert.equal(await page.locator('#cns-topbar svg [id^="cns-container-network-studio-"]').count() > 0, true, "owner's icon in the button");
    await page.locator('#cns-topbar').screenshot({ path: path.join(shots, 'cns-topbar.png') });
    await section.screenshot({ path: path.join(shots, 'cns-launcher.png') });
    await page.locator('#cns-topbar .cns-topbar__btn').click();
    const pick = page.locator('.cns-pick');
    await pick.waitFor();
    assert.equal(await pick.locator('.cns-pick__tile').count(), 9, 'picker: eight tools + Go plugin');
    const big = await pick.locator('.cns-pick__icon svg').evaluateAll(es => es.map(e => e.getBoundingClientRect().width));
    assert.ok(big.every(w => w > 20 && w <= 36), 'icons at tile size, not 512px: ' + big);
    const box = await pick.boundingBox(); assert(box.width <= 560 && box.height < 600, 'compact panel: ' + JSON.stringify(box));
    await pick.screenshot({ path: path.join(shots, 'cns-picker.png') });
    await page.keyboard.press('ArrowRight');
    assert.equal(await page.evaluate(() => document.activeElement?.dataset.command), 'cns:ip', 'arrow keys move between tiles');
    await page.keyboard.press('Escape');
    await pick.waitFor({ state: 'detached' });
    await page.locator('#cns-topbar .cns-topbar__btn').click();
    await page.locator('.cns-pick__tile[data-command="cns:diagnostics"]').click();
    await page.locator('#cns-diagnostics-center').waitFor();
    assert.equal(await page.locator('.cns-pick').count(), 0, 'closes after choosing');
    await page.locator('.lm-TabBar-tab:has-text("Network Diagnostics Center") .lm-TabBar-tabCloseIcon').click();
    await page.locator('#cns-diagnostics-center').waitFor({ state: 'detached' });

    step('Network Designer: build a design by hand');
    await section.locator('.jp-LauncherCard:has-text("Network Designer")').click();
    const designer = page.locator('#cns-network-designer');
    await designer.locator('.react-flow').waitFor();
    await designer.locator('[aria-label="Tipo de red"]').selectOption('bridge');
    await designer.getByTestId('cns-add-network').click();
    await designer.getByTestId('cns-add-container').click();
    await designer.getByTestId('cns-add-container').click();
    await designer.getByTestId('cns-add-external').click();
    await page.waitForFunction(() => window.__cns.topology.nodes.length === 4);
    await designer.locator('.react-flow__controls-fitview').click();
    await page.waitForTimeout(300);
    // drag from each container's bottom handle to the network's top handle (React Flow connection)
    const netTop = designer.locator('[data-testid="cns-node-network"] .react-flow__handle-top');
    for (let i = 0; i < 2; i++) {
      const src = designer.locator('[data-testid="cns-node-container"]').nth(i).locator('.react-flow__handle-bottom');
      const a = await src.boundingBox(), b = await netTop.boundingBox();
      await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2); await page.mouse.down();
      await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 12 }); await page.mouse.up();
    }
    await page.waitForFunction(() => window.__cns.topology.links.filter(l => l.kind === 'attachment').length === 2, null, { timeout: 10000 }).catch(async e => { await designer.screenshot({ path: path.join(shots, 'cns-fail-connect.png') }); throw e; });
    // network → external host: a logical route
    { const a = await designer.locator('[data-testid="cns-node-network"] .react-flow__handle-bottom').boundingBox(), b = await designer.locator('[data-testid="cns-node-external"] .react-flow__handle-top').boundingBox();
      await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2); await page.mouse.down(); await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 12 }); await page.mouse.up(); }
    await page.waitForFunction(() => window.__cns.topology.links.some(l => l.kind === 'route'));
    assert.equal(await designer.locator('.react-flow__edge').count(), 3, 'three edges drawn');
    // inspector: rename the containers, declare ports
    for (const [i, name, ports] of [[0, 'web', '80'], [1, 'api', '8080']]) {
      await designer.locator('[data-testid="cns-node-container"]').nth(i).click();
      const insp = designer.locator('.cns-inspector');
      await insp.getByLabel('Nombre del contenedor').fill(name);
      await insp.getByLabel('Puertos en los que escucha (simulador)').fill(ports);
    }
    await designer.locator('[data-testid="cns-node-network"]').click();
    await designer.locator('.cns-inspector').getByLabel('Nombre de la red CNI').fill('frontend');
    await designer.locator('.cns-inspector').getByLabel('Publicar puertos (encadena portmap)').check();
    await designer.locator('.cns-inspector summary:has-text("CNI que se exportaría")').click();
    const cniText = await designer.getByTestId('cns-designer-cni').textContent();
    const cni = JSON.parse(cniText);
    assert.equal(cni.name, 'frontend'); assert.deepEqual(cni.plugins.map(p => p.type), ['bridge', 'portmap']); assert.equal(cni.plugins[0].ipam.type, 'host-local');
    assert.match(await designer.getByTestId('cns-designer-findings').textContent(), /Sin problemas/);
    // simulate, then the nodes show their simulated addresses
    await designer.getByRole('button', { name: 'Simular direcciones' }).click();
    await designer.locator('[data-testid="cns-node-container"] code:has-text("(sim.)")').first().waitFor({ timeout: 30000 });
    assert.match(await designer.locator('[data-testid="cns-node-container"]').first().textContent(), /eth0 → frontend · 10\.\d+\.0\.\d\/24 \(sim\.\)/);
    await designer.screenshot({ path: path.join(shots, 'cns-designer-1440.png') });
    // save, start a new one, reopen
    await designer.getByRole('button', { name: 'Guardar', exact: true }).click();
    await page.waitForFunction(() => window.__cns.path && !window.__cns.dirty);
    const saved = await page.evaluate(() => window.__cns.path);
    assert.match(saved, /^redes\/.+\.cnsnet\.json$/);
    await designer.getByRole('button', { name: 'Nueva' }).click();
    await page.waitForFunction(() => window.__cns.topology.nodes.length === 0);
    await designer.getByRole('button', { name: 'Abrir…' }).click();
    await designer.locator('.cns-popover button.cns-link', { hasText: saved }).click();
    await page.waitForFunction(() => window.__cns.topology.nodes.length === 4 && window.__cns.topology.links.length === 3);
    // export CNI → file, accepted by libcni
    await designer.getByRole('button', { name: 'Exportar CNI' }).click();
    await until(p => window.__cns.files.exists(p), 'redes/cni/frontend.conflist');
    await page.locator('.Toastify__toast:has-text("Exportado")').waitFor();
    const exported = await page.evaluate(() => window.__cns.files.read('redes/cni/frontend.conflist'));
    const lib = await page.evaluate(t => window.cnsEngine.validate(t), exported).then(JSON.parse);
    assert.equal(lib.valid, true, lib.errors.join()); assert.equal(lib.name, 'frontend');

    step('IP Address Manager');
    await run('cns:ip');
    const ip = page.locator('#cns-ip-manager');
    await ip.getByTestId('cns-ip-calc-input').fill('fd00:10::/64');
    assert.match(await ip.getByTestId('cns-ip-calc').textContent(), /IPv6.*fd00:10::\/64.*fd00:10::1.*fd00:10::ffff:ffff:ffff:ffff/s);
    await ip.getByTestId('cns-ip-calc-input').fill('10.0.0.300/24');
    await ip.locator('[role=alert]:has-text("CIDR")').waitFor();
    await ip.getByTestId('cns-ip-simulate').click();
    await ip.getByTestId('cns-ip-table').waitFor();
    const ipRows = await ip.locator('[data-testid="cns-ip-table"] tbody tr').allTextContents();
    assert.equal(ipRows.length, 2); assert.ok(ipRows.every(r => /simulada \(no reservada en el sistema\)/.test(r)), ipRows.join('|'));
    assert.match(await ip.getByTestId('cns-ip-suggest').textContent(), /Bloque libre: 10\.0\.0\.0\/24/);
    // overlapping subnet → reported
    await page.evaluate(() => { const s = window.__cns; s.update('test', t => { const n = JSON.parse(JSON.stringify(t.networks[0])); n.id = 'dup'; n.name = 'otra'; t.networks.push(n); }); });
    await ip.locator('[data-testid="cns-ip-findings"] li:has-text("CNS-IP-004")').waitFor();
    await page.evaluate(() => window.__cns.update('test', t => { t.networks = t.networks.filter(n => n.id !== 'dup'); }));
    await ip.screenshot({ path: path.join(shots, 'cns-ip-1440.png') });

    step('CNI Configuration Editor');
    await run('cns:cni');
    const ed = page.locator('#cns-cni-editor');
    await ed.locator('.cns-badge:has-text("libcni: acepta")').waitFor({ timeout: 30000 });
    await ed.getByTestId('cns-cni-template').selectOption('vlan');
    await ed.locator('.cns-badge:has-text("Configuración válida")').waitFor();
    await ed.getByTestId('cns-cni-text').fill(JSON.stringify({ cniVersion: '1.0.0', name: 'x', plugins: [{ type: 'macvlan', mode: 'bridgee', master: 'eth0', mtu: '1500', ipam: { type: 'dhcp' } }] }, null, 2));
    await ed.locator('.cns-badge:has-text("Configuración con errores")').waitFor();
    const report = await ed.getByTestId('cns-cni-report').textContent();
    assert.match(report, /\$\.plugins\[0\]\.mode/); assert.match(report, /\$\.plugins\[0\]\.mtu/);
    assert.match(report, /libcni: (acepta|rechaza)/, 'the official parser answers too');
    await ed.getByTestId('cns-cni-text').fill('{ "cniVersion": "1.0.0", ');
    await ed.locator('.cns-issues li:has-text("JSON no válido")').waitFor();
    await ed.getByTestId('cns-cni-template').selectOption('ptp');
    await ed.getByTestId('cns-cni-version').selectOption('0.4.0');
    assert.match(await ed.getByTestId('cns-cni-text').inputValue(), /"cniVersion": "0\.4\.0"/);
    await ed.locator('.cns-badge:has-text("libcni: acepta")').waitFor();
    await ed.locator('textarea[aria-label="Otra configuración"]').fill(JSON.stringify({ cniVersion: '1.0.0', name: 'ptp-net', plugins: [{ type: 'ptp', ipMasq: false }] }));
    await ed.getByTestId('cns-cni-compare').click();
    assert.match(await ed.getByTestId('cns-cni-diff').textContent(), /\$\.cniVersion.*\$\.plugins\[0\]\.ipMasq/s);
    await ed.getByTestId('cns-cni-export').click();
    await until(p => window.__cns.files.exists(p), 'redes/cni/ptp-net.conflist');
    await ed.screenshot({ path: path.join(shots, 'cns-cni-1440.png') });

    step('Firewall Rules Studio');
    await run('cns:firewall');
    const fw = page.locator('#cns-firewall-studio');
    await fw.getByTestId('cns-fw-add').click();
    await fw.getByTestId('cns-fw-add').click();
    const rows = fw.locator('[data-testid="cns-fw-rules"] tbody tr');
    await rows.nth(0).locator('select[aria-label^="Acción"]').selectOption('deny');
    await rows.nth(0).locator('input[aria-label^="destinationPort"]').fill('80');
    await rows.nth(1).locator('input[aria-label^="destinationPort"]').fill('80');
    await fw.locator('[data-testid="cns-fw-issues"] li:has-text("nunca se aplica")').waitFor();
    await rows.nth(1).locator('input[aria-label^="source de"]').fill('10.0.0.0/33');
    await rows.nth(1).locator('.cns-field__error').waitFor();
    await fw.getByTestId('cns-fw-test-port').fill('80');
    assert.match(await fw.getByTestId('cns-fw-test-result').textContent(), /BLOQUEADO.*regla/);
    await fw.getByTestId('cns-fw-test-port').fill('443');
    assert.match(await fw.getByTestId('cns-fw-test-result').textContent(), /PERMITIDO.*por defecto/);
    await fw.getByRole('button', { name: 'Fijar como base' }).click();
    await fw.getByTestId('cns-fw-default').selectOption('deny');
    assert.match(await fw.getByTestId('cns-fw-diff').textContent(), /Acción por defecto: allow → deny/);
    await fw.getByRole('button', { name: 'Simular direcciones' }).click().catch(() => {});
    await fw.getByTestId('cns-fw-matrix').waitFor({ timeout: 30000 });
    assert.match(await fw.getByTestId('cns-fw-matrix').textContent(), /bloqueado/);
    await fw.getByTestId('cns-fw-default').selectOption('allow');
    await rows.nth(0).locator('button[aria-label^="Borrar"]').click();
    await rows.nth(0).locator('button[aria-label^="Borrar"]').click();
    await fw.screenshot({ path: path.join(shots, 'cns-firewall-1440.png') });

    step('Network Simulator');
    await run('cns:simulator');
    const sim = page.locator('#cns-network-simulator');
    await sim.getByRole('button', { name: 'Añadir publicación' }).click();
    await sim.getByTestId('cns-sim-run').click();
    await sim.getByTestId('cns-sim-leases').waitFor({ timeout: 30000 });
    const results = await sim.getByTestId('cns-sim-result').allTextContents();
    assert.ok(results.length >= 2 && results.some(r => /web → api tcp\/8080/.test(r) && /alcanzable/.test(r)), results.join('|'));
    assert.ok(results.some(r => /exterior → host:8080\/tcp/.test(r)), 'port publication traced');
    assert.equal(await sim.locator('.cns-stage svg.cns-art--container').count(), 2, 'container drawings on the stage');
    await sim.getByTestId('cns-sim-report').click();
    await until(([d, x]) => window.__cns.files.list(d, x).then(l => l.length > 0), ['redes/informes', '.md']);
    await sim.getByRole('button', { name: 'Guardar escenario' }).click();
    await until(([d, x]) => window.__cns.files.list(d, x).then(l => l.length > 0), ['redes/escenarios', '.cnsscenario.json']);
    await sim.screenshot({ path: path.join(shots, 'cns-simulator-1440.png') });

    step('Connectivity Inspector');
    await run('cns:inspector');
    const insp = page.locator('#cns-connectivity-inspector');
    await insp.getByTestId('cns-insp-port').fill('8080');
    await insp.getByTestId('cns-insp-run').click();
    await insp.getByTestId('cns-insp-results').waitFor();
    const checks = await insp.locator('[data-testid="cns-insp-results"] tbody tr').allTextContents();
    assert.ok(checks.some(c => /subred común.*correcto.*frontend/.test(c)), checks.join('|'));
    assert.ok(checks.some(c => /puerto 8080\/tcp en api.*correcto/.test(c)));
    assert.ok(checks.some(c => /DNS/.test(c)));
    assert.equal(await insp.getByRole('button', { name: 'Diagnóstico real (runtime)' }).isDisabled(), true, 'no runtime in JupyterLite');
    await insp.getByTestId('cns-insp-port').fill('9999');
    await insp.getByTestId('cns-insp-run').click();
    await insp.locator('[data-testid="cns-insp-results"] tr:has-text("puerto 9999/tcp en api"):has-text("falla")').waitFor();
    await insp.screenshot({ path: path.join(shots, 'cns-inspector-1440.png') });

    step('Network Monitor');
    await run('cns:monitor');
    const mon = page.locator('#cns-network-monitor');
    assert.match(await mon.locator('.cns-notice').textContent(), /SIMULACIÓN.*No son tráfico real/);
    assert.match(await mon.getByTestId('cns-monitor-source').locator('option[value="runtime"]').textContent(), /no disponible/);
    await mon.getByTestId('cns-monitor-start').click();
    await mon.locator('[data-testid="cns-monitor-live"] tbody tr').first().waitFor({ timeout: 15000 });
    assert.ok((await mon.locator('[data-testid="cns-monitor-live"] tbody tr').allTextContents()).every(r => /simulada/.test(r)), 'every sample labelled simulated');
    await mon.getByTestId('cns-monitor-stop').click();
    assert.match(await mon.getByTestId('cns-monitor-events').textContent(), /Monitoreo detenido.*Monitoreo iniciado/s);
    assert.match(await mon.getByTestId('cns-monitor-endpoints').textContent(), /0\.0\.0\.0:8080\/tcp/);

    step('Diagnostics Center');
    await run('cns:diagnostics');
    const diag = page.locator('#cns-diagnostics-center');
    await diag.getByTestId('cns-diag-run').click();
    await diag.getByTestId('cns-diag-findings').waitFor({ timeout: 60000 });
    assert.match(await diag.getByTestId('cns-diag-findings').textContent(), /CNS-RT-001/);
    await page.evaluate(() => window.__cns.update('test', t => { t.nodes.find(n => n.kind === 'container').interfaces[0].requestedIP = '192.168.99.1'; }));
    await diag.getByTestId('cns-diag-run').click();
    await diag.locator('[data-testid="cns-diag-findings"] summary:has-text("CNS-IP-007")').waitFor({ timeout: 60000 });
    assert.equal(await diag.locator('[data-testid="cns-diag-history"] tbody tr').count() >= 2, true, 'history kept');
    await diag.getByTestId('cns-diag-compare').click();
    assert.match(await diag.getByTestId('cns-diag-diff').textContent(), /nuevas.*CNS-IP-007/s);
    await diag.getByTestId('cns-diag-md').click();
    await until(([d, x]) => window.__cns.files.list(d, x).then(l => l.length > 0), ['redes/diagnosticos', '.md']);
    const mdList = await page.evaluate(() => window.__cns.files.list('redes/diagnosticos', '.md'));
    assert.ok(mdList.length, 'markdown report written: ' + JSON.stringify(mdList));
    const md = await page.evaluate(p => window.__cns.files.read(p), mdList[0]);
    assert.match(md, /# Diagnóstico de red/); assert.match(md, /\| error \| CNS-IP-007 \|/); assert.match(md, /Fecha: 20\d\d-/);
    await page.evaluate(() => window.__cns.update('test', t => { delete t.nodes.find(n => n.kind === 'container').interfaces[0].requestedIP; }));
    await diag.screenshot({ path: path.join(shots, 'cns-diagnostics-1440.png') });

    step('Go plugin project and Vim Ex command');
    page.removeAllListeners('dialog'); page.on('dialog', d => d.accept('plugin-prueba'));
    await run('cns:go-plugin');
    await until(p => window.__cns.files.exists(p), 'redes/go/plugin-prueba/main.go');
    assert.match(await page.evaluate(() => window.__cns.files.read('redes/go/plugin-prueba/go.mod')), /require github.com\/containernetworking\/cni v1\.3\.1/);
    assert.equal(await page.evaluate(() => window.__cns.app.commands.hasCommand('vim-studio:define-ex')), true);
    await run('vim-studio:toggle');
    await run('docmanager:open', { path: 'redes/cni/ptp-net.conflist' });
    await page.locator('.jp-FileEditor:visible .cm-content').click();
    await page.keyboard.press('Escape');
    await run('application:close-all');
    await run('docmanager:open', { path: 'redes/cni/ptp-net.conflist' });
    await page.locator('.jp-FileEditor:visible .cm-content').click();
    await page.keyboard.press('Escape');
    await run('cns:simulator');   // make another tool current, then let Vim bring the Diagnostics Center back
    await page.locator('.jp-FileEditor:visible .cm-content').click();
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => window.__cns.app.shell.currentWidget?.id !== 'cns-diagnostics-center-area');
    await page.keyboard.type(':CniDiagnostics'); await page.keyboard.press('Enter');
    await page.waitForFunction(() => window.__cns.app.shell.currentWidget?.id === 'cns-diagnostics-center-area', null, { timeout: 10000 })
      .catch(async e => { await page.screenshot({ path: path.join(shots, 'cns-fail-vim.png') }); throw e; });
    await run('vim-studio:toggle');

    step('phone layout (fresh page, simple mode: one document at a time, as on a phone)');
    const phone = await ctx.newPage();
    await phone.setViewportSize({ width: 390, height: 844 });
    phone.on('pageerror', e => errors.push(String(e)));
    await phone.goto(app.url + '/jupyter/lab/index.html', { waitUntil: 'domcontentloaded' });
    await phone.waitForFunction(() => window.__cns, null, { timeout: 120000 });
    const prun = id => phone.evaluate(i => window.__cns.app.commands.execute(i).then(() => true, e => String(e)), id);
    await phone.evaluate(() => window.__cns.app.restored.then(() => true));
    await phone.evaluate(() => { const a = window.__cns.app; a.shell.collapseLeft?.(); a.shell.mode = 'single-document'; });
    await phone.waitForTimeout(500);
    for (const [id, sel] of [['cns:designer', '#cns-network-designer'], ['cns:diagnostics', '#cns-diagnostics-center'], ['cns:ip', '#cns-ip-manager']]) {
      const ran = await prun(id);
      assert.equal(ran, true, `${id} opened on the phone: ${ran}`);
      await phone.locator(sel).waitFor({ state: 'visible', timeout: 20000 }).catch(async e => { await phone.screenshot({ path: path.join(shots, 'cns-fail-phone.png') }); throw e; });
      await phone.waitForTimeout(400);
      const over = await phone.locator(sel).evaluate(b => b.scrollWidth - b.clientWidth);
      assert(over <= 2, `${sel} fits a phone (${over}px overflow)`);
      await phone.locator(sel).screenshot({ path: path.join(shots, `${sel.slice(5)}-390.png`) });
    }
    await phone.close();
    assert.deepEqual(errors.filter(e => !/ResizeObserver/.test(e)), [], 'no page errors');
    console.log(`OK Container Network Studio: 8 Launcher cards with icons and the owner's top-bar button (menu) — Launcher in ${startup} ms; Designer (React Flow: nodes, drag-to-connect, routes, inspector, save/reopen, CNI export accepted by libcni), IP Address Manager (IPv4/IPv6 calculator, real host-local allocation, overlaps), CNI Editor (field errors, libcni, versions, compare, export), Firewall (shadowed rules, field errors, flow test, baseline diff, matrix), Simulator (leases, traces, port publication, report, scenario), Inspector, Monitor (simulated source labelled, start/stop), Diagnostics (history, compare, Markdown), Go plugin project, :CniDiagnostics in Vim, phone layout`);
  } finally {
    if (browser) await browser.close();
    for (const s of servers) await s.close?.();
  }
})().catch(e => { console.error(e); process.exit(1); });
