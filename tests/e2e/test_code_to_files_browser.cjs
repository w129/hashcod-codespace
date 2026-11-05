// Production React bundle and Files receiver; session, setup and upload use local fixtures.
// No live accounts, credentials or storage writes.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { chromium } = require('playwright');
const root = path.resolve(__dirname, '../..');

(async () => {
  const until = Math.floor(Date.now()/1000)+86400;
  const saved = [];
  const server = http.createServer((req,res) => {
    const url = new URL(req.url,'http://localhost');
    if (url.pathname.startsWith('/components/')) {
      const file = path.resolve(root,'.'+url.pathname);
      if (!file.startsWith(root+'/components/')||!fs.existsSync(file)) return res.writeHead(404).end();
      res.setHeader('Content-Type',file.endsWith('.css')?'text/css':'application/javascript');
      return fs.createReadStream(file).pipe(res);
    }
    if (url.pathname.startsWith('/api/')) {
      res.setHeader('Content-Type','application/json');
      const body = url.pathname === '/api/platform-auth'
        ? {ok:true,required:true,signedIn:true,userId:'12345678-1234-4234-8234-123456789abc'}
        : url.pathname === '/api/platform-period'
          ? {ok:true,state:'active',expiresAt:until,serverNow:Math.floor(Date.now()/1000),subscription:{tier:'pro',expiresAt:until}}
          : {ok:true,files:saved,requests:[]};
      return res.end(JSON.stringify(body));
    }
    res.setHeader('Content-Type','text/html; charset=utf-8');
    res.end(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/components/center-empty-state.bundle.css"><body data-hashcod-entry-intro="1" data-hashcod-policy-consent="1" data-hashcod-period-now="${Math.floor(Date.now()/1000)}" data-hashcod-period-expires-at="${until}" data-hashcod-pro-expires-at="${until}"><div id="d5CenterEmptyStateMount"></div><script src="/components/center-empty-state.bundle.js"></script></body>`);
  });
  await new Promise(resolve => server.listen(0,'127.0.0.1',resolve));
  const browser = await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH,args:['--no-sandbox','--disable-dev-shm-usage']});
  const page = await browser.newPage({viewport:{width:1440,height:1000}});
  const errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  await page.exposeFunction('captureCodeUpload',data=>{saved.push({...data,id:`test-${saved.length}`,uploadedAt:new Date().toISOString(),cloud:true});});
  await page.addInitScript(() => {
    window.__codeFileSetups=[];
    window.HashcodFileVaultTotp={requestSetup:async name=>{
      window.__codeFileSetups.push(name);
      return window.__cancelSetup ? null : {code:'fixture-only-code'};
    }};
    window.HashcodFileVaultFastUpload={upload:async file=>{
      await window.captureCodeUpload({name:file.name,type:file.type,size:file.size,text:await file.text()});
      return {file:{cloud:true}};
    }};
  });
  const open = async () => {
    await page.getByRole('button',{name:'Hashcod Command',exact:true}).click();
    await page.waitForFunction(()=>document.querySelector('#hatch-modern-zig')?.disabled===false);
  };
  try {
    await page.goto(`http://127.0.0.1:${server.address().port}`);
    await open();
    const buttons=page.getByRole('button',{name:/^Enviar .+ a Files$/});
    assert.equal(await buttons.count(),58,'All 58 language blocks have the Files action');
    const source="export default function Demo() { return <p>Español · 数学 🚀</p>; }\n";
    await page.getByRole('textbox',{name:'Editable TSX code',exact:true}).fill(source);
    await page.getByRole('button',{name:'Enviar my-component.tsx a Files',exact:true}).click();
    await page.waitForFunction(()=>!document.querySelector('#d5HatchCodeEditor'));
    await page.waitForFunction(()=>window.__codeFileSetups.includes('my-component.tsx'));
    await page.getByRole('button',{name:'Preview my-component.tsx',exact:true}).waitFor();
    assert.equal(saved.length,1);
    assert.equal(saved[0].text,source);
    assert.equal(saved[0].name,'my-component.tsx');
    assert.equal(saved[0].size,Buffer.byteLength(source));
    await open();
    const zig='const std = @import("std");\npub fn main() void {}\n';
    await page.getByRole('textbox',{name:'Editable Zig code',exact:true}).fill(zig);
    await page.getByRole('button',{name:'Enviar main.zig a Files',exact:true}).click();
    await page.getByRole('button',{name:'Preview main.zig',exact:true}).waitFor();
    assert.equal(saved.length,2);
    assert.equal(saved[1].name,'main.zig');
    assert.equal(saved[1].text,zig);
    // Canceling protected setup never calls upload. A second same-tick sender is rejected.
    const handoffs = await page.evaluate(() => {
      window.HashcodFileVaultTotp.requestSetup=()=>new Promise(resolve=>{window.__resolveCodeSetup=resolve;});
      const first={file:new File(['one'],'one.txt'),accepted:false};
      const second={file:new File(['two'],'two.txt'),accepted:false};
      window.dispatchEvent(new CustomEvent('hashcod:files-upload',{detail:first}));
      window.dispatchEvent(new CustomEvent('hashcod:files-upload',{detail:second}));
      window.__resolveCodeSetup(null);
      return {first:first.accepted,second:second.accepted,reason:second.reason};
    });
    assert.equal(handoffs.first,true);
    assert.equal(handoffs.second,false);
    assert.ok(handoffs.reason);
    await page.waitForFunction(()=>document.querySelector('#d5FilesExplorer')?.getAttribute('aria-busy')==='false');
    assert.equal(saved.length,2,'Canceled setup did not upload a file');
    await open();
    await page.evaluate(()=>{delete window.HashcodFileVaultTotp;});
    await page.getByRole('button',{name:'Enviar script.js a Files',exact:true}).click();
    await page.getByRole('alert').waitFor();
    assert.equal(await page.locator('#d5HatchCodeEditor').count(),1,'Unavailable storage retains the editor');
    assert.equal(saved.length,2);
    await page.setViewportSize({width:390,height:844});
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'No mobile viewport overflow');
    assert.deepEqual(errors,[]);
    console.log('PASS: 58 buttons; core/modern exact UTF-8 uploads through Files; preview list refresh; failure retains code; mobile layout.');
  } finally { await browser.close(); await new Promise(resolve=>server.close(resolve)); }
})().catch(error=>{console.error(error);process.exitCode=1;});
