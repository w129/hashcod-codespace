// Optional real upstream smoke test: build the pinned original daemon first.
// Does not use a provider key or claim real AI generation / remote Basic-auth verification.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');
const { spawn } = require('node:child_process');
async function main() {
  const source = process.env.OPEN_DESIGN_SOURCE_DIR;
  if (!source || !fs.existsSync(path.join(source,'apps/daemon/dist/cli.js'))) throw new Error('Set OPEN_DESIGN_SOURCE_DIR to a built original OpenDesign source checkout.');
  const temp=fs.mkdtempSync(path.join(os.tmpdir(),'open-design-original-'));
  const probe=net.createServer();await new Promise(r=>probe.listen(0,'127.0.0.1',r));const port=probe.address().port;await new Promise(r=>probe.close(r));
  const origin=`http://127.0.0.1:${port}`;
  const child=spawn(process.execPath,['apps/daemon/dist/cli.js','--no-open','--port',String(port)],{cwd:source,env:{...process.env,OD_PORT:String(port),OD_BIND_HOST:'127.0.0.1',OD_DATA_DIR:temp,OD_TELEMETRY_DISABLED:'1'},stdio:['ignore','pipe','pipe']});
  let logs='';for(const stream of [child.stdout,child.stderr])stream.on('data',c=>{logs=(logs+c).slice(-4000);});
  async function request(route,body) {return fetch(origin+route,{...(body!==undefined?{method:'POST',headers:{'Content-Type':'application/json',Origin:origin},body:JSON.stringify(body)}:{})});}
  async function json(route,body) {const r=await request(route,body);const t=await r.text();assert.equal(r.status,200,route+': '+t.slice(0,300));return JSON.parse(t);}
  try {
    let ready=false;
    for(let i=0;i<150;i++){if(child.exitCode!==null)throw new Error('Original daemon exited: '+logs);try{const r=await request('/api/health');if(r.ok){ready=true;break;}}catch{}await new Promise(r=>setTimeout(r,100));}
    assert.ok(ready,'Original daemon readiness: '+logs);
    const id='hashcod-original-smoke';
    await json('/api/projects',{id,name:'Hashcod original smoke',skillId:null,designSystemId:null});
    assert.equal((await json('/api/projects/'+id)).project.name,'Hashcod original smoke');
    const html='<!doctype html><html><head><meta charset="utf-8"><title>Hashcod original</title></head><body><h1>Original OpenDesign</h1><p>Saved through the real daemon.</p></body></html>';
    await json(`/api/projects/${id}/files`,{name:'index.html',content:html});
    assert.equal(await (await request(`/api/projects/${id}/files/index.html`)).text(),html);
    const changed=html.replace('Saved through','Edited and saved through');
    await json(`/api/projects/${id}/files`,{name:'index.html',content:changed,overwrite:true});
    assert.equal(await (await request(`/api/projects/${id}/files/index.html`)).text(),changed);
    const archive=await request(`/api/projects/${id}/archive`);assert.equal(archive.status,200);assert.match(archive.headers.get('content-type'),/zip/);const zip=Buffer.from(await archive.arrayBuffer());assert.equal(zip.subarray(0,2).toString(),'PK');assert.ok(zip.length>100);
    const exported=await request(`/api/projects/${id}/export/html`,{fileName:'index.html',title:'Hashcod original'});assert.equal(exported.status,200,await exported.clone().text());assert.ok((await exported.text()).includes('Edited and saved through'));
    if(process.env.OPEN_DESIGN_BROWSER === '1') {
      assert.ok(fs.existsSync(path.join(source,'apps/web/out/index.html')),'Build the original web export before the browser smoke test.');
      const {chromium}=require('playwright');const http=require('node:http');
      // Distinct-origin trusted wrapper fixture; real unmodified original web/API/assets are served by the daemon.
      const wrapper=http.createServer((req,res)=>{res.writeHead(200,{'Content-Type':'text/html','Content-Security-Policy':`default-src 'none'; style-src 'unsafe-inline'; frame-src ${origin}`});res.end(`<!doctype html><title>Hashcod wrapper fixture</title><style>html,body,iframe{margin:0;width:100%;height:100%;border:0}</style><iframe title="Original app" src="${origin}/projects/${id}/" sandbox="allow-scripts allow-same-origin allow-forms allow-downloads allow-modals allow-popups allow-popups-to-escape-sandbox" allow="fullscreen; clipboard-write"></iframe>`);});
      await new Promise(r=>wrapper.listen(0,'127.0.0.1',r));let browser;
      try {
        browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH,headless:true,args:['--no-sandbox']});
        const page=await browser.newPage({viewport:{width:1280,height:850}});const errors=[];page.on('pageerror',e=>errors.push(e.message));
        await page.goto(`http://127.0.0.1:${wrapper.address().port}/`);
        const frame=page.frameLocator('iframe[title="Original app"]');
        await frame.getByText('Hashcod original smoke',{exact:true}).first().waitFor({timeout:60000});
        assert.equal(await page.evaluate(()=>{try{return Boolean(document.querySelector('iframe').contentWindow.document)}catch{return false}}),false,'remote app cannot share the parent document origin');
        const saved=await frame.locator('body').evaluate(async(_,project)=>{const r=await fetch(`/api/projects/${project}/files/index.html`);return r.text();},id);assert.equal(saved,changed);
        await frame.locator('body').evaluate(()=>location.reload());
        await frame.getByText('Hashcod original smoke',{exact:true}).first().waitFor({timeout:60000});
        await page.waitForTimeout(3500); // Wait for the original application's lazy file-workspace chunks.
        await frame.getByRole('button',{name:'Export',exact:true}).click();
        const [download]=await Promise.all([page.waitForEvent('download',{timeout:20000}),frame.getByRole('menuitem',{name:/HTML/}).click()]);
        assert.match(download.suggestedFilename(),/\.html$/);
        assert.ok(fs.readFileSync(await download.path(),'utf8').includes('Edited and saved through'));
        assert.deepEqual(errors,[],'original app runtime errors');
        if(process.env.OPEN_DESIGN_SCREENSHOT)await page.screenshot({path:process.env.OPEN_DESIGN_SCREENSHOT,fullPage:true});
        console.log('Original OpenDesign browser passed: untouched UI in a separate-origin sandbox, original project visible, real saved file fetch/reload and original Export > HTML download.');
      } finally {await browser?.close();await new Promise(r=>wrapper.close(r));}
    }
    console.log('Original OpenDesign daemon passed: startup, project creation, file save/edit/re-read, ZIP archive and HTML export. No AI/provider or remote browser-auth claim.');
  } finally {
    child.kill('SIGTERM');await Promise.race([new Promise(r=>child.once('exit',r)),new Promise(r=>setTimeout(r,1500))]);if(child.exitCode===null)child.kill('SIGKILL');fs.rmSync(temp,{recursive:true,force:true});
  }
}
main().catch(e=>{console.error(e);process.exitCode=1;});
