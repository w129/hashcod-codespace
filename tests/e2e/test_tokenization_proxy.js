const assert=require('node:assert/strict'),http=require('node:http'),path=require('node:path');
const {spawn,execFileSync}=require('node:child_process');
const root=path.resolve(__dirname,'../..'),phpBin=process.env.PHP_BIN||'php';
(async()=>{
 let periodCalls=0,calls=[],adminTicket='private-test-ticket';const submitBodies=[],linkBodies=[];
 const upstream=http.createServer(async(req,res)=>{
  const chunks=[];for await(const chunk of req)chunks.push(chunk);const body=JSON.parse(Buffer.concat(chunks));calls.push(body);
  const action=new URL(req.url,'http://localhost').searchParams.get('action');
  if(action==='period.free'){periodCalls++;res.end(JSON.stringify({ok:true,token:'admin-service-period',state:'active',expiresAt:Math.floor(Date.now()/1000)+864000}));return;}
  // Accounts send their own period; the admin's actions use the server's technical period, never the browser's.
  assert.equal(body.token,action==='tokenization.submit'?'server-period-token':'admin-service-period');
  if(action==='tokenization.auth'){assert.equal(body.key,'test-admin-key');res.end(JSON.stringify({ok:true,adminTicket,expiresAt:Math.floor(Date.now()/1000)+900}));}
  else if(action==='tokenization.list'){assert.equal(body.adminTicket,adminTicket);res.end('{"ok":true,"requests":[],"hasMore":false}');}
  else if(action==='tokenization.update'){assert.equal(body.adminTicket,adminTicket);assert.equal(body.id,'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa');assert.equal(body.status,'completed');assert.equal(body.expectedStatus,'pending');assert(!('phone' in body));res.end(JSON.stringify({ok:true,request:{id:body.id,status:body.status}}));}
  else if(action==='tokenization.link'){assert.equal(body.adminTicket,adminTicket);linkBodies.push(body);res.end(JSON.stringify({ok:true,request:{id:body.id,constanciaNumber:body.constancia}}));}
  else if(action==='tokenization.submit'){assert.equal(body.code,'chosen-code');assert.equal('privateKey' in body,false);submitBodies.push(body);res.end('{"ok":true,"request":{"id":"fixture","status":"pending","createdAt":"2026-12-18T03:00:00Z","file":{"name":"obra.png","mime":"image/png","size":2048}}}');}
  else {res.statusCode=400;res.end('{"ok":false}');}
 });await new Promise(r=>upstream.listen(0,'127.0.0.1',r));
 const reservation=http.createServer();await new Promise(r=>reservation.listen(0,'127.0.0.1',r));const port=reservation.address().port;await new Promise(r=>reservation.close(r));
 const fixtureUid='12345678-1234-4234-8234-123456789abc';
 const env={...process.env,APP_ENV:'test',L8_ACCESS_GATE_COOKIE_SECRET:'only-a-test-cookie-secret-'.repeat(3),HASHCOD_TOKENIZATION_ALLOW_TEST_HTTP:'1',HASHCOD_TOKENIZATION_FIXTURE_UID:fixtureUid,RENDER:'true',L8_AUTH_PEPPER:'p'.repeat(40),HASHCOD_TOKENIZATION_AREA_KEY:'test-admin-key',HASHCOD_SHARED_CLOUD_URL:`http://127.0.0.1:${upstream.address().port}/functions/v1/hashcod-shared-cloud`};
 // A private constancia register for the link action: one vigente and one revoked constancia.
 const sealDb=path.join(require('node:os').tmpdir(),`tok-link-${process.pid}.sqlite`);env.HASHCOD_SEAL_DB=sealDb;env.HASHCOD_ISSUE_TICKETS_DB=path.join(require('node:os').tmpdir(),`tok-tickets-${process.pid}.sqlite`);
 const row=(n,status)=>`$p->prepare('INSERT INTO constancias (number,year,seq,credential_id,holder_type,holder_name,asset_name,asset_type,version,ai_use,visibility,digest,credential_json,fingerprint,tsa_reply,tsa_gen_time,anchors_json,seal_seed,template_version,ledger_hash,cod,status,created_at) VALUES (?,2026,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)')->execute(['${n}',${n.slice(-2)*1},'urn:x','persona_fisica','Ana','a.pdf','output','1','generated','public','00','{}','00','x','2026-11-05T00:00:00Z','[]','00','t','00','x','${status}',time()]);`;
 execFileSync(phpBin,['-r','require "constancia-lib.php";$p=constanciaDb();'+row('HC-2026-000042','vigente')+row('HC-2026-000043','revocada')],{cwd:root,env});
 const base=`http://127.0.0.1:${port}`;
 const script='$_SERVER["HTTP_HOST"]='+JSON.stringify('127.0.0.1:'+port)+';require "platform-period-lib.php";echo mldsaSeal(["kind"=>"platform-period-v1","host"=>mldsaHost(),"state"=>"active","days"=>10,"expiresAt"=>time()+86400,"proExpiresAt"=>time()+86400,"token"=>"server-period-token"]);';
 const consentScript='$_SERVER["HTTP_HOST"]='+JSON.stringify('127.0.0.1:'+port)+';require "policy-consent-lib.php";echo mldsaSeal(["kind"=>"policy-consent-v1","host"=>mldsaHost(),"version"=>POLICY_CONSENT_VERSION,"receipt"=>"0b9c1f3e-1a2b-4c3d-8e4f-5a6b7c8d9e0f","acceptedAt"=>time()]);';
 const authScript='$_SERVER["HTTP_HOST"]='+JSON.stringify('127.0.0.1:'+port)+';require "platform-auth-lib.php";echo mldsaSeal(["kind"=>"auth-v1","host"=>mldsaHost(),"uid"=>'+JSON.stringify(fixtureUid)+',"email"=>"fixture@example.test","exp"=>time()+3600,"ca"=>time(),"ep"=>0,"guestUntil"=>0]);';
 let cookie='hashcod_platform_period_v1='+execFileSync(phpBin,['-r',script],{cwd:root,env,encoding:'utf8'}).trim()+'; hashcod_policy_consent_v1='+execFileSync(phpBin,['-r',consentScript],{cwd:root,env,encoding:'utf8'}).trim();
 const accountCookie=cookie+'; hashcod_auth_v1='+execFileSync(phpBin,['-r',authScript],{cwd:root,env,encoding:'utf8'}).trim();
 // The requests area exists only in the admin dashboard: auth/list/update/logout need the administrator credential.
 const adminIp='38.196.115.4',adminCookie='__Host-hashcod_admin_ticket='+execFileSync(phpBin,['-r','require "admin-device.php";echo adminIssueTicket('+JSON.stringify(adminIp)+');'],{cwd:root,env,encoding:'utf8'}).trim();
 const admin={'X-L8-Render-CF-IP':adminIp};
 const php=spawn(phpBin,['-S','127.0.0.1:'+port,'-t',root,path.join(root,'router.php')],{cwd:root,env,stdio:'ignore'});
 const post=(body,extra={})=>fetch(base+'/api/hashcod-tokenization',{method:'POST',headers:{Origin:base,'Content-Type':'application/json','X-Requested-With':'XMLHttpRequest',Cookie:cookie,...extra},body:JSON.stringify(body)});
 try {
  for(let i=0;i<50;i++){try{if((await fetch(base+'/api/hashcod-tokenization')).status===403)break;}catch{}await new Promise(r=>setTimeout(r,100));}
  const noPeriod=await post({action:'submit'},{Cookie:''});assert.equal(noPeriod.status,403);assert.equal(calls.length,0);
  for(const extra of [{Origin:'https://evil.test'},{'X-Requested-With':''},{'Sec-Fetch-Site':'cross-site'}])assert.equal((await post({action:'submit'},extra)).status,403);
  assert.equal((await post({action:'list',adminTicket:'spoofed'})).status,403);assert.equal(calls.length,0);
  assert.equal((await post({action:'update',id:'fixture',status:'completed',adminTicket:'spoofed'})).status,403);assert.equal(calls.length,0);
  const anonymous=await post({action:'submit',token:'spoofed',id:'fv_testfile123',code:'chosen-code',phone:'+1 809 555 1234',email:'fixture@example.test'});assert.equal(anonymous.status,401);assert.equal(calls.length,0,'a submit without an account never reaches the worker');
  const signedIn={Cookie:accountCookie};
  const submit=await post({action:'submit',token:'spoofed',id:'fv_testfile123',code:'chosen-code',phone:'+1 809 555 1234',email:'fixture@example.test',privateKey:'tokenization-fixture-key'},signedIn);assert.equal(submit.status,200);const submitted=await submit.json();assert(submitted.ok);
  // The server issues the sealed Issue ticket in the same request (issue-ticket-submit.php), from the ledger's file data.
  assert.match(submitted.ticket?.number||'',/^TK-[0-9A-F]{5}-[0-9A-F]{5}$/,'submit issues an Issue ticket');
  const withAi=await post({action:'submit',id:'fv_testfile123',code:'chosen-code',phone:'+1 809 555 1234',email:'fixture@example.test',privateKey:'tokenization-fixture-key',aiProvenance:{aiUse:'generated',generator:'Modelo X',promptSha512:'a'.repeat(128),extra:'dropped'}},signedIn);assert.equal(withAi.status,200);
  assert.deepEqual(submitBodies.at(-1).aiProvenance,{aiUse:'generated',generator:'Modelo X',promptSha512:'a'.repeat(128)},'only the known provenance keys are forwarded');
  await post({action:'submit',id:'fv_testfile123',code:'chosen-code',phone:'+1 809 555 1234',email:'fixture@example.test',privateKey:'tokenization-fixture-key',aiProvenance:{aiUse:'generated',generator:'x'.repeat(3000)}},signedIn);
  assert(!('aiProvenance' in submitBodies.at(-1)),'an oversized provenance object is not forwarded');
  calls.length-=2; // the two provenance submits above are not part of the call counts checked below
  for(const action of ['open','auth','list','update','logout']){const r=await post({action,key:'test-admin-key'});assert.equal(r.status,403,'an account without the admin credential cannot open the requests area: '+action);assert.equal((await r.json()).code,'admin_required');}
  assert.equal((await post({action:'auth',key:'test-admin-key'},{Cookie:cookie+'; '+adminCookie})).status,403,'the admin ticket alone, from another network, is not enough');
  assert.equal(calls.length,1,'refused admin actions never reached the worker');
  cookie+='; '+adminCookie;
  const auth=await post({action:'auth',key:'test-admin-key'},admin);assert.equal(auth.status,200);assert(!(await auth.text()).includes(adminTicket));const setCookie=auth.headers.get('set-cookie');assert.match(setCookie,/HttpOnly/);assert.match(setCookie,/SameSite=Strict/);cookie+='; '+setCookie.split(';')[0];
  assert.equal((await post({action:'list',adminTicket:'spoofed',token:'spoofed'})).status,403,'the area cookie without the admin network is refused');assert.equal((await post({action:'list',adminTicket:'spoofed',token:'spoofed'},admin)).status,200);
  assert.equal((await post({action:'update',id:'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',status:'completed',expectedStatus:'pending',adminTicket:'spoofed',token:'spoofed',phone:'must-not-forward'},admin)).status,200);
  // link: admin only, and only constancias that exist and are vigente in this issuer's register reach the Edge
  const link={action:'link',id:'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'};
  assert.equal((await post({...link,constancia:'HC-2026-000042'})).status,403,'link without the admin network is refused');
  assert.equal((await post({...link,constancia:'HC-2026-999999'},admin)).status,404,'an unknown constancia is not linked');
  assert.equal((await post({...link,constancia:'HC-2026-000043'},admin)).status,404,'a revoked constancia is not linked');
  assert.equal((await post({...link,constancia:'<script>'},admin)).status,400);
  assert.equal(linkBodies.length,0,'refused links never reached the Edge');
  const linked=await post({...link,constancia:'HC-2026-000042'},admin);assert.equal(linked.status,200);
  assert.deepEqual([linkBodies[0].id,linkBodies[0].constancia],['aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa','HC-2026-000042']);
  calls.length-=1; // the forwarded link is not part of the call counts checked below
  assert.equal((await post({action:'logout'},admin)).status,200);
  // Nothing to type for the administrator: `open` unlocks the area with HASHCOD_TOKENIZATION_AREA_KEY from the server env.
  const bare=cookie.replace(/; hashcod_tokenization_admin_v1=[^;]*/,'');
  assert.equal((await post({action:'open'},{Cookie:bare})).status,403,'open is admin-only');
  const opened=await post({action:'open'},{...admin,Cookie:bare});const openedText=await opened.text();
  assert.equal(opened.status,200);assert.equal(JSON.parse(openedText).open,true);assert(!openedText.includes(adminTicket),'ticket never reaches the browser');
  assert.equal(calls.at(-1).key,'test-admin-key','the server used its own area key');assert.match(opened.headers.get('set-cookie')||'',/hashcod_tokenization_admin_v1=.*HttpOnly/);
  // The admin dashboard has no platform period: still no "Inicia la sesión" — the server's own period is used.
  const noPeriod2=await post({action:'open'},{...admin,Cookie:adminCookie});assert.equal(noPeriod2.status,200,'admin without a platform period is not asked to sign in');assert.equal((await noPeriod2.json()).open,true);
  assert.equal(periodCalls,1,'one technical period, created once and reused');
  const reopened=await post({action:'open'},{...admin,Cookie:bare+'; '+opened.headers.get('set-cookie').split(';')[0]});assert.equal((await reopened.json()).open,true);assert.equal(calls.at(-1).key,'test-admin-key');
  assert.equal((await fetch(base+'/hashcod-tokenization.php',{method:'POST',headers:{Origin:base,'X-Requested-With':'XMLHttpRequest','Content-Type':'application/json'},body:'{"action":"submit"}'})).status,403);
  console.log('Tokenization facade: actual Requests process, period, CSRF, private cookie and browser identity/ticket spoof protection OK');
 } finally {php.kill();await new Promise(r=>upstream.close(r));}
})().catch(e=>{console.error(e);process.exitCode=1});
