// Real parser/executor/component and HTTP fixture APIs; not a live-model/production-auth test.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const http = require('node:http');
const { chromium } = require('playwright');
const root = path.resolve(__dirname, '../..');
const esbuild = require(path.join(root, 'center-empty-state-build/node_modules/esbuild'));
const owners = ['12345678-1234-4234-8234-123456789abc', '87654321-4321-4321-8321-abcdef123456'];

(async () => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'hashcod-command-ui-'));
  let owner = owners[0], mode = 'normal', calls = [], server, browser;
  try {
    await esbuild.build({ stdin: { contents: `import React from 'react';import{createRoot}from'react-dom/client';import Pane from './HashcodCommandPane';import './entry.css';createRoot(document.getElementById('root')).render(<div className="hatch-code-shell hatch-code-shell-dual" style={{height:'740px',maxHeight:'96vh',width:'96vw'}}><div className="hatch-code-grid-scroll"><Pane onNavigate={action=>window.lastNavigation=action}/><section className="hatch-code-pane" data-code-pane="tsx"><textarea aria-label="Original TSX editor" defaultValue="const original = true;"/></section><section className="hatch-code-pane" data-code-pane="java">Java</section></div></div>);`, resolveDir: path.join(root, 'center-empty-state-build'), loader: 'jsx' }, bundle: true, outfile: path.join(temp,'ui.js'), jsx: 'automatic', define: { 'process.env.NODE_ENV': '"production"' }, external: ['/assets/*','/components/markdown/*'] });
    server = http.createServer((req, res) => {
      const url = new URL(req.url, 'http://localhost');
      if (url.pathname === '/ui.js' || url.pathname === '/ui.css') { res.writeHead(200,{'Content-Type':url.pathname.endsWith('.js')?'text/javascript; charset=utf-8':'text/css; charset=utf-8'});return res.end(fs.readFileSync(path.join(temp,url.pathname.slice(1)))); }
      if (url.pathname === '/api/platform-auth') { res.writeHead(200,{'Content-Type':'application/json'});return res.end(JSON.stringify({ok:true,signedIn:Boolean(owner),userId:owner})); }
      if (url.pathname === '/api/minired/status') {
        calls.push({path:url.pathname,method:req.method,headers:req.headers});
        if(mode==='denied'){res.writeHead(403,{'Content-Type':'application/json'});return res.end(JSON.stringify({error:'private diagnostic must not appear'}));}
        if(mode==='malformed'){res.writeHead(200,{'Content-Type':'application/json'});return res.end('{bad json');}
        res.writeHead(200,{'Content-Type':'application/json'});return res.end(JSON.stringify({ok:true,active:true,version:'fixture-model',skills_count:2,roles_count:1}));
      }
      if (url.pathname === '/api/predecir-rol') {
        let body='';req.on('data',c=>body+=c);req.on('end',()=>{
          calls.push({path:url.pathname,method:req.method,body:JSON.parse(body),headers:req.headers});
          const respond=()=>{if(res.destroyed)return;res.writeHead(200,{'Content-Type':'application/json'});res.end(JSON.stringify({ok:true,rol_recomendado:mode==='delayed'?'PRIVATE LATE ROLE':'Arquitecto Cloud',porcentaje_afinidad:91.25}));};
          if(mode==='delayed')setTimeout(respond,900);else respond();
        });return;
      }
      res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'});res.end('<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><div id="root"></div><link rel="stylesheet" href="/ui.css"><script src="/ui.js"></script>');
    });
    await new Promise(r=>server.listen(0,'127.0.0.1',r));
    browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH,headless:true,args:['--no-sandbox']});
    const page=await browser.newPage({viewport:{width:1280,height:850}}), errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    const input=page.getByRole('combobox',{name:'Escribe un comando de Hashcod'}), run=page.getByRole('button',{name:'Ejecutar',exact:true});
    await input.waitFor();assert.equal(await input.evaluate(el=>document.activeElement===el),true);
    await input.fill('hashcod ayuda; fetch(document.cookie)');assert.equal(await run.isDisabled(),true);
    await input.fill('hashcod ay');await input.press('Tab');assert.equal(await input.inputValue(),'hashcod ayuda');
    await run.click();await page.getByText('Comandos de Hashcod',{exact:true}).waitFor();
    const help=await page.locator('.hcc-record pre').first().textContent();assert.ok(help.includes('\n'));assert.ok(!help.includes('\\n'));
    await input.fill('hashcod predecir rol con ["python", "docker"]');await input.press('Control+Enter');
    await page.getByText('Arquitecto Cloud',{exact:true}).waitFor();assert.ok(await page.locator('.hcc-results').textContent().then(v=>v.includes('91.25 %')));
    const prediction=calls.find(c=>c.path==='/api/predecir-rol');assert.deepEqual(prediction.body,{skills_usuario:['python','docker']});assert.equal(prediction.headers['x-requested-with'],'XMLHttpRequest');
    mode='denied';await input.fill('hashcod estado minired');await run.click();await page.getByText(/Tu sesión no permite esta consulta/).waitFor();assert.ok(!(await page.locator('.hcc-results').textContent()).includes('private diagnostic'));
    mode='malformed';await input.fill('hashcod estado minired');await run.click();await page.getByText('El servicio devolvió una respuesta no válida.',{exact:true}).waitFor();
    mode='normal';await input.fill('hashcod abrir "opendesign"');await run.click();await page.waitForFunction(()=>window.lastNavigation?.event==='hashcod:open-design-open');
    assert.equal(await page.evaluate(()=>window.lastNavigation.detail.slot),'4-1');
    mode='delayed';await input.fill('hashcod predecir rol con ["python"]');await run.click();await page.getByRole('button',{name:'Cancelar',exact:true}).click();await page.getByText('Consulta cancelada',{exact:true}).waitFor();await page.waitForTimeout(1100);assert.ok(!(await page.locator('.hcc-results').textContent()).includes('PRIVATE LATE ROLE'));
    // Changing accounts while a response is in flight also clears history without waiting for focus/poll.
    const previousPredictions=calls.filter(c=>c.path==='/api/predecir-rol').length;
    await input.fill('hashcod predecir rol con ["python"]');await run.click();
    for(let i=0;i<30 && calls.filter(c=>c.path==='/api/predecir-rol').length===previousPredictions;i++)await page.waitForTimeout(10);
    assert.equal(calls.filter(c=>c.path==='/api/predecir-rol').length,previousPredictions+1);
    owner=owners[1];await page.waitForFunction(()=>document.querySelectorAll('.hcc-record').length===0);
    assert.equal(await input.inputValue(),'');assert.ok(!(await page.locator('.hcc-results').textContent()).includes('PRIVATE LATE ROLE'));
    owner=owners[0];mode='normal';await page.evaluate(()=>window.dispatchEvent(new Event('focus')));await page.waitForTimeout(100);
    await input.fill('hashcod ayuda');await run.click();await page.getByText('Comandos de Hashcod',{exact:true}).waitFor();
    // Focus starts the real session recheck, invalidates running work and clears private history/input.
    owner=owners[1];await page.evaluate(()=>window.dispatchEvent(new Event('focus')));await page.getByText('La cuenta cambió. Se limpió el historial de esta ventana.',{exact:true}).waitFor();assert.equal(await page.locator('.hcc-record').count(),0);assert.equal(await input.inputValue(),'');
    owner=null;await page.evaluate(()=>window.dispatchEvent(new Event('focus')));await page.getByText('No se pudo verificar la sesión. Se limpió el historial privado.',{exact:true}).waitFor();assert.equal(await page.locator('.hcc-record').count(),0);
    owner=owners[0];mode='normal';await page.evaluate(()=>window.dispatchEvent(new Event('focus')));await page.waitForTimeout(100);
    for(let i=0;i<22;i++){await input.fill('hashcod ayuda');await run.click();await page.waitForFunction(()=>!document.querySelector('.hcc-record--running'));}
    assert.equal(await page.locator('.hcc-record').count(),20);
    await page.setViewportSize({width:375,height:780});assert.ok(await page.locator('.hcc-pane').evaluate(el=>el.scrollWidth<=el.clientWidth));
    assert.equal(await page.locator('[data-code-pane="tsx"]').evaluate(el=>getComputedStyle(el).gridRowStart),'2');
    assert.equal(await page.getByRole('textbox',{name:'Original TSX editor'}).inputValue(),'const original = true;');
    assert.deepEqual(errors,[]);
    console.log('Hashcod Command Chromium checks passed: real parser/executor/UI, API headers/errors, completion, navigation, cancellation, account clearing, bounded history, old editors and mobile. APIs are explicit fixtures.');
  } finally {await browser?.close();if(server)await new Promise(r=>server.close(r));fs.rmSync(temp,{recursive:true,force:true});}
})().catch(e=>{console.error(e);process.exitCode=1;});
