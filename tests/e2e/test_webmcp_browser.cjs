const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { chromium } = require('playwright');
const root = path.resolve(__dirname, '../..');
const script = fs.readFileSync(path.join(root, 'components/hashcod-webmcp.js'), 'utf8');
const fixture = `<!doctype html><html><head><title>Hashcod fixture</title><style>body{margin:20px}button,input,textarea,label{display:block;margin:5px}iframe{height:90px}#scroll{height:70px;overflow:auto}#dialog{position:fixed;inset:20px;background:white;z-index:10}</style></head><body>
<h1>Workspace</h1><button id="d5AnalysisLibraryTrigger" onclick="window.opened=true">Analysis</button><button id="d5FileVaultTrigger" disabled>Files</button>
<button id="clicker" onclick="window.clicks=(window.clicks||0)+1">Do action</button><button id="remove">Temporary</button><button role="tab" onmousedown="if(event.button===0&&!event.ctrlKey)window.mouseTabActivated=true">Mouse tab</button>
<fieldset disabled><label>Locked field<input id="locked" value="Locked"></label><button onclick="window.disabledClicked=true">Locked action</button></fieldset><label>Title<input id="title" value="TOP-SECRET-PLAIN-VALUE"></label><label>Password<input id="password" type="password" value="TOP-SECRET-PASSWORD"></label>
<div data-webmcp-sensitive><label for="hau-code">Recovery</label><textarea id="hau-code">HC-REC1-SECRET</textarea></div>
<label>OTP<input autocomplete="one-time-code" value="123456"></label><div contenteditable="true" aria-label="Editor">TOP-SECRET-EDITOR</div>
<div data-ai-result="secret">TOP-SECRET-RESULT</div><div data-webmcp-private><button>Private action</button>TOP-SECRET-PRIVATE</div>
<div data-webmcp-control><button onclick="window.HashcodWebMCP.setPaused(false)">Resume agent</button></div>
<label for="file">Upload image</label><input id="file" type="file" style="display:none"><a href="https://example.com">External</a>
<div id="scroll"><div style="height:400px">Scrollable section</div></div>
<iframe title="Same-origin" src="/frame"></iframe><iframe title="Cross-origin" src="http://localhost:1/"></iframe>
<script>document.querySelector('#title').addEventListener('input',e=>window.lastInput=e.target.value);document.querySelector('#file').addEventListener('change',e=>window.fileInfo={name:e.target.files[0].name,size:e.target.files[0].size});</script>
<script src="/bridge.js"></script></body></html>`;
async function main() {
 const paths = [];
 const server = http.createServer((req,res)=>{
  paths.push(req.url);res.setHeader('Content-Type',req.url.startsWith('/api/')?'application/json':req.url==='/bridge.js'?'text/javascript; charset=utf-8':'text/html; charset=utf-8');
  if(req.url==='/bridge.js')return res.end(script);
  if(req.url.startsWith('/api/platform-auth'))return res.end(JSON.stringify({ok:true,required:true,signedIn:true,email:'private@hashcod.test',recoveryCode:'SECRET-BACKEND'}));
  if(req.url==='/api/platform-period')return res.end(JSON.stringify({ok:true,state:'active',expiresAt:1234,subscription:{tier:'pro',expiresAt:1234},internal:'SECRET-INTERNAL'}));
  if(req.url==='/frame')return res.end('<div style="height:60px;overflow:auto"><button onclick="window.frameClicked=true">Frame action</button><div style="height:160px"></div><button>Later frame action</button></div><input type="password" value="FRAME-SECRET">');
  res.end(fixture);
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const origin=`http://127.0.0.1:${server.address().port}`;
 let browser;
 try {
  browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH||'/workspace/scratch/35962db0bd6b/chromium-runtime/chromium',args:['--no-sandbox','--disable-dev-shm-usage']});
  const page=await browser.newPage({viewport:{width:1200,height:1500}});const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.goto(origin);await page.waitForFunction(()=>window.HashcodWebMCP);
  const call=(name,args={})=>page.evaluate(([name,args])=>window.HashcodWebMCP.execute(name,args),[name,args]);
  assert.equal(await page.evaluate(()=>Object.isFrozen(window.HashcodWebMCP)),true);
  const initial=await page.evaluate(()=>window.HashcodWebMCP.status());assert.equal(initial.nativeAvailable,false);assert.equal(initial.nativeRegistered,false);
  const tools=await page.evaluate(()=>window.HashcodWebMCP.listTools());assert.equal(tools.length,11);assert.ok(tools.every(t=>!t.execute&&t.annotations.untrustedContentHint));
  let view=await call('hashcod_get_view');const encoded=JSON.stringify(view);
  for(const secret of ['TOP-SECRET','HC-REC1','123456','FRAME-SECRET'])assert.ok(!encoded.includes(secret),`snapshot redacts ${secret}`);
  assert.ok(view.controls.every(c=>!Object.hasOwn(c,'value')));assert.ok(!view.controls.some(c=>/Private action|Resume agent/.test(c.label)));
  assert.deepEqual(view.frames.map(f=>f.access),['same-origin','browser-handoff']);
  const locked=view.controls.find(c=>c.label==='Locked field');assert.equal(locked.disabled,true);assert.equal((await call('hashcod_fill',{ref:locked.ref,value:'bypass'})).error,'stale_or_unavailable_control');assert.equal(await page.locator('#locked').inputValue(),'Locked');
  const lockedAction=view.controls.find(c=>c.label==='Locked action');assert.equal(lockedAction.disabled,true);assert.equal((await call('hashcod_click',{ref:lockedAction.ref})).error,'stale_or_unavailable_control');assert.equal(await page.evaluate(()=>window.disabledClicked),undefined);
  let ref=view.controls.find(c=>c.label==='Do action').ref;assert.equal((await call('hashcod_click',{ref})).ok,true);assert.equal(await page.evaluate(()=>window.clicks),1);
  assert.equal((await call('hashcod_click',{ref})).error,'stale_or_unavailable_control');
  view=await call('hashcod_get_view');ref=view.controls.find(c=>c.label==='Mouse tab').ref;assert.equal((await call('hashcod_click',{ref})).ok,true);assert.equal(await page.evaluate(()=>window.mouseTabActivated),true,'mousedown-based tabs activate');
  view=await call('hashcod_get_view');ref=view.controls.find(c=>c.label==='Title').ref;
  assert.equal((await call('hashcod_fill',{ref,value:'A new title'})).ok,true);assert.equal(await page.evaluate(()=>window.lastInput),'A new title');
  const password=view.controls.find(c=>c.type==='password'&&c.frame==='main');assert.equal((await call('hashcod_fill',{ref:password.ref,value:'AGENT-OWN-PASSWORD'})).ok,true);
  assert.ok(!JSON.stringify(await call('hashcod_get_view')).includes('AGENT-OWN-PASSWORD'));
  view=await call('hashcod_get_view');ref=view.controls.find(c=>c.label==='Temporary').ref;await page.locator('#remove').evaluate(n=>n.remove());assert.equal((await call('hashcod_click',{ref})).error,'stale_or_unavailable_control');
  view=await call('hashcod_get_view');ref=view.controls.find(c=>c.type==='file').ref;
  assert.equal((await call('hashcod_attach_file',{ref,name:'cover.png',mimeType:'image/png',base64:Buffer.from('image bytes').toString('base64')})).ok,true);
  assert.deepEqual(await page.evaluate(()=>window.fileInfo),{name:'cover.png',size:11});
  assert.equal((await call('hashcod_attach_file',{ref,name:'../bad',base64:'YQ=='})).error,'invalid_tool_or_arguments');
  assert.equal((await call('hashcod_attach_file',{ref,name:'bad',base64:'YR=='})).error,'invalid_file_bytes');
  assert.equal((await call('hashcod_fill',{ref:password.ref,value:'x',selector:'#title'})).error,'invalid_tool_or_arguments');
  assert.equal((await call('hashcod_open_tool',{tool:'analysis'})).ok,true);assert.equal(await page.evaluate(()=>window.opened),true);
  assert.equal((await call('hashcod_open_tool',{tool:'files'})).error,'stale_or_unavailable_control');
  assert.equal((await call('hashcod_open_tool',{tool:'/api/private'})).error,'invalid_tool_or_arguments');
  view=await call('hashcod_get_view');ref=view.controls.find(c=>c.label==='External').ref;assert.equal((await call('hashcod_click',{ref})).error,'external_navigation_requires_browser_handoff');
  view=await call('hashcod_get_view');ref=view.controls.find(c=>c.label==='Frame action').ref;assert.equal((await call('hashcod_click',{ref})).ok,true);assert.equal(await page.frames()[1].evaluate(()=>window.frameClicked),true);
  view=await call('hashcod_get_view');ref=view.controls.find(c=>c.label==='Frame action').ref;
  await page.locator('iframe').first().evaluate(n=>n.style.visibility='hidden');assert.equal((await call('hashcod_click',{ref})).error,'stale_or_unavailable_control');await page.locator('iframe').first().evaluate(n=>n.style.visibility='visible');
  assert.equal((await call('hashcod_scroll',{ref,direction:'down',amount:200})).ok,true);view=await call('hashcod_get_view');assert.ok(view.controls.some(c=>c.label==='Later frame action'&&!c.disabled));
  assert.equal((await call('hashcod_scroll',{direction:'down',amount:50})).ok,true);assert.equal(await page.locator('#scroll').evaluate(n=>n.scrollTop),50);
  const backend=await call('hashcod_backend_status');assert.deepEqual(backend,{ok:true,session:{signedIn:true,required:true},period:{state:'active',expiresAt:1234,subscription:{tier:'pro',expiresAt:1234}}});
  assert.ok(!JSON.stringify(backend).includes('SECRET'));assert.ok(paths.includes('/api/platform-auth?action=session'));assert.ok(paths.includes('/api/platform-period'));
  view=await call('hashcod_get_view');ref=view.controls.find(c=>c.label==='Later frame action').ref;
  await page.evaluate(()=>{const d=document.createElement('div');d.id='dialog';d.setAttribute('role','dialog');d.innerHTML='<h2>Modal</h2><button>Modal action</button>';document.body.append(d)});
  assert.equal((await call('hashcod_click',{ref})).error,'stale_or_unavailable_control');
  view=await call('hashcod_get_view');assert.ok(view.text.includes('Modal'));assert.ok(!view.text.includes('Workspace'));assert.deepEqual(view.controls.map(c=>c.label),['Modal action']);
  assert.equal((await call('hashcod_open_tool',{tool:'analysis'})).error,'stale_or_unavailable_control');
  await page.evaluate(()=>window.HashcodWebMCP.setPaused(true));for(const tool of tools)assert.equal((await call(tool.name)).error,'paused');
  const metadata=await page.evaluate(()=>window.HashcodWebMCP.status());assert.equal(metadata.paused,true);assert.ok(!JSON.stringify(metadata).includes('AGENT-OWN'));assert.ok(metadata.privacySelectors.includes('[data-webmcp-sensitive]'));
  assert.deepEqual(errors,[]);
  // Current document API is preferred; abort removes all eleven registrations on pause.
  const native=await browser.newContext();await native.addInitScript(()=>{
    window.registrations=[];window.nativeAborts=0;
    Object.defineProperty(document,'modelContext',{value:{registerTool(tool,options){window.registrations.push(tool);options.signal.addEventListener('abort',()=>window.nativeAborts++);}}});
    Object.defineProperty(navigator,'modelContext',{value:{registerTool(){throw new Error('legacy must not win')}}});
  });
  const np=await native.newPage();await np.goto(origin);await np.waitForFunction(()=>window.HashcodWebMCP?.status().nativeRegistered);
  assert.equal(await np.evaluate(()=>window.registrations.length),11);assert.equal(await np.evaluate(()=>window.HashcodWebMCP.status().nativeSource),'document');
  await np.evaluate(()=>window.HashcodWebMCP.setPaused(true));assert.equal(await np.evaluate(()=>window.nativeAborts),11);
  assert.equal(await np.evaluate(async()=> (await window.registrations[0].execute({})).error),'native_registration_inactive');
  await np.evaluate(()=>window.HashcodWebMCP.setPaused(false));await np.waitForFunction(()=>window.HashcodWebMCP.status().nativeRegistered);assert.equal(await np.evaluate(()=>window.registrations.length),22);
  const broken=await browser.newContext();await broken.addInitScript(()=>Object.defineProperty(document,'modelContext',{value:{registerTool(){throw new Error('SECRET-REGISTRATION')}}}));
  const bp=await broken.newPage();await bp.goto(origin);await bp.waitForFunction(()=>window.HashcodWebMCP?.status().error);
  assert.equal(await bp.evaluate(()=>window.HashcodWebMCP.status().error),'native_registration_unavailable');assert.equal(await bp.evaluate(async()=>(await window.HashcodWebMCP.execute('hashcod_get_view',{})).ok),true);
  console.log('PASS: eleven registered UI tools, redacted snapshots, same-origin frames, cross-origin handoff, input/change, file attachment, stale refs, modal gates, status allowlist, pause, native API lifecycle/failure, unsupported fallback.');
 } finally {await browser?.close();await new Promise(resolve=>server.close(resolve));}
}
main().catch(error=>{console.error(error);process.exitCode=1});

