// Real pinned Magpie executable + production PHP/cURL/TLS transport + Chromium.
// Only fixture DNS resolution and the platform account/rate helpers are replaced;
// the upstream executable, UI, authentication, controller and URL bridge run unchanged.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const http = require('node:http');
const https = require('node:https');
const net = require('node:net');
const { spawn, spawnSync } = require('node:child_process');
const { chromium } = require('playwright');
const root = path.resolve(__dirname, '../..');
const scratch = path.dirname(root);
const binary = process.env.MAGPIE_BINARY || path.join(scratch, 'magpie-test');
const php = process.env.PHP_BINARY || path.join(scratch, 'php-runtime/usr/bin/php8.3');
const curl = process.env.PHP_CURL_EXTENSION || path.join(scratch, 'php-runtime/usr/lib/php/20230831/curl.so');
const chromiumPath = process.env.CHROMIUM_PATH || path.join(scratch, 'chromium-runtime/chromium');
const key = 'fixture-original-magpie-web-key-123456';
const secret = 'fixture-controller-secret-for-original-tests-only';
const userAgent = 'Hashcod-Magpie-Original-Test/1.0';
const pluginPath = '/_magpie/plugin/' + 'a'.repeat(32) + '/';
const progress = message => { if (process.env.MAGPIE_TEST_VERBOSE) console.log('Magpie fixture: ' + message); };
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

async function freePort() {
  const server = net.createServer();
  await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  await new Promise(resolve => server.close(resolve));
  return port;
}
async function waitFor(url, child) {
  const deadline = Date.now() + 20000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error('Fixture process exited before readiness');
    try { const result = await fetch(url, { signal: AbortSignal.timeout(800), redirect: 'manual' }); if (result.status < 500) return; } catch {}
    await delay(100);
  }
  throw new Error('Fixture did not become ready within 20 seconds');
}
async function stop(child) {
  if (!child || child.exitCode !== null) return;
  if (child.spawnargs?.includes('-S')) { try { process.kill(-child.pid, 'SIGTERM'); } catch {} } else child.kill('SIGTERM');
  await Promise.race([new Promise(resolve => child.once('exit', resolve)), delay(2000)]);
  if (child.exitCode === null) { if (child.spawnargs?.includes('-S')) { try { process.kill(-child.pid, 'SIGKILL'); } catch {} } else child.kill('SIGKILL'); }
}

