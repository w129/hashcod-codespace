const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const { JSDOM } = require('jsdom');
const wait = () => new Promise(resolve => setTimeout(resolve, 20));
async function until(check) { for (let n = 0; n < 150; n++) { if (check()) return; await wait(); } throw Error('Tokenization UI timeout'); }
async function scenario(origin) {
 const dom = new JSDOM('<body><main><div id="d5CenterEmptyStateMount"></div></main><footer></footer></body>', { url:origin, runScripts:'dangerously', pretendToBeVisual:true });
 dom.window.TextEncoder = TextEncoder; dom.window.TextDecoder = TextDecoder;   // browsers have them; jsdom does not
 if (!dom.window.Blob.prototype.text) dom.window.Blob.prototype.text = function () { return new Promise((resolve, reject) => { const reader = new dom.window.FileReader(); reader.onload = () => resolve(String(reader.result)); reader.onerror = () => reject(reader.error); reader.readAsText(this); }); };
 const w=dom.window;w.scrollTo=()=>{};w.matchMedia=()=>({matches:true,addEventListener(){},removeEventListener(){}});w.ResizeObserver=class{observe(){}unobserve(){}disconnect(){}};
 const now=Math.floor(Date.now()/1000);Object.assign(w.document.body.dataset,{hashcodPeriodDays:'10',hashcodPeriodExpiresAt:String(now+864000),hashcodPeriodNow:String(now)});
 const file={id:'fv_testfile123',name:'<img src=x onerror=alert(1)>.pdf',size:4,type:'application/pdf',totpProtected:true,priceUsdCents:1234};
 let loggedIn=false, failSave=true, saves=0, calls=[], status='pending', failUpdate=false;
 w.fetch=async(url,options={})=>{
  if(url==='/api/platform-period')return Response.json({ok:true,state:'active',subscription:{tier:'pro',expiresAt:now+864000},days:10,expiresAt:now+864000,serverNow:now});
  if(url.includes('?action=list'))return Response.json({ok:true,files:[file]});
  if(url==='/api/admin/uploaded-files')return Response.json({ok:true,canOpen:true,files:[{id:'fv_testfile123',name:'informe-subido.pdf',type:'application/pdf',size:4,uploadedAt:new Date().toISOString(),viewer:'pdf'}]});
  if(!options.body)return Response.json({ok:false,error:'Not in this test.'},{status:404});
  const body=JSON.parse(options.body);calls.push(body);
  assert.equal(options.credentials,'same-origin');assert.equal(options.headers['X-Requested-With'],'XMLHttpRequest');
  if(body.action==='submit') {
   saves++;if(failSave)return Response.json({ok:false,error:'No se pudo guardar.'},{status:503});
   assert.equal(body.code,'chosen-code');assert.deepEqual(body.privateKey,{alg:'test'});assert.equal(body.email,undefined);assert.equal(body.phone,undefined);return Response.json({ok:true,request:{id:'abcdef12-fixture',status:'pending'}});
  }
  if(body.action==='open')return Response.json({ok:true,open:false,code:'area_key_missing',reason:'Agrega la clave del área en Railway.'});
  if(body.action==='auth'){if(body.key!=='test-admin-key')return Response.json({ok:false,error:'Clave incorrecta.'},{status:403});loggedIn=true;return Response.json({ok:true,expiresAt:now+900});}
  if(body.action==='logout'){loggedIn=false;return Response.json({ok:true});}
  if(body.action==='list'){assert(loggedIn,'Private list fetched without key');return Response.json({ok:true,hasMore:false,requests:[{...file,id:'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',status,fileId:file.id,mime:file.type,phone:'+1 809 555 1234',email:'fixture@example.test',createdAt:new Date().toISOString(),fileAvailable:true}]});}
  if(body.action==='update'){assert(loggedIn);assert.equal(body.expectedStatus,status);if(failUpdate)return Response.json({ok:false,error:'No se pudo guardar el estado.'},{status:503});status=body.status;return Response.json({ok:true,request:{id:body.id,status}});}
  throw Error('Unexpected route');
 };
 const set=async(id,value)=>{const input=w.document.getElementById(id);Object.getOwnPropertyDescriptor(w.HTMLInputElement.prototype,'value').set.call(input,value);input.dispatchEvent(new w.Event('input',{bubbles:true}));await wait();};
 const submit=()=>w.document.querySelector('#d5TokenizationTool form').dispatchEvent(new w.Event('submit',{bubbles:true,cancelable:true}));
 const button=text=>Array.from(w.document.querySelectorAll('#d5TokenizationTool button, .hadm-tokenization button')).find(n=>n.textContent.trim()===text);
 try {
  w.eval(fs.readFileSync(path.resolve(__dirname,'../../center-empty-state-build/dist/center-empty-state.iife.js'),'utf8'));
  await until(()=>w.document.querySelector('#d5ExpandingAction1'));
  w.document.querySelector('#d5ExpandingAction1').click();await until(()=>w.document.querySelector('[data-htk-file-id]'));
  assert.equal(w.document.querySelector('main').inert,true);assert(!w.document.querySelector('#d5TokenizationTool img'),'Filename caused HTML injection');
  w.document.querySelector('.htk-send').click();await until(()=>w.document.querySelector('#htk-dni'));
  assert.equal(w.document.activeElement.id,'htk-dni');
  const dni=new w.File([JSON.stringify({alg:'test'})],'account.dni',{type:'application/json'});
  const dniInput=w.document.getElementById('htk-dni');Object.defineProperty(dniInput,'files',{configurable:true,value:{0:dni,length:1,item:()=>dni}});dniInput.dispatchEvent(new w.Event('change',{bubbles:true}));await wait();
  await set('htk-code','chosen-code');submit();submit();
  await until(()=>w.document.querySelector('.htk-error'));assert.equal(saves,1,'Double submission was not prevented');assert(w.document.querySelector('#htk-code'),'Failure discarded form');
  failSave=false;submit();await until(()=>w.document.querySelector('.htk-notice'));assert(w.document.querySelector('.htk-send').disabled);assert(!w.document.querySelector('#htk-code'));
  // Accounts only send requests: no way into the private requests area from the platform.
  assert(!Array.from(w.document.querySelectorAll('#d5TokenizationTool button')).some(n=>n.textContent.includes('Área de solicitudes')),'requests area offered to an account');
  assert(!w.document.querySelector('#htk-admin-key'));
  w.document.querySelector('[aria-label="Cerrar tokenización"]').click();await until(()=>!w.document.querySelector('#d5TokenizationTool'));assert.equal(w.document.querySelector('main').inert,undefined);
  // The area lives only in the admin dashboard: Negocio > Solicitudes de tokenización, inline (no modal, no inert page).
  w.history.replaceState(null,'','#solicitudes-tokenizacion');const adminRoot=w.document.createElement('div');adminRoot.id='hashcodAdminRoot';w.document.body.append(adminRoot);
  w.eval(fs.readFileSync(path.resolve(__dirname,'../../components/admin-dashboard.bundle.js'),'utf8'));
  // Not locked: the uploaded files are listed right away; without the area key in Railway the requests table explains it.
  await until(()=>w.document.querySelector('.hadm-tok-docs')?.textContent.includes('informe-subido.pdf'));
  await until(()=>button('Usar la clave una vez'));assert(!w.document.querySelector('#htk-admin-key'),'no key screen in the way');assert(!w.document.querySelector('.hadm-tokenization .htk-error'),'no sign-in error in the admin');assert(w.document.querySelector('.hadm-tokenization').textContent.includes('Railway'));
  assert(!w.document.querySelector('.htk-backdrop'));assert(!w.document.querySelector('[aria-label="Cerrar tokenización"]'));
  button('Usar la clave una vez').click();await until(()=>w.document.querySelector('#htk-admin-key'));await set('htk-admin-key','wrong');submit();await until(()=>w.document.querySelector('.htk-error'));
  assert.equal(calls.filter(c=>c.action==='list').length,0);await set('htk-admin-key','test-admin-key');submit();await until(()=>w.document.querySelector('.htk-req-list'));
  assert(w.document.querySelector('.htk-req-list').textContent.includes('fixture@example.test'));assert(!w.document.querySelector('#d5TokenizationTool img'));assert(!w.document.querySelector('#htk-admin-key'));
  const change=async value=>{const input=w.document.querySelector('.htk-status-select');input.value=value;input.dispatchEvent(new w.Event('change',{bubbles:true}));await wait();await until(()=>!w.document.querySelector('.htk-status-select').disabled);};
  assert.equal(w.document.querySelectorAll('.htk-status-select option:not(:disabled)').length,5);
  assert.equal(w.document.querySelectorAll('.htk-status-select option:disabled').length,3);
  for(const value of ['in_progress','delayed','awaiting_payment','completed']){await change(value);assert.equal(w.document.querySelector('.htk-status-select').value,value);}
  button('Actualizar').click();await wait();await until(()=>!button('Actualizar').disabled);assert.equal(w.document.querySelector('.htk-status-select').value,'completed');
  failUpdate=true;await change('pending');assert.equal(w.document.querySelector('.htk-status-select').value,'completed');assert(w.document.querySelector('.htk-error'));failUpdate=false;
  console.log(`Tokenization UI ${origin}: account file selection, xu.dni, failures, duplicate guard, XSS and focus; admin-only area open without lock, uploaded files listed, key fallback and states OK`);
 } finally {dom.window.close();}
}
(async()=>{await scenario('https://hashcodcodespace.dev');await scenario('http://127.0.0.1:8000')})().catch(e=>{console.error(e);process.exitCode=1});
