// Real production React bundle + PHP public renderer. Account/API storage are local fixtures.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const {spawnSync} = require('node:child_process');
const { chromium } = require('playwright');
const root = path.resolve(__dirname,'../..');
const php = process.env.PHP_BINARY || 'php';

(async () => {
  const until=Math.floor(Date.now()/1000)+86400;
  const submissions=[];
  let owner='12345678-1234-4234-8234-123456789abc';
  let holdAuth=false;
  const pendingAuth=[];
  const server=http.createServer(async(req,res)=>{
    const url=new URL(req.url,'http://localhost');
    if(url.pathname.startsWith('/components/')){
      const file=path.resolve(root,'.'+url.pathname);
      if(!file.startsWith(root+'/components/')||!fs.existsSync(file))return res.writeHead(404).end();
      res.setHeader('Content-Type',file.endsWith('.css')?'text/css':'application/javascript');
      return fs.createReadStream(file).pipe(res);
    }
    if(url.pathname==='/tust-demo'){
      const body=submissions.at(-1);
      const share={...body,kind:body.files?'tust':undefined,version:body.files?1:undefined,createdAt:'2026-11-05T23:00:00Z'};
      const rendered=spawnSync(php,['-n','-r',`require ${JSON.stringify(path.join(root,'hatch-share-page.php'))}; echo hatchSharePageHtml(json_decode(stream_get_contents(STDIN), true));`],{input:JSON.stringify(share),encoding:'utf8',maxBuffer:4*1024*1024});
      if(rendered.status!==0)return res.writeHead(500).end(rendered.stderr);
      res.setHeader('Content-Security-Policy',"default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'");
      res.setHeader('Content-Type','text/html; charset=utf-8');return res.end(rendered.stdout);
    }
    if(url.pathname.startsWith('/api/')){
      res.setHeader('Content-Type','application/json');
      if(url.pathname==='/api/platform-auth' && holdAuth){
        const capturedOwner=owner;
        pendingAuth.push(()=>res.end(JSON.stringify({ok:true,required:true,signedIn:true,userId:capturedOwner})));
        return;
      }
      if(url.pathname==='/api/hatch-share'&&req.method==='POST'){
        let text='';for await(const chunk of req)text+=chunk;
        submissions.push(JSON.parse(text));
        return res.end(JSON.stringify({ok:true,url:`http://127.0.0.1:${server.address().port}/tust-demo`}));
      }
      return res.end(JSON.stringify(url.pathname==='/api/platform-auth'?{ok:true,required:true,signedIn:true,userId:owner}:url.pathname==='/api/platform-period'?{ok:true,state:'active',expiresAt:until,serverNow:Math.floor(Date.now()/1000),subscription:{tier:'pro',expiresAt:until}}:{ok:true,files:[],requests:[]}));
    }
    res.setHeader('Content-Type','text/html; charset=utf-8');
    res.end(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/components/center-empty-state.bundle.css"><body data-hashcod-entry-intro="1" data-hashcod-policy-consent="1" data-hashcod-period-now="${Math.floor(Date.now()/1000)}" data-hashcod-period-expires-at="${until}" data-hashcod-pro-expires-at="${until}"><div id="d5CenterEmptyStateMount"></div><script src="/components/center-empty-state.bundle.js"></script></body>`);
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH,args:['--no-sandbox','--disable-dev-shm-usage']});
  const page=await browser.newPage({viewport:{width:1440,height:1000}}),errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  try{
    await page.goto(`http://127.0.0.1:${server.address().port}`);
    await page.getByRole('button',{name:'Hashcod Command',exact:true}).click();
    // Sin bloques fijos: los bloques se abren al recibir código (st-net); Tust apila solo bloques abiertos.
    const command=page.getByRole('combobox',{name:'Escribe un comando de Hashcod'});await command.waitFor();
    assert.equal(await page.getByRole('button',{name:/^Apilar .+ en Tust$/}).count(),0);
    await command.fill('st-net (\nexport default function Demo(){return <p>España 🚀</p>;}\n;\nconst std = @import("std");\npub fn main() void {}\n;\nconst secretUnselected = "never publish this block";\n;\npublic class Main { public static void main(String[] a) {} }\n)');
    await command.press('Control+Enter');await page.getByText('Bloques de minired preparados',{exact:true}).waitFor();
    await page.waitForFunction(()=>document.querySelector('#hatch-modern-zig')?.disabled===false);
    assert.equal(await page.getByRole('button',{name:/^Apilar .+ en Tust$/}).count(),4);
    await page.getByRole('button',{name:'Apilar my-component.tsx en Tust',exact:true}).click();
    await page.getByRole('button',{name:'Apilar main.zig en Tust',exact:true}).click();
    await page.getByRole('button',{name:'Compartir pila',exact:true}).click();
    await page.getByRole('textbox',{name:'Nombre del enlace compartido',exact:true}).fill('tust-demo');
    holdAuth=true;
    await page.getByRole('button',{name:'Crear enlace para compartir Tust',exact:true}).click();
    await page.getByText('Creando enlace de 2 bloques…',{exact:true}).waitFor();
    assert.ok(pendingAuth.length>0);
    assert.equal(submissions.length,0);
    // Simulate a background editor update while the fresh account check is pending.
    await page.locator('#d5HatchCodeInput').fill('export const changedAfterClick = true;');
    holdAuth=false;
    pendingAuth.splice(0).forEach(respond=>respond());
    await page.getByRole('textbox',{name:'Enlace para compartir',exact:true}).waitFor();
    assert.equal(submissions.length,1);
    assert.deepEqual(submissions[0].files.map(f=>f.id),['tsx','zig']);
    assert.ok(submissions[0].files[0].code.includes('España 🚀'));
    assert.ok(!JSON.stringify(submissions[0]).includes('secretUnselected'));
    const viewer=await browser.newPage({viewport:{width:1440,height:1000}});
    await viewer.goto(`http://127.0.0.1:${server.address().port}/tust-demo`);
    await viewer.getByText('Ver los 2 bloques',{exact:false}).click();
    await viewer.locator('.tust-card').first().waitFor({state:'visible'});
    assert.equal(await viewer.locator('.tust-card').count(),2);
    assert.ok((await viewer.locator('.tust-source').first().textContent()).includes('España 🚀'));
    assert.ok(!(await viewer.locator('body').innerText()).includes('secretUnselected'));
    assert.equal(await viewer.locator('script').count(),0);
    if(process.env.TUST_QA_DIR){fs.mkdirSync(process.env.TUST_QA_DIR,{recursive:true});await viewer.screenshot({path:path.join(process.env.TUST_QA_DIR,'tust-expanded.png')});}
    await viewer.setViewportSize({width:390,height:844});
    assert.ok(await viewer.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    await viewer.emulateMedia({reducedMotion:'reduce'});
    assert.equal(await viewer.evaluate(()=>document.getAnimations().filter(a=>a.playState==='running').length),0);
    await viewer.getByText('Volver a apilar',{exact:false}).click();
    await viewer.emulateMedia({media:'print'});
    assert.equal(await viewer.locator('.tust-card').first().isVisible(),true,'Print includes all code even with the stack closed');
    await page.getByRole('button',{name:'Cerrar',exact:true}).click();
    await page.getByRole('button',{name:'Share Main.java',exact:true}).click();
    await page.getByRole('textbox',{name:'Nombre del enlace compartido',exact:true}).fill('legacy-demo');
    await page.getByRole('button',{name:'Crear enlace para compartir',exact:true}).click();
    await page.getByRole('textbox',{name:'Enlace para compartir',exact:true}).waitFor();
    assert.equal(submissions.length,2);
    assert.equal(submissions[1].files,undefined,'Ordinary Share must not publish the selected stack');
    assert.equal(submissions[1].filename,'Main.java');
    assert.ok(!JSON.stringify(submissions[1]).includes('España 🚀'));
    await page.getByRole('button',{name:'Cerrar',exact:true}).click();
    await page.getByRole('button',{name:'Compartir pila',exact:true}).click();
    await page.getByRole('textbox',{name:'Nombre del enlace compartido',exact:true}).fill('account-change');
    await page.getByRole('button',{name:'Crear enlace para compartir Tust',exact:true}).focus();
    owner='87654321-4321-4321-8321-abcdef123456';
    await page.keyboard.press('Enter');
    await page.locator('.hsd-shell--tust [role="alert"]').first().waitFor();
    assert.equal(submissions.length,2,'Changed accounts cannot publish the previous selection');
    await page.getByRole('button',{name:'Cerrar',exact:true}).click();
    await page.getByRole('button',{name:'Close Hatch editor',exact:true}).click();
    await page.getByRole('button',{name:'Hashcod Command',exact:true}).click();
    await page.getByRole('combobox',{name:'Escribe un comando de Hashcod'}).waitFor();
    assert.equal(await page.getByRole('button',{name:'Compartir pila',exact:true}).isEnabled(),false,'Reopening starts an empty selection');
    assert.deepEqual(errors,[]);
    console.log('PASS: toggles on open blocks, exact selection-only snapshot, UTF8, PHP viewer opens all, CSP/no JS, mobile, reduced motion.');
  }finally{await browser.close();await new Promise(resolve=>server.close(resolve));}
})().catch(error=>{console.error(error);process.exitCode=1;});