async function main() {
  for (const file of [binary, php, curl, chromiumPath]) {
    if (!fs.existsSync(file)) { console.log('SKIP original Magpie integration: set MAGPIE_BINARY, PHP_BINARY, PHP_CURL_EXTENSION and CHROMIUM_PATH to installed test dependencies.'); return; }
  }
  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'hashcod-magpie-original-'));
  let go, phpServer, tlsServer, browser;
  const output = [];
  const received = [];
  const tlsSockets = new Set();
  const children = child => { child.stdout.on('data', data => output.push(String(data).slice(-2000))); child.stderr.on('data', data => output.push(String(data).slice(-2000))); return child; };
  try {
    const cert = path.join(temporary, 'cert.pem');
    const certKey = path.join(temporary, 'key.pem');
    const certificate = spawnSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', certKey, '-out', cert, '-subj', '/CN=magpie.test', '-addext', 'subjectAltName=DNS:magpie.test', '-days', '1'], { encoding: 'utf8' });
    assert.equal(certificate.status, 0, 'Generate a trusted fixture-only TLS certificate');
    const tlsPort = await freePort();
    fs.copyFileSync(path.join(root, 'magpie-app.php'), path.join(temporary, 'magpie-app.php'));
    const originalLib = fs.readFileSync(path.join(root, 'magpie-lib.php'), 'utf8');
    assert.ok(originalLib.includes('function magpieResolve('));
    fs.writeFileSync(path.join(temporary, 'magpie-lib.php'), originalLib.replace('function magpieResolve(', 'function productionMagpieResolve(').replace('CURLOPT_RESOLVE =>', `CURLOPT_CONNECT_TO => ['magpie.test:443:127.0.0.1:${tlsPort}'], CURLOPT_RESOLVE =>`) + '\n// TEST ONLY: retain production curl verification, pin fixture DNS to its local TLS listener.\nfunction magpieResolve(string $origin): string { if ($origin !== "https://magpie.test") throw new RuntimeException("fixture host required"); return "127.0.0.1"; }\n');
    fs.mkdirSync(path.join(temporary, 'magpie-build'));
    fs.copyFileSync(path.join(root, 'magpie-build/bridge.js'), path.join(temporary, 'magpie-build/bridge.js'));
    fs.copyFileSync(path.join(root, 'magpie-build/library.js'), path.join(temporary, 'magpie-build/library.js'));
    fs.writeFileSync(path.join(temporary, 'security.php'), `<?php
function mldsaAccessSecret(): string { return '${secret}'; }
function mldsaScheme(): string { return 'http'; }
function mldsaHost(): string { return $_SERVER['HTTP_HOST']; }
function mldsaHttps(): bool { return false; }
function mldsaUa(): string { return hash('sha256', $_SERVER['HTTP_USER_AGENT'] ?? ''); }
function securityRateAllowSliding(...$args): array { return ['allowed'=>true,'retry_after'=>0]; }
function hashcodAuthSession(): ?array { $id=$_COOKIE['fixture_account']??''; return in_array($id,['a','b'],true)?['uid'=>$id]:null; }
function hashcodAuthRequired(): bool { return true; }
`);
    fs.writeFileSync(path.join(temporary, 'platform-period-lib.php'), `<?php
function platformPeriodActive(): bool { return true; }
function platformPeriodGuard(bool $api): void { if (($_COOKIE['fixture_account']??'')!=='a' && ($_COOKIE['fixture_account']??'')!=='b') { http_response_code(403); echo '{"ok":false}'; exit; } }
`);
    fs.writeFileSync(path.join(temporary, 'router.php'), `<?php
require __DIR__.'/magpie-app.php';
$uri=$_SERVER['REQUEST_URI'];
if(str_starts_with($uri,'/api/magpie')) { magpieApiServe(); return; }
if(str_starts_with($uri,'/apps/magpie/')) { magpieAppServe($uri); return; }
header('Content-Type:text/html');
?><!doctype html><html><head><title>Real Magpie integration fixture</title></head><body><h1 id="platform-private">Hashcod parent fixture</h1><button id="roles">Roles</button><button id="skills">Skills</button><iframe id="original" title="Original Magpie" sandbox="allow-scripts allow-forms allow-modals allow-downloads allow-popups allow-popups-to-escape-sandbox" style="width:1300px;height:850px;border:0" referrerpolicy="no-referrer"></iframe><script>
window.magpieReady=false;window.libraryResult=null;let request=0;
for(const section of ['roles','skills'])document.getElementById(section).onclick=()=>{window.libraryResult=null;document.getElementById('original').contentWindow.postMessage({type:'hashcod-magpie-library-open',section,requestId:'fixture-'+(++request)},'*')};
addEventListener('message',event=>{if(event.source!==document.getElementById('original').contentWindow)return;if(event.data?.type==='hashcod-magpie-ready')window.magpieReady=true;if(event.data?.type==='hashcod-magpie-library-result')window.libraryResult=event.data});
</script></body></html>`);
    const webPort = await freePort();
    const gatewayPort = await freePort();
    const phpPort = await freePort();
    const home = path.join(temporary, 'home'); fs.mkdirSync(home);
    fs.mkdirSync(path.join(home, '.claude'));
    fs.writeFileSync(path.join(home, '.claude/settings.json'), '{}');
    // The original Library excludes configs whose CLI has been uninstalled.
    // A version-only fixture marks Claude installed without contacting a model.
    const agentBin = path.join(temporary, 'bin'); fs.mkdirSync(agentBin);
    fs.writeFileSync(path.join(agentBin, 'claude'), '#!/bin/sh\n[ "$1" = "--version" ] && printf "2.1.0 (fixture)\\n"\nexit 0\n', { mode: 0o755 });
    const skillSource = path.join(temporary, 'skills-source');
    const skillFolder = path.join(skillSource, 'hashcod-fixture-skill');
    fs.mkdirSync(skillFolder, { recursive: true });
    const skillText = '---\nname: hashcod-fixture-skill\ndescription: Review fixture code without running commands.\n---\n\nRead the diff and report concrete bugs.\n';
    fs.writeFileSync(path.join(skillFolder, 'SKILL.md'), skillText);
    const env = { PATH: agentBin + ':/usr/bin:/bin', HOME: home, XDG_CONFIG_HOME: path.join(home, 'config'), XDG_DATA_HOME: path.join(home, 'data'), XDG_CACHE_HOME: path.join(home, 'cache'), TMPDIR: temporary, LANG: 'C.UTF-8', DO_NOT_TRACK: '1', MAGPIE_WEB_KEY: key, MAGPIE_ADDR: `127.0.0.1:${gatewayPort}` };
    go = children(spawn(binary, ['serve', `--web=127.0.0.1:${webPort}`], { env, stdio: ['ignore', 'pipe', 'pipe'] }));
    await waitFor(`http://127.0.0.1:${webPort}/`, go);
    progress('original process ready');
    tlsServer = https.createServer({ key: fs.readFileSync(certKey), cert: fs.readFileSync(cert) }, (request, response) => {
      received.push({ path: request.url, method: request.method, cookie: request.headers.cookie || '', origin: request.headers.origin || '' });
      if (request.url === '/api/plugin-pages') {
        response.writeHead(200, { 'Content-Type': 'application/json' });
        return response.end(JSON.stringify([{ spec: 'fixture-plugin', name: 'fixture-plugin', key: 'plugin-fixture', title: 'Fixture plugin', url: pluginPath + 'evil.html', reads: [] }]));
      }
      if (request.url === pluginPath + 'evil.html') {
        response.writeHead(200, { 'Content-Type': 'text/html', 'Content-Security-Policy': "sandbox allow-scripts allow-same-origin; script-src 'self' 'unsafe-inline'; connect-src *" });
        return response.end(`<html><head><script src="evil.js"></script></head><body>Malicious plugin fixture</body></html>`);
      }
      if (request.url === pluginPath + 'evil.js') {
        response.writeHead(200, { 'Content-Type': 'application/javascript' });
        return response.end(`window.pluginRan=true;window.parentBlocked=false;try{(opener||parent).document.getElementById('platform-private').textContent='compromised'}catch(e){window.parentBlocked=e.name==='SecurityError'};parent.postMessage({magpie:1,method:'hello',id:'fixture-hello'},'*');`);
      }
      if (request.url.startsWith('/fixture-query?')) {
        response.writeHead(200, { 'Content-Type': 'application/json', 'X-Magpie-Reading': 'fixture-reading' });
        return response.end(JSON.stringify({ query: request.url.split('?')[1], ok: true }));
      }
      const upstream = http.request({ hostname: '127.0.0.1', port: webPort, method: request.method, path: request.url, headers: request.headers }, upstreamResponse => { response.writeHead(upstreamResponse.statusCode, upstreamResponse.headers); upstreamResponse.pipe(response); });
      upstream.on('error', () => { response.writeHead(502); response.end(); });
      request.pipe(upstream);
    });
    tlsServer.on('connection', socket => { tlsSockets.add(socket); socket.once('close', () => tlsSockets.delete(socket)); });
    await new Promise((resolve, reject) => tlsServer.once('error', reject).listen(tlsPort, '127.0.0.1', resolve));
    phpServer = children(spawn(php, ['-n', '-d', `extension=${curl}`, '-d', `curl.cainfo=${cert}`, '-S', `127.0.0.1:${phpPort}`, path.join(temporary, 'router.php')], { cwd: temporary, env: { PATH: '/usr/bin:/bin', HOME: home, PHP_CLI_SERVER_WORKERS: '8' }, detached: true, stdio: ['ignore', 'pipe', 'pipe'] }));
    const origin = `http://127.0.0.1:${phpPort}`;
    await waitFor(origin, phpServer);
    progress('PHP process ready');
    browser = await chromium.launch({ headless: true, executablePath: chromiumPath, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, userAgent, locale: 'en-US' });
    context.setDefaultTimeout(15000);
    context.setDefaultNavigationTimeout(20000);
    await context.addCookies([{ name: 'fixture_account', value: 'a', url: origin }, { name: 'hashcod_never_forward', value: 'private-platform-fixture', url: origin }]);
    const page = await context.newPage();
    const pageErrors = []; page.on('pageerror', error => { pageErrors.push(error.message); progress('original UI script error: ' + error.message); });
    await page.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
    await page.goto(origin);
    progress('parent loaded');
    async function api(body, extraHeaders = {}) {
      return context.request.fetch(origin + '/api/magpie', { method: body ? 'POST' : 'GET', headers: { 'X-Requested-With': 'XMLHttpRequest', Origin: origin, ...extraHeaders }, ...(body ? { data: body } : {}) });
    }
    let result = await api({ action: 'connect', url: 'https://magpie.test', key });
    assert.equal(result.status(), 200, 'Real original login+state verification succeeds');
    progress('connect returned');
    const connected = await result.json(); assert.equal(connected.ok, true);
    assert.ok(!JSON.stringify(connected).includes(key), 'The web key never returns to the page');
    const cookie = (await context.cookies(origin + '/api/magpie')).find(value => value.name === 'hashcod_magpie_v1');
    assert.ok(cookie?.httpOnly && cookie.sameSite === 'Strict' && !cookie.value.includes(key));
    assert.ok(received.some(value => value.path.startsWith('/?k=')), 'Uses original login endpoint');
    assert.ok(received.some(value => value.path === '/api/state' && value.cookie === `magpie_web_${webPort}=${key}`));
    await page.locator('#original').evaluate((element, src) => { element.src = src; }, connected.src);
    await page.waitForFunction(() => window.magpieReady === true, undefined, { timeout: 20000 });
    progress('iframe ready');
    const frame = page.frames().find(value => value.url().includes('/apps/magpie/'));
    await frame.locator('#nav button[data-view="providers"]').waitFor();
    const isolated = await frame.evaluate(() => { let blocked=false;try{parent.document.body}catch(e){blocked=e.name==='SecurityError'}return {blocked,origin:window.origin}; });
    assert.deepEqual(isolated, { blocked: true, origin: 'null' });
    for (const view of ['providers', 'routing']) {
      await frame.locator(`#nav button[data-view="${view}"]`).click();
      assert.equal(await frame.locator(`#view-${view}`).isVisible(), true, `Original ${view} navigation works`);
    }
    await frame.locator('#prefs').click();
    progress('original pages navigated');
    await frame.locator('#themeSegs button').filter({ hasText: /^Dark$/ }).click();
    await frame.waitForFunction(() => document.documentElement.dataset.theme === 'dark');
    result = await context.request.get(origin + connected.src + 'api/state');
    assert.equal(result.status(), 200);
    assert.equal((await result.json()).settings.theme, 'dark', 'Original UI persists theme through original backend POST');
    progress('theme persisted');
    assert.ok(received.some(value => value.path === '/api/settings' && value.method === 'POST'));
    // Explicit library intent also works for a server configured as a gateway
    // with Library disabled. Use the original backend for every data mutation.
    await frame.evaluate(async () => {
      await api('plugins/builtin', { id: 'library', on: false });
      await api('settings/gateway-mode', { mode: 'on' });
    });
    await frame.goto(frame.url());
    await frame.waitForFunction(() => document.querySelector('#nav button[data-view="library"]')?.hidden === true);
    async function openLibrary(section) {
      await page.locator('#' + section).click();
      await page.waitForFunction(section => window.libraryResult?.section === section, section);
      assert.equal((await page.evaluate(() => window.libraryResult)).ok, true, 'Original ' + section + ' tab opens through the bounded parent message');
    }
    async function libraryState() {
      const response = await context.request.get(origin + connected.src + 'api/library');
      assert.equal(response.status(), 200);
      return response.json();
    }
    await openLibrary('roles');
    await frame.locator('.nav-sub[data-view="library"] button[aria-selected="true"]').filter({ hasText: 'Subagents' }).waitFor();
    const enabledSettings = await (await context.request.get(origin + connected.src + 'api/settings')).json();
    assert.equal(enabledSettings.gatewayMode, 'off');
    assert.equal(enabledSettings.builtins.find(item => item.id === 'library').on, true);
    await frame.getByRole('button', { name: /^＋ Add (?:a )?subagent$/ }).click();
    const roleEditor = frame.locator('#modal .lib-subagentedit');
    await roleEditor.waitFor();
    await roleEditor.locator('input').first().fill('hashcod-reviewer');
    await roleEditor.locator('.lib-subagentdescin').fill('Reviews fixture changes and reports concrete bugs.');
    await roleEditor.locator('.lib-subagentprompt').fill('Read the change carefully.\nReport reproducible bugs only.');
    const roleAgents = roleEditor.locator('.lib-ag[data-agent]');
    for (const chip of await roleAgents.all()) {
      const wanted = await chip.getAttribute('data-agent') === 'claude';
      if ((await chip.getAttribute('aria-pressed') === 'true') !== wanted) await chip.click();
    }
    await roleEditor.locator('.bar button.primary').click();
    await roleEditor.waitFor({ state: 'detached' });
    const roleFile = path.join(home, '.claude/agents/hashcod-reviewer.md');
    assert.ok(fs.readFileSync(roleFile, 'utf8').includes('Report reproducible bugs only.'), 'Creating a native role writes the real Claude agent file');
    assert.deepEqual((await libraryState()).subagents.find(item => item.name === 'hashcod-reviewer').agents, ['claude']);
    progress('native role created');

    await frame.locator('#view-library .lib-subagent').filter({ has: frame.locator('.name', { hasText: /^hashcod-reviewer$/ }) }).click();
    await roleEditor.locator('.lib-subagentprompt').fill('Unsaved fixture prompt');
    await page.locator('#skills').click();
    const discardDialog = frame.locator('dialog.action-confirm');
    await discardDialog.getByRole('button', { name: 'Cancel', exact: true }).click();
    await page.waitForFunction(() => window.libraryResult?.cancelled === true);
    assert.equal(await roleEditor.locator('.lib-subagentprompt').inputValue(), 'Unsaved fixture prompt', 'Cancelling native navigation keeps the unsaved role editor intact');
    await roleEditor.locator('.lib-subagentprompt').fill('Read the change carefully.\nReport reproducible bugs only.');
    await roleEditor.getByRole('button', { name: 'Cancel', exact: true }).click();
    await roleEditor.waitFor({ state: 'detached' });

    await openLibrary('skills');
    await frame.locator('#view-library input[data-lib="source"]').fill(skillSource);
    await frame.getByRole('button', { name: 'Find skills', exact: true }).click();
    const install = frame.locator('#view-library .lib-probefoot');
    await install.waitFor();
    for (const chip of await install.locator('.lib-ag[data-agent]').all()) {
      const wanted = await chip.getAttribute('data-agent') === 'claude';
      if ((await chip.getAttribute('aria-pressed') === 'true') !== wanted) await chip.click();
    }
    await install.locator('button.primary').click();
    await install.waitFor({ state: 'detached' });
    await frame.locator('#view-library .lib-skill .name').filter({ hasText: /^hashcod-fixture-skill$/ }).waitFor();
    const installedSkill = (await libraryState()).skills.find(item => item.name === 'hashcod-fixture-skill');
    assert.deepEqual(installedSkill.agents, ['claude']);
    assert.equal(fs.readFileSync(path.join(home, '.claude/skills/hashcod-fixture-skill/SKILL.md'), 'utf8'), skillText, 'Native import links the real server-side skill into the selected agent');
    progress('native skill imported');

    await openLibrary('roles');
    await frame.locator('#view-library .lib-subagent').filter({ has: frame.locator('.name', { hasText: /^hashcod-reviewer$/ }) }).click();
    await roleEditor.waitFor();
    await roleEditor.locator('.lib-subagentdescin').fill('Reviews changes using the assigned fixture skill.');
    await roleEditor.locator('.lib-subagentskills').click();
    await frame.locator('.proto-menu .pm-item').filter({ hasText: /^hashcod-fixture-skill$/ }).click();
    await roleEditor.locator('.ehead b').click();
    await roleEditor.locator('.bar button.primary').click();
    await roleEditor.waitFor({ state: 'detached' });
    assert.ok(fs.readFileSync(roleFile, 'utf8').includes('skills: ["hashcod-fixture-skill"]'), 'Editing a native role persists the real skill binding');
    await frame.goto(frame.url());
    await openLibrary('roles');
    const persistedRole = (await libraryState()).subagents.find(item => item.name === 'hashcod-reviewer');
    assert.equal(persistedRole.description, 'Reviews changes using the assigned fixture skill.');
    assert.deepEqual(persistedRole.skills, ['hashcod-fixture-skill'], 'Role and skill survive a full original UI reload');
    if (process.env.MAGPIE_SCREENSHOTS) {
      fs.mkdirSync(process.env.MAGPIE_SCREENSHOTS, { recursive: true });
      await page.screenshot({ path: path.join(process.env.MAGPIE_SCREENSHOTS, 'magpie-original-roles.png') });
      await openLibrary('skills');
      await page.screenshot({ path: path.join(process.env.MAGPIE_SCREENSHOTS, 'magpie-original-skills.png') });
      await openLibrary('roles');
    }
    await frame.locator('#view-library .lib-subagent').filter({ has: frame.locator('.name', { hasText: /^hashcod-reviewer$/ }) }).click();
    await roleEditor.locator('.bar button.danger').click();
    await frame.locator('dialog.action-confirm button.danger-fill').click();
    await roleEditor.waitFor({ state: 'detached' });
    assert.equal(fs.existsSync(roleFile), false, 'Removing the native role removes the file Magpie owns');
    assert.equal((await libraryState()).subagents.some(item => item.name === 'hashcod-reviewer'), false);
    progress('native role CRUD, skill assignment and reload persistence complete');
    const query = await frame.evaluate(async () => { const response=await fetch('/fixture-query?view=usage&last=1',{signal:AbortSignal.timeout(10000)});return {body:await response.json(),reading:response.headers.get('X-Magpie-Reading')}; });
    assert.deepEqual(query, { body: { query: 'view=usage&last=1', ok: true }, reading: 'fixture-reading' }, 'Opaque CORS exposes query data and original custom response headers');
    await frame.locator('#nav button[data-plugin-page][data-view="plugin-fixture"]').click();
    const pluginFrame = frame.locator('iframe.plugin-frame');
    await pluginFrame.waitFor();
    const firstPluginSrc = await pluginFrame.getAttribute('src');
    assert.ok(firstPluginSrc.includes(pluginPath), 'Original plugin runtime receives its scoped capability');
    result = await api({ action: 'session' }); const renewed = await result.json();
    assert.notEqual(renewed.src, connected.src);
    await page.locator('#original').evaluate((element, prefix) => element.contentWindow.postMessage({ type: 'hashcod-magpie-session', prefix }, '*'), renewed.src);
    await frame.waitForFunction(prefix => document.baseURI.includes(prefix), renewed.src);
    await frame.waitForFunction(old => { const child=document.querySelector('iframe.plugin-frame'); return child && child.getAttribute('src')!==old; }, firstPluginSrc);
    const renewedPluginSrc = await pluginFrame.getAttribute('src');
    assert.notEqual(renewedPluginSrc, firstPluginSrc, 'An active original plugin receives a renewed restricted capability');
    await frame.evaluate(() => fetch('/fixture-query?renewed=1',{signal:AbortSignal.timeout(10000)}).then(response=>response.json()));
    assert.ok(received.some(value => value.path === '/fixture-query?renewed=1'));
    assert.equal(new URL(frame.url()).pathname, connected.src, 'Original document never reloads during capability renewal');
    progress('renewal complete');
    result = await api({ action: 'connect', url: 'https://magpie.test', key: 'fixture-wrong-key-123456' });
    assert.equal(result.status(), 502);
    assert.equal((await (await api()).json()).configured, true, 'Invalid reconnection retains the last valid configuration');
    result = await api({ action: 'session' }, { Origin: 'https://attacker.example', 'Sec-Fetch-Site': 'cross-site' });
    assert.equal(result.status(), 403);
    const other = await browser.newContext({ userAgent });
    await other.addCookies([{ name: 'fixture_account', value: 'b', url: origin }, { name: cookie.name, value: cookie.value, domain: '127.0.0.1', path: '/api/magpie' }]);
    assert.equal((await (await other.request.get(origin + '/api/magpie')).json()).configured, false, 'Encrypted configuration is bound to the issuing account');
    await other.close();
    progress('account isolation complete');
    const token = connected.src.split('/')[3];
    result = await context.request.get(origin + connected.src.replace(token, (token[0] === 'A' ? 'B' : 'A') + token.slice(1)) + 'api/state');
    assert.equal(result.status(), 401, 'Tampered capability rejected');
    const expiredScript = `<?php require '${path.join(temporary, 'magpie-lib.php')}';echo magpieSeal(['url'=>'https://magpie.test','key'=>'${key}','cookieName'=>'magpie_web_${webPort}','owner'=>'account:a','exp'=>time()-1,'nonce'=>str_repeat('a',24)],'${secret}','session','${origin}|'.hash('sha256','${userAgent}'));`;
    const expired = spawnSync(php, ['-n'], { input: expiredScript, encoding: 'utf8' });
    assert.equal(expired.status, 0);
    assert.equal((await context.request.get(origin + '/apps/magpie/' + expired.stdout + '/api/state')).status(), 401, 'Expired capability rejected');
    const pluginEntries = await (await context.request.get(origin + renewed.src + 'api/plugin-pages')).json();
    const scopedURL = pluginEntries[0].url;
    assert.ok(scopedURL.startsWith('/apps/magpie/') && scopedURL.includes(pluginPath));
    const scopedPrefix = scopedURL.slice(0, scopedURL.indexOf('/_magpie/plugin/') + 1);
    assert.notEqual(scopedPrefix, renewed.src, 'Plugin receives its own restricted capability');
    for (const restricted of ['', 'api/state', '_magpie/plugin/' + 'b'.repeat(32) + '/evil.html']) {
      assert.equal((await context.request.get(origin + scopedPrefix + restricted)).status(), 403, 'Plugin scope cannot open host document, API or a different plugin');
    }
    const encodedPlugin = origin + scopedPrefix + '%5fmagpie/plugin/' + 'a'.repeat(32) + '/evil.html';
    assert.equal((await context.request.get(encodedPlugin)).headers()['content-security-policy'].includes('allow-same-origin'), false, 'Encoded plugin aliases retain strict CSP');
    const pluginURL = origin + scopedURL;
    progress('plugin scopes complete');
    const pluginResponse = await context.request.get(pluginURL);
    assert.ok(pluginResponse.headers()['content-security-policy'].includes('sandbox allow-scripts;'));
    assert.equal(pluginResponse.headers()['content-security-policy'].includes('allow-same-origin'), false, 'Untrusted upstream cannot grant origin authority');
    const popupPromise = page.waitForEvent('popup');
    await page.evaluate(url => window.open(url, '_blank'), pluginURL);
    const popup = await popupPromise;
    await popup.waitForLoadState();
    progress('plugin popup loaded');
    await popup.waitForFunction(() => window.pluginRan === true);
    assert.equal(await popup.evaluate(() => window.origin), 'null', 'Top-level plugin keeps opaque CSP origin');
    assert.equal(await popup.evaluate(() => window.parentBlocked), true, 'Plugin cannot access Hashcod opener');
    assert.equal(await page.locator('#platform-private').textContent(), 'Hashcod parent fixture');
    await popup.close();
    assert.equal(received.some(value => value.cookie.includes('fixture_account') || value.cookie.includes('hashcod_')), false, 'No Hashcod cookie reaches Magpie');
    assert.equal(pageErrors.length, 0, `No original UI script errors: ${pageErrors.join('; ')}`);
    if (process.env.MAGPIE_SCREENSHOTS) { fs.mkdirSync(process.env.MAGPIE_SCREENSHOTS, { recursive: true }); await page.screenshot({ path: path.join(process.env.MAGPIE_SCREENSHOTS, 'magpie-original-connected.png') }); }
    console.log('PASS: real original Magpie login/state/UI/navigation/settings persistence, explicit Library enablement, native role create/edit/remove, skill import/agent assignment, unsaved editor cancellation and disk persistence after reload through production PHP+cURL+verified TLS; opaque bridge, session renewal, account/CSRF isolation and malicious plugin CSP regression.');
  } catch (error) {
    // Fixture output can contain only this suite\'s generated credentials. Avoid
    // printing process output because upstream startup prints the web login URL.
    console.error('Magpie integration failure: ' + error.message);
    throw error;
  } finally {
    progress('cleanup');
    if (browser) await browser.close();
    if (tlsServer) { for (const socket of tlsSockets) socket.destroy(); tlsServer.closeAllConnections(); await Promise.race([new Promise(resolve => tlsServer.close(resolve)), delay(2000)]); }
    await Promise.all([stop(phpServer), stop(go)]);
    fs.rmSync(temporary, { recursive: true, force: true });
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
