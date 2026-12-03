'use strict';

const assert=require('node:assert/strict');
const {chromium}=require('playwright');
const { openToolbookTools } = require('./lib/toolbook');   // la Toolbook es una tooldock: las herramientas, en su botón
const {execFileSync}=require('node:child_process');
const path=require('node:path');

const target=process.env.HASHCOD_FIRST_SCREEN_URL||'http://127.0.0.1:8097/';

// Poll through the isolated automation world without unsafe-eval under CSP.
async function waitFor(page,predicate,arg,options){
  if(arg&&typeof arg==='object'&&'timeout' in arg){options=arg;arg=undefined;}
  const deadline=Date.now()+(options?.timeout||15000);
  while(Date.now()<deadline){if(await page.evaluate(predicate,arg))return;await page.waitForTimeout(50);}
  throw new Error('Timed out waiting for browser state: '+predicate.toString());
}


(async()=>{
  const browser=await chromium.launch({headless:true});
  const page=await browser.newPage({viewport:{width:1440,height:900}});
  // Ordinary UI checks run after a legitimate local server-issued period.
  // Dedicated period/security suites test selection, renewal and forged cookies.
  const localUrl=new URL(target);
  if(['127.0.0.1','localhost'].includes(localUrl.hostname)){
    const expiry=Math.floor(Date.now()/1000)+86400;
    const payload={kind:'platform-period-v1',host:localUrl.host,state:'active',subscription:{tier:'pro',expiresAt:Math.floor(Date.now()/1000)+864000},days:10,expiresAt:expiry,proExpiresAt:expiry,token:'first-screen-test-period'};
    const cookie=execFileSync(process.env.PHP_BIN||'php',['-r',"require 'mldsa-access.php'; echo mldsaSeal(json_decode($argv[1],true));",JSON.stringify(payload)],{cwd:path.resolve(__dirname,'../..'),encoding:'utf8'}).trim();
    await page.context().addCookies([{name:'hashcod_platform_period_v1',value:cookie,url:localUrl.origin,httpOnly:true,sameSite:'Strict'}]);
    const consentPayload={kind:'policy-consent-v1',host:localUrl.host,version:'2026.12.03-1',receipt:'0b9c1f3e-1a2b-4c3d-8e4f-5a6b7c8d9e0f',acceptedAt:Math.floor(Date.now()/1000)};
    const consentCookie=execFileSync(process.env.PHP_BIN||'php',['-r',"require 'mldsa-access.php'; echo mldsaSeal(json_decode($argv[1],true));",JSON.stringify(consentPayload)],{cwd:path.resolve(__dirname,'../..'),encoding:'utf8'}).trim();
    await page.context().addCookies([{name:'hashcod_policy_consent_v1',value:consentCookie,url:localUrl.origin,httpOnly:true,sameSite:'Strict'}]);
    await page.route('**/api/platform-period',route=>route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({ok:true,state:'active',subscription:{tier:'pro',expiresAt:Math.floor(Date.now()/1000)+864000},days:10,expiresAt:expiry,serverNow:Math.floor(Date.now()/1000)})}));
    await page.route('**/api/hashcod-shared-*',route=>route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({ok:true,files:[],state:{},text:'',updatedAt:0})}));
  }
  try {
  const stored = [];
  await page.route(/hashcod-(shared-files|file-vault)[^/]*\?action=list/, route => route.fulfill({ contentType: 'application/json', body: JSON.stringify({ ok: true, files: [
    { id: 'f1', name: 'notas.txt', type: 'text/plain', size: 60, cloud: true }, { id: 'f2', name: 'foto.png', type: 'image/png', size: 900, cloud: true },
    { id: 'f3', name: 'src/app.js', type: 'text/javascript', size: 200, cloud: true }, { id: 'f4', name: 'config.env', type: 'text/plain', size: 80, cloud: true }] }) }));
  await page.goto(target, { waitUntil: 'domcontentloaded' });
  await openToolbookTools(page);
  await page.waitForSelector('.htb-slot--tool[data-slot="2-1"]', { timeout: 20000 });
  assert.equal(await page.getAttribute('.htb-slot--tool[data-slot="2-1"]', 'aria-label'), 'Abrir Empaquetador', 'Toolbook circle 5 (row 2, column 1) is the packer');
  const contents = { 'notas.txt': 'Reunión del lunes.\n\n\nAcordamos publicar la versión 2.', 'src/app.js': '// helper\nimport x from "x";\nexport function sum(a, b) {\n  const total = a + b;\n  return total;\n}\n', 'config.env': 'API_KEY=' + 'abcd1234'.repeat(4) + '\nMODE=prod' };
  const asked = [];
  await page.exposeFunction('recordAsk', name => { asked.push(name); });
  await page.evaluate(contents => { window.HashcodFileVaultTotp = { ...window.HashcodFileVaultTotp, preview: async file => { window.recordAsk(file.name); return new Blob([contents[file.name] ?? 'x'], { type: 'text/plain' }); } }; }, contents);
  await page.click('.htb-slot--tool[data-slot="2-1"]');
  await page.waitForSelector('#d5PackTool .hpk-files li');
  assert.equal(await page.locator('#d5PackTool .hpk-files li').count(), 4, 'lists the files the user uploaded');
  assert.equal(await page.locator('#d5PackTool .hpk-actions button').isDisabled(), true, 'nothing to pack until files are chosen');
  await page.click('#d5PackTool [aria-label="Seleccionar todos"]');
  await page.click('#d5PackTool .hpk-actions button');
  await page.waitForSelector('#d5PackTool .hpk-stats', { timeout: 20000 });
  assert.deepEqual(asked.sort(), ['config.env', 'notas.txt', 'src/app.js'], 'each readable file is opened through the vault code prompt; the image is not');
  const text = await page.inputValue('#d5PackTool .hpk-preview');
  assert(text.includes('<archivo ruta="notas.txt">') && text.includes('Acordamos publicar') && text.includes('export function sum') && text.includes('foto.png'), 'one document with every file and the skipped one listed');
  assert(text.indexOf('config.env') < text.indexOf('notas.txt') && text.includes('src/'), 'sorted by path with a directory tree');
  assert(!text.includes('abcd1234abcd1234') && text.includes('SECRETO OCULTO'), 'the secret in config.env is hidden');
  assert((await page.locator('#d5PackTool .hpk-secrets').innerText()).includes('config.env:1'), 'the secret is reported with file and line');
  const stats = await page.locator('#d5PackTool .hpk-stats').innerText();
  assert(/3\s*archivos/.test(stats) && /1\s*omitidos/.test(stats) && /tokens/.test(stats), 'stats: ' + stats);
  // options re-pack without reading the files again
  await page.selectOption('#d5PackTool .hpk-field select', 'markdown');
  await page.click('#d5PackTool [aria-label="Comprimir código (solo estructura)"]');
  await page.fill('#d5PackTool .hpk-field textarea', 'Resume todo.');
  const md = await page.inputValue('#d5PackTool .hpk-preview');
  assert(md.includes('# Resumen de archivos') && md.includes('## src/app.js') && !md.includes('const total') && md.includes('Resume todo.'), 'format, compression and instructions apply instantly');
  assert.equal(asked.length, 3, 'changing options does not ask for the codes again');
  await page.click('#d5PackTool [aria-label="Ocultar secretos (claves, tokens, contraseñas)"]');
  assert((await page.locator('#d5PackTool .hpk-secrets summary').innerText()).includes('NO ocultados'), 'the warning is explicit when redaction is off');
  await page.click('#d5PackTool [aria-label="Ocultar secretos (claves, tokens, contraseñas)"]');
  // download + copy
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#d5PackTool .hpk-bar button:has-text("Descargar")')]);
  assert(/^paquete-ia-\d{4}-\d{2}-\d{2}\.md$/.test(dl.suggestedFilename()), 'download name');
  const fs = require('node:fs'); const downloaded = fs.readFileSync(await dl.path(), 'utf8');
  const shown = await page.inputValue('#d5PackTool .hpk-preview'), strip = t => t.replace(/Generado: \S+Z\./, 'Generado: -');
  assert(strip(downloaded) === strip(shown), 'the downloaded file is exactly the package shown');
  // cancelling a code skips that file instead of failing everything
  await page.evaluate(() => { window.HashcodFileVaultTotp.preview = async file => (file.name === 'notas.txt' ? null : new Blob(['ok'], { type: 'text/plain' })); });
  await page.click('#d5PackTool .hpk-actions button');
  await page.waitForFunction(() => /no se verificó/.test(document.querySelector('#d5PackTool .hpk-preview')?.value || ''), null, { timeout: 15000 });
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('#d5PackTool').count(), 0, 'Escape closes the tool');
  console.log('Pack tool: OK');
} catch (e) { console.error(e); process.exitCode = 1; }
  finally { await browser.close(); }
})();
