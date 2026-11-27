// Full production bundle + real bridge, with HTTP session/model fixtures and no live account writes.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { chromium } = require('playwright');
const root = path.resolve(__dirname, '../..');
const owners = ['12345678-1234-4234-8234-123456789abc', '87654321-4321-4321-8321-abcdef123456'];
let owner = owners[0], authDelay = 0, authFail = false, writes = 0, authCalls = 0;

(async () => {
  const until = Math.floor(Date.now() / 1000) + 86400;
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://localhost');
    if (url.pathname.startsWith('/components/')) {
      const file = path.resolve(root, '.' + url.pathname);
      if (!file.startsWith(root + '/components/') || !fs.existsSync(file)) return res.writeHead(404).end();
      res.setHeader('Content-Type', file.endsWith('.css') ? 'text/css' : 'application/javascript');
      return fs.createReadStream(file).pipe(res);
    }
    if (url.pathname.startsWith('/api/')) {
      if (req.method !== 'GET') writes++;
      if (url.pathname === '/api/platform-auth') {
        authCalls++; const captured = owner;
        const respond = () => { if (res.destroyed) return; res.writeHead(authFail ? 503 : 200, {'Content-Type':'application/json'}); res.end(JSON.stringify({ok:!authFail,required:true,signedIn:!!captured,userId:captured})); };
        if (authDelay) setTimeout(respond, authDelay); else respond(); return;
      }
      res.setHeader('Content-Type','application/json');
      return res.end(JSON.stringify(url.pathname === '/api/platform-period' ? {ok:true,state:'active',expiresAt:until,serverNow:Math.floor(Date.now()/1000),subscription:{tier:'pro',expiresAt:until}} : {ok:true,files:[],requests:[]}));
    }
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.end(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/components/center-empty-state.bundle.css"><body data-hashcod-entry-intro="1" data-hashcod-policy-consent="1" data-hashcod-period-now="${Math.floor(Date.now()/1000)}" data-hashcod-period-expires-at="${until}" data-hashcod-pro-expires-at="${until}"><div id="d5CenterEmptyStateMount"></div><link rel="stylesheet" href="/components/hashcod-agent-cursor.css"><script src="/components/hashcod-agent-cursor.js"></script><script src="/components/hashcod-webmcp.js"></script><script src="/components/center-empty-state.bundle.js"></script></body>`);
  });
  await new Promise(resolve => server.listen(0,'127.0.0.1',resolve));
  const browser = await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH,args:['--no-sandbox','--disable-dev-shm-usage']});
  const page = await browser.newPage({viewport:{width:1440,height:1000}}), errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const call = (name, args = {}) => page.evaluate(([name,args]) => window.HashcodWebMCP.execute(name,args),[name,args]);
  const inspect = args => call('hashcod_command_inspect', args);
  const prepare = source => call('hashcod_command_prepare', {source});
  const execute = revision => call('hashcod_command_execute', {revision});
  const input = page.getByRole('combobox',{name:'Escribe un comando de Hashcod'});
  const open = async () => {
    await page.getByRole('button',{name:'Hashcod Command',exact:true}).click();
    await page.waitForFunction(() => document.querySelector('#hatch-modern-zig')?.disabled === false);
    await page.waitForTimeout(250);
  };
  try {
    await page.goto(`http://127.0.0.1:${server.address().port}`);
    assert.equal((await inspect()).ok,false,'Closed workspace is unavailable');
    assert.equal((await call('hashcod_open_tool',{tool:'command'})).ok,true);
    await input.waitFor(); await page.waitForFunction(() => document.querySelector('#hatch-modern-zig')?.disabled === false); await page.waitForTimeout(250);
    let state = await inspect(); assert.equal(state.ok,true,JSON.stringify(state)); assert.equal(state.blocks.length,58);
    assert.equal(state.blocks.filter(row=>row.importable).length,26);
    assert(!JSON.stringify(state).includes(owners[0])); assert(!JSON.stringify(state).includes('pub fn'));
    assert.equal((await inspect({language:'zig'})).error,'command_code_read_disabled');
    for (const args of [{limit:12},{language:'zig',offset:0.1},{language:'zig',limit:12001},{language:'../secret'},{unknown:true}]) assert.equal((await inspect(args)).error,'invalid_tool_or_arguments');
    await page.locator('.hcc-workspace > summary').click();
    const search = page.getByRole('searchbox',{name:'Buscar bloque de código'});
    await search.fill('zig'); assert.equal(await page.locator('.hcc-workspace-list button').count(),1);
    await page.getByRole('button',{name:'Ir al bloque zig',exact:true}).click();
    await page.waitForFunction(()=>document.activeElement===document.querySelector('#hatch-modern-zig'));   // un bloque oculto se muestra y se enfoca
    await search.fill('');
    const grant = page.getByRole('checkbox',{name:/Permitir que la IA lea el código/});
    await grant.evaluate(node=>{node.checked=true;node.dispatchEvent(new Event('change',{bubbles:true}));});
    assert.equal((await inspect({language:'zig'})).error,'command_code_read_disabled','Synthetic event cannot grant source access');
    await grant.evaluate(node=>{node.checked=false;}); await grant.check();
    assert.equal((await inspect({language:'zig',offset:0,limit:8})).block.code.length,8);
    assert.equal((await inspect({language:'zig',offset:19999999})).error,'invalid_chunk');
    assert.equal((await inspect({language:'unknown'})).error,'command_block_unavailable');
    let view=await call('hashcod_get_view');assert(!view.controls.some(item=>item.label.includes('Permitir que la IA lea')));
    let plan=await prepare('hashcod bloques');assert.equal(plan.ok,true);assert.equal(plan.plan.command,'blocks');
    assert.equal((await execute(plan.revision)).accepted,true);
    await page.getByText('58 bloques abiertos',{exact:true}).waitFor();
    assert.equal((await execute(plan.revision)).error,'command_stale_revision');
    state=await inspect();assert.equal(state.job.state,'done');
    const renewed=await prepare('hashcod bloques');assert.notEqual(renewed.revision,plan.revision);assert.equal((await execute(renewed.revision)).accepted,true);
    plan=await prepare('hashcod diagnostico');await execute(plan.revision);await page.getByText('Diagnóstico del espacio de trabajo',{exact:true}).waitFor();
    const before=await input.inputValue();assert.equal((await prepare('eval(document.cookie)')).error,'invalid_command');assert.equal(await input.inputValue(),before);
    assert.equal((await prepare('x'.repeat(70001))).error,'invalid_tool_or_arguments');
    plan=await prepare('hashcod ayuda');await input.fill('hashcod bloques');assert.equal((await execute(plan.revision)).error,'command_stale_revision');
    const bigCode='const large = "'+'x'.repeat(19000)+'ñ'.repeat(1000)+'";';
    plan=await prepare(`con.dat {${bigCode}}`);assert.equal(plan.ok,true,JSON.stringify(plan));assert.equal(await input.inputValue(),`con.dat {${bigCode}}`);
    assert.equal((await execute(plan.revision)).accepted,true);
    await page.waitForFunction(code=>document.querySelector('#d5JavaScriptHatchCodeInput').value===code,bigCode);
    assert.equal((await inspect({language:'javascript',offset:19000,limit:1000})).block.code.length,1000);
    plan=await prepare('con.dat {const replacement = true;}');await execute(plan.revision);
    await page.getByRole('alertdialog').waitFor();assert.equal((await inspect()).job.state,'awaiting_confirmation');
    assert.equal((await inspect({language:'javascript'})).ok,false,'Code cannot be read beneath a confirmation');
    assert.equal((await call('hashcod_command_cancel')).ok,true);await page.getByRole('alertdialog').waitFor({state:'detached'});
    assert.equal(await page.locator('#d5JavaScriptHatchCodeInput').inputValue(),bigCode);
    plan=await prepare('con.dat {const replacement = false;}');await execute(plan.revision);await page.getByRole('alertdialog').waitFor();
    view=await call('hashcod_get_view');const accept=view.controls.find(item=>item.label==='Reemplazar código');assert(accept&&!accept.disabled);
    assert.equal((await call('hashcod_click',{ref:accept.ref})).ok,true);
    await page.waitForFunction(()=>document.querySelector('#d5JavaScriptHatchCodeInput').value==='const replacement = false;');
    plan=await prepare('con.dat {const stopped = true;}');await execute(plan.revision);await page.getByRole('alertdialog').waitFor();
    await page.evaluate(()=>window.HashcodWebMCP.setPaused(true));await page.getByRole('alertdialog').waitFor({state:'detached'});
    assert.equal((await inspect()).error,'paused');await page.evaluate(()=>window.HashcodWebMCP.setPaused(false));
    assert.equal(await page.locator('#d5JavaScriptHatchCodeInput').inputValue(),'const replacement = false;');
    // Late identity responses cannot replace human edits or perform actions after pause.
    await input.fill('hashcod ayuda');authDelay=300;
    let count=authCalls,pending=prepare('hashcod diagnostico');
    while(authCalls===count)await page.waitForTimeout(10);
    await input.fill('hashcod bloques');assert.equal((await pending).error,'command_draft_changed');
    count=authCalls;pending=prepare('hashcod diagnostico');while(authCalls===count)await page.waitForTimeout(10);
    await page.evaluate(()=>window.HashcodWebMCP.setPaused(true));assert.equal((await pending).ok,false);
    await page.evaluate(()=>window.HashcodWebMCP.setPaused(false));authDelay=0;assert.equal(await input.inputValue(),'hashcod bloques');
    // Account changes revoke code-read authorization, cancel pending imports and require reopening.
    plan=await prepare('con.dat {const switched = true;}');await execute(plan.revision);await page.getByRole('alertdialog').waitFor();
    owner=owners[1];assert.equal((await inspect()).error,'command_session_changed_reopen');
    await page.getByRole('alertdialog').waitFor({state:'detached'});assert.equal(await page.locator('#d5JavaScriptHatchCodeInput').inputValue(),'const replacement = false;');
    assert.equal((await inspect({language:'javascript'})).ok,false);
    await page.locator('#d5HatchClose').click();await open();assert.equal((await inspect()).codeAccess,false);
    assert.equal((await execute(plan.revision)).error,'command_stale_revision');
    authFail=true;assert.equal((await inspect()).error,'command_identity_unavailable');authFail=false;
    assert.equal((await inspect()).error,'command_session_changed_reopen');
    await page.locator('#d5HatchClose').click();await open();assert.equal((await inspect()).ok,true);
    const foreignModal=()=>page.evaluate(()=>{const node=document.createElement('section');node.id='foreign-modal';node.setAttribute('role','dialog');node.setAttribute('aria-modal','true');node.style.cssText='position:fixed;inset:0;z-index:99999999;background:white';node.textContent='Other tool';document.body.appendChild(node);});
    await foreignModal();assert.equal((await inspect()).error,'command_unavailable_or_modal_blocked');assert.equal((await prepare('hashcod ayuda')).ok,false);
    await page.evaluate(()=>document.getElementById('foreign-modal').remove());
    authDelay=300;count=authCalls;pending=prepare('hashcod diagnostico');while(authCalls===count)await page.waitForTimeout(10);
    await foreignModal();assert.equal((await pending).error,'command_unavailable_or_modal_blocked');authDelay=0;await page.evaluate(()=>document.getElementById('foreign-modal').remove());assert.equal(await input.inputValue(),'');
    // Regression: ownership is bound at mount, even before the first agent call.
    await page.locator('#d5HatchClose').click();owner=owners[0];await open();
    await page.locator('.hcc-workspace > summary').click();await grant.check();
    owner=owners[1];const firstCall=await inspect({language:'zig'});
    assert.equal(firstCall.error,'command_session_changed_reopen');assert(!JSON.stringify(firstCall).includes('pub fn'));
    await page.locator('#d5HatchClose').click();await open();
    await page.setViewportSize({width:390,height:844});await page.locator('.hcc-workspace > summary').click();
    assert(await page.locator('.hcc-pane').evaluate(el=>el.scrollWidth<=el.clientWidth));
    if(process.env.COMMAND_QA_DIR){fs.mkdirSync(process.env.COMMAND_QA_DIR,{recursive:true});await page.screenshot({path:path.join(process.env.COMMAND_QA_DIR,'command-mobile.png')});await page.setViewportSize({width:1440,height:1000});await page.screenshot({path:path.join(process.env.COMMAND_QA_DIR,'command-desktop.png')});}
    assert.equal(writes,0,'Inspecting, preparing and importing never execute/upload/bill source');assert.deepEqual(errors,[]);
    console.log('PASS Command agent: 58 blocks/26 import targets, human-only source access, chunks, >16K source, plans, stale revisions, async jobs, overwrite cancel/apply, pause, identity races/outage, reopen and mobile.');
  } finally { await browser.close(); await new Promise(resolve=>server.close(resolve)); }
})().catch(error=>{console.error(error);process.exitCode=1;});

