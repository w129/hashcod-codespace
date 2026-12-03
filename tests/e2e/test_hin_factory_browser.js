'use strict';

const assert=require('node:assert/strict');
const {chromium}=require('playwright');
const {execFileSync}=require('node:child_process');
const path=require('node:path');
const {readFile}=require('node:fs/promises');

const target=process.env.HASHCOD_FIRST_SCREEN_URL||'http://127.0.0.1:8097/';

(async()=>{
  const browser=await chromium.launch({headless:true});
  const page=await browser.newPage({viewport:{width:1440,height:900}});
  const localUrl=new URL(target);
  if(['127.0.0.1','localhost'].includes(localUrl.hostname)){
    const expiry=Math.floor(Date.now()/1000)+86400;
    const payload={kind:'platform-period-v1',host:localUrl.host,state:'active',subscription:{tier:'pro',expiresAt:Math.floor(Date.now()/1000)+864000},days:10,expiresAt:expiry,proExpiresAt:expiry,token:'hin-factory-test-period'};
    const cookie=execFileSync(process.env.PHP_BIN||'php',['-r',"require 'mldsa-access.php'; echo mldsaSeal(json_decode($argv[1],true));",JSON.stringify(payload)],{cwd:path.resolve(__dirname,'../..'),encoding:'utf8'}).trim();
    await page.context().addCookies([{name:'hashcod_platform_period_v1',value:cookie,url:localUrl.origin,httpOnly:true,sameSite:'Strict'}]);
    const consentPayload={kind:'policy-consent-v1',host:localUrl.host,version:'2026.12.03-1',receipt:'0b9c1f3e-1a2b-4c3d-8e4f-5a6b7c8d9e0f',acceptedAt:Math.floor(Date.now()/1000)};
    const consentCookie=execFileSync(process.env.PHP_BIN||'php',['-r',"require 'mldsa-access.php'; echo mldsaSeal(json_decode($argv[1],true));",JSON.stringify(consentPayload)],{cwd:path.resolve(__dirname,'../..'),encoding:'utf8'}).trim();
    await page.context().addCookies([{name:'hashcod_policy_consent_v1',value:consentCookie,url:localUrl.origin,httpOnly:true,sameSite:'Strict'}]);
    await page.route('**/api/platform-period',route=>route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({ok:true,state:'active',subscription:{tier:'pro',expiresAt:Math.floor(Date.now()/1000)+864000},days:10,expiresAt:expiry,serverNow:Math.floor(Date.now()/1000)})}));
    await page.route('**/api/hashcod-shared-*',route=>route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({ok:true,files:[],state:{},text:'',updatedAt:0})}));
  }
  const componentErrors=[];
  page.on('pageerror',error=>componentErrors.push('pageerror: '+error.message));
  page.on('console',msg=>{
    if(msg.type()==='error'&&/hin|hhf|hfc|react|referenceerror|typeerror/i.test(msg.text())){
      componentErrors.push('console.error: '+msg.text());
    }
  });

  await page.goto(target,{waitUntil:'domcontentloaded'});
  await page.waitForSelector('#d5PdfExtractTrigger',{timeout:20000});
  await page.waitForSelector('#d5HinFactoryTrigger',{timeout:20000});

  const pos=await page.evaluate(()=>{
    const pdf=document.getElementById('d5PdfExtractTrigger').getBoundingClientRect();
    const hin=document.getElementById('d5HinFactoryTrigger').getBoundingClientRect();
    return {pdfRight:pdf.right,hinLeft:hin.left};
  });
  assert(pos.hinLeft>=pos.pdfRight,'HIN factory button must sit to the right of the PDF-extract button');

  await page.click('#d5HinFactoryTrigger');

  // Entry gate (hin-factory-gate-lib.php): the Factory must stay locked behind a rotating code derived
  // from a real ML-DSA-87 signature until the correct one is typed in -- no #d5HinFactoryTool before that.
  await page.waitForSelector('.hhf-gate',{timeout:10000});
  assert(await page.$('#d5HinFactoryTool')===null,'the Factory tool is NOT rendered while the gate is locked');

  await page.fill('.hhf-gate-input','0000-0000');
  await page.click('.hhf-gate-submit');
  await page.waitForSelector('.hhf-gate-error',{timeout:10000});
  assert(await page.$('#d5HinFactoryTool')===null,'a wrong code does not unlock the Factory');

  const realCode=execFileSync(process.env.PHP_BIN||'php',['-r',"require 'hin-factory-gate-lib.php'; echo hinGateCurrent()['code'];"],{cwd:path.resolve(__dirname,'../..'),encoding:'utf8'}).trim();
  await page.fill('.hhf-gate-input',realCode.replace('-',''));
  await page.click('.hhf-gate-submit');
  // The success checkmark (.hhf-gate-ok) is a ~450ms transient animation state between the correct code
  // being accepted and the gate unmounting in favor of the real tool -- too narrow a window to assert on
  // reliably in a browser test, so only the stable end state (the tool itself appearing) is checked here.
  await page.waitForSelector('#d5HinFactoryTool',{timeout:10000});
  assert(await page.$('.hhf-gate')===null,'the gate is gone once the Factory tool is showing');

  const stepCard=label=>`.hfc-node:has(.hfc-pill:has-text("${label}")) .hhf-stepcard`;

  // Dragging the empty canvas background (not a node) must pan the view, so content below the
  // fold (e.g. the later steps) is reachable with the mouse, not only via the scrollbar.
  const wrapBox=await page.$eval('.hhf-canvas-wrap',el=>{const r=el.getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+16};});
  await page.mouse.move(wrapBox.x,wrapBox.y);
  await page.mouse.down();
  await page.mouse.move(wrapBox.x,wrapBox.y-300,{steps:10});
  await page.mouse.up();
  const scrolled=await page.$eval('.hhf-canvas-wrap',el=>el.scrollTop);
  assert(scrolled>0,'dragging the canvas background must pan (scroll) the view');
  await page.$eval('.hhf-canvas-wrap',el=>{el.scrollTop=0;el.scrollLeft=0;});

  // Default state: mrn=9 -> 2*9-5=13 regions, shown in the Generar step body.
  await page.click(stepCard('Generar'));
  assert((await page.textContent('.hhf')).includes('13 regiones'),'default mrn=9 must render 13 regions (2*mrn-5)');

  // Drive the mrn slider down to 5 (regions should become 2*5-5=5) and confirm the card/JSON react live.
  // Real key presses (not a scripted .value set) so React's controlled-input onChange actually fires.
  const mrnSlider=page.locator(`${stepCard('Configurar')} input[type=range]`).first();
  await mrnSlider.focus();
  for(let i=0;i<4;i++)await mrnSlider.press('ArrowLeft');
  await page.click(stepCard('Generar'));
  assert((await page.textContent('.hhf')).includes('5 regiones'),'mrn=5 must update the region count live (2*mrn-5)');

  await page.click(stepCard('Tarjeta'));
  const cardText=await page.textContent('.hhf-card');
  assert(cardText.includes('HIN 5mrn'),'card preview reflects the live mrn value');
  assert(await page.$('svg.hhf-card-logo, .hhf-card-logo svg'),'card shows the real Hashcod logo mark');

  await page.click(stepCard('Publicar'));

  // The single export: one signed .zip (card.svg + hin-package.json) replacing the old separate
  // .hin.json / C header / TensorFlow.js / PyTorch / ONNX / TensorFlow Lite buttons.
  const [pkgDownload]=await Promise.all([
    page.waitForEvent('download',{timeout:15000}),
    page.click('.hhf-export-package-btn'),
  ]);
  assert.match(pkgDownload.suggestedFilename(),/^HIN-5mrn-.*-package\.zip$/,'package export filename encodes the live network parameters');
  const pkgPath=await pkgDownload.path();
  const pkgBuf=await readFile(pkgPath);
  assert(pkgBuf.length>100,'package zip is a non-trivial file');
  assert.equal(pkgBuf.slice(0,2).toString('latin1'),'PK','downloaded file is a real zip (PK signature)');

  // Real ML-DSA-87 (Dilithium-5) signing: sign the card, then download it as a standalone SVG with an
  // embedded QR whose target (activate-card) re-verifies the signature and activates the card server-side.
  await page.click('.hhf-sign-btn');
  await page.waitForSelector('.hhf-sign-ok',{timeout:20000});
  const [signedDownload]=await Promise.all([
    page.waitForEvent('download',{timeout:10000}),
    page.click('.hhf-download-signed'),
  ]);
  assert.match(signedDownload.suggestedFilename(),/^HIN-5mrn-.*-signed\.svg$/,'signed card downloads as SVG with the live network parameters');
  const signedPath=await signedDownload.path();
  const svgText=await readFile(signedPath,'utf8');
  assert(svgText.includes('<svg'),'downloaded file is a real SVG document');
  assert(svgText.includes('ML-DSA-87'),'card discloses the signing algorithm (ML-DSA-87 / Dilithium-5)');
  assert(/<rect[^>]*fill="#000000"/.test(svgText),'card embeds a real QR code (black modules), not a placeholder');
  const activateUrlMatch=svgText.match(/HIN \d+mrn/);
  assert(activateUrlMatch,'card shows the HIN name derived from the signed package');

  // Scanning the QR means a GET on its target URL (the card's SVG carries the full id, not a truncated
  // one); drive that request directly and confirm the platform re-verifies and activates the card.
  const fullIdMatch=svgText.match(/id ([a-f0-9]{24})/);
  assert(fullIdMatch,'the downloaded card carries its full signed id');
  const activation=await page.evaluate(async id=>{
    const res=await fetch(`/api/hin/activate-card?id=${id}`,{credentials:'same-origin'});
    return {status:res.status,body:await res.json()};
  },fullIdMatch[1]);
  assert.equal(activation.status,200,'activate-card accepts the real signed card');
  assert.equal(activation.body.ok,true,'scanning the QR target activates the card');
  assert.equal(activation.body.status,'active','the card is marked active after the scan');
  assert.equal(activation.body.network.mrn,5,'the activated network matches the signed mrn');

  // OBD / OBS learning-technique selector (Entrenar step): real server-side SGD training then real
  // second-order pruning, not a client-side simulation. Confirm the segmented control, the conditional
  // sparsity slider, and the results panel all reflect genuine before/after loss values.
  await page.click(stepCard('Entrenar'));
  await page.waitForSelector('.hhf-obs-panel',{timeout:5000});
  assert(await page.$('.hhf-obs-sparsity')===null,'sparsity slider is hidden while technique=Ninguna');

  await page.click('.hhf-seg-btn:has-text("OBS")');
  await page.waitForSelector('.hhf-obs-sparsity',{timeout:5000});
  assert(await page.locator('.hhf-seg-btn:has-text("OBS")').evaluate(el=>el.classList.contains('is-active')),'OBS segment becomes active on click');

  const [trainStatus,trainBody]=await Promise.all([
    page.waitForResponse(r=>r.url().includes('/api/hin/train')&&r.request().method()==='POST').then(r=>[r.status(),r]),
    page.click('.hhf-train-btn'),
  ]).then(([[status,r]])=>Promise.all([status,r.json()]));
  assert.equal(trainStatus,200,'POST /api/hin/train succeeds for the live network');
  assert.equal(trainBody.ok,true,'train+prune API reports success');
  assert.equal(trainBody.technique,'obs','API echoes the selected technique (OBS)');
  assert(trainBody.removedCount>0,'OBS actually removed parameters at the chosen sparsity');

  await page.waitForSelector('.hhf-obs-result',{timeout:15000});
  const uiResult=await page.evaluate(()=>({
    statNum:document.querySelector('.hhf-obs-stat-num')?.textContent,
    pillVals:Array.from(document.querySelectorAll('.hhf-loss-pill-val')).map(e=>e.textContent),
    removedText:document.querySelector('.hhf-obs-removed')?.textContent||'',
  }));
  assert.equal(Number(uiResult.statNum),trainBody.paramCount-trainBody.removedCount,'displayed active-parameter count matches the API response');
  assert.equal(uiResult.pillVals.length,3,'three loss pills are shown (inicial / entrenada / podada) once pruning ran');
  assert.equal(uiResult.pillVals[0],trainBody.lossBefore.toFixed(3),'displayed initial loss matches the real API value');
  assert.equal(uiResult.pillVals[1],trainBody.lossTrained.toFixed(3),'displayed trained loss matches the real API value');
  assert.equal(uiResult.pillVals[2],trainBody.lossPruned.toFixed(3),'displayed pruned loss matches the real API value');
  assert(uiResult.removedText.includes('OBS'),'removed-parameter line names the technique used');
  for(const label of trainBody.removedLabels) assert(uiResult.removedText.includes(label),`removed-parameter line lists ${label}`);
  assert(trainBody.state&&Array.isArray(trainBody.state.v)&&trainBody.state.v.length===trainBody.regions,'train API returns the real post-training/pruning state (w, v, b), not just loss numbers');

  // Exporting the package now (after training) must carry those REAL trained weights through, not the
  // untrained default -- confirming the fix for the "package always ships w=1/v=0.1/b=0, which can never
  // output p<0.5" bug: the Publicar step's export now sends trainResult.state in the POST body.
  await page.click(stepCard('Publicar'));
  const [pkgReq,pkgDownload2]=await Promise.all([
    page.waitForRequest(r=>r.url().includes('/api/hin/export-package')&&r.method()==='POST'),
    page.waitForEvent('download',{timeout:15000}),
    page.click('.hhf-export-package-btn'),
  ]);
  const pkgReqBody=JSON.parse(pkgReq.postData());
  assert(pkgReqBody.state&&Array.isArray(pkgReqBody.state.v),'the export-package request carries the trained state in its body');
  assert.deepEqual(pkgReqBody.state.v,trainBody.state.v,'the exported state.v matches exactly what training/pruning produced');
  const pkgPath2=await pkgDownload2.path();
  const pkgBuf2=await readFile(pkgPath2);
  assert.equal(pkgBuf2.slice(0,2).toString('latin1'),'PK','the trained-state package export is also a real zip');

  // Switching technique/mrn/steps invalidates a stale result until the next real train+prune call.
  await page.click('.hhf-seg-btn:has-text("OBD")');
  await page.waitForSelector('.hhf-obs-result',{state:'detached',timeout:5000});

  await page.click('.htk-icon-button[aria-label="Cerrar"]');
  await page.waitForSelector('#d5HinFactoryTool',{state:'detached',timeout:5000});

  assert.equal(componentErrors.length,0,'no console/page errors: '+componentErrors.join(' | '));
  console.log('HIN factory tool: OK');
  await browser.close();
})().catch(e=>{console.error(e);process.exit(1)});
