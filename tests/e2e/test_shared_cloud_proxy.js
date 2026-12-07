const assert = require('node:assert/strict');
const http = require('node:http');
const { spawn, execFileSync } = require('node:child_process');
const path = require('node:path');

// Exercise the real PHP facade. The upstream is isolated: this test never
// reads or changes a production file and needs no provider credentials.
async function main() {
  const jsonFile = Buffer.from('{ "preserve": true, "unicode": "ñ" }\r\n');
  const textFile = Buffer.from('[this is plain text, not JSON]\n');
  let upstreamCalls = 0;
  let period = { ok: true, token: '12345678-1234-1234-1234-123456789abc.' + 'a'.repeat(64), state: 'choose', days: null, expiresAt: null, serverNow: Math.floor(Date.now()/1000), subscription: { tier: 'free' } };   // the real ledger always reports the subscription
  const upstream = http.createServer(async (req, res) => {
    upstreamCalls++;
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = JSON.parse(Buffer.concat(chunks).toString() || '{}');
    const action = new URL(req.url, 'http://localhost').searchParams.get('action');
    if (action==='policy.consent') {
      assert.deepEqual(Object.keys(body).sort(),['agent','client','host','version']);
      assert(/^[a-f0-9]{64}$/.test(body.client),'only a salted client hash may reach the evidence ledger');
      res.setHeader('Content-Type','application/json');res.end(JSON.stringify({ok:true,receipt:'0b9c1f3e-1a2b-4c3d-8e4f-5a6b7c8d9e0f',acceptedAt:Math.floor(Date.now()/1000),version:body.version}));return;
    }
    if (action==='subscription.redeem') {
      assert.deepEqual(Object.keys(body).sort(),['code','token']); assert.equal(body.token,period.token);
      res.setHeader('Content-Type','application/json');
      if (body.code!=='654321') { res.statusCode=403; res.end(JSON.stringify({ok:false,error:'Código incorrecto.'})); return; }
      period={...period,subscription:{tier:'pro',expiresAt:Math.floor(Date.now()/1000)+2592000}};res.end(JSON.stringify({ok:true,subscription:period.subscription}));return;
    }
    if (action.startsWith('period.')) {
      if (action === 'period.free') {
        assert.equal(body.token, period.token, 'Free entry must keep cookie identity');
        assert.deepEqual(Object.keys(body), ['token'], 'Checkout data must not reach the session ledger');
        if (period.state !== 'active') period = {...period, state:'active', days:10, expiresAt:Math.floor(Date.now()/1000)+864000};
      }
      if (action === 'period.accept') {
        assert.equal(body.token, period.token, 'browser-supplied identity must be ignored');
        if (period.state === 'expired' && body.code !== 'test-renewal-key') {
          res.writeHead(403, { 'Content-Type': 'application/json' }); res.end('{"ok":false,"error":"Clave de renovación incorrecta."}'); return;
        }
        period = {...period, state:'active', days:body.days, expiresAt:Math.floor(Date.now()/1000)+body.days*86400};
      }
      res.setHeader('Content-Type','application/json');res.end(JSON.stringify(period));return;
    }
    if (action.startsWith('review.')) {          // public review link: no period identity is attached
      assert.equal(body.token, '', 'no platform identity on a public review request'); assert(Object.keys(body).every(k => ['token', 'review', 'author', 'node', 'page', 'parent', 'body'].includes(k)), 'only known review fields: ' + Object.keys(body));
      res.setHeader('Content-Type', 'application/json'); if (body.review === 'B'.repeat(43)) { res.statusCode = 404; res.end(JSON.stringify({ ok: false, error: 'Enlace no válido o caducado.' })); return; } res.end(JSON.stringify({ ok: true, action, review: body.review })); return;
    }
    if (action.startsWith('builder.')) {
      assert.equal(body.token, period.token, 'the HttpOnly identity is added by PHP'); res.setHeader('Content-Type', 'application/json');
      if (action === 'builder.save' && body.revision === 3) { res.statusCode = 402; res.end(JSON.stringify({ ok: false, error: 'Almacenamiento agotado.', code: 'storage_quota', storage: { allowed: 10, used: 10, requested: 1 } })); return; }
      assert(Object.keys(body).every(k => ['token', 'id', 'revision', 'version', 'data', 'cid', 'sid', 'parent', 'node', 'page', 'body', 'label', 'days', 'canComment', 'done'].includes(k)), 'only known builder fields are forwarded: ' + Object.keys(body)); res.end(JSON.stringify({ ok: true, sites: [], action })); return;
    }
    if (action==='storage.status') { res.setHeader('Content-Type','application/json'); res.end(JSON.stringify({ok:true,included:10485760,extra:0,allowed:10485760,used:10485760,remaining:0,locked:true})); return; }
    if (action==='storage.unlock') {
      assert.deepEqual(Object.keys(body).sort(),['biscuit','token'],'only the Biscuit and the HttpOnly identity may reach the quota ledger'); assert.equal(body.token,period.token);
      res.setHeader('Content-Type','application/json');
      if (body.biscuit!=='B'.repeat(60)) { res.statusCode=403; res.end(JSON.stringify({ok:false,error:'Token Biscuit no válido.'})); return; }
      res.end(JSON.stringify({ok:true,unlocked:26214400,allowed:36700160,used:10485760,remaining:26214400,locked:false})); return;
    }
    if (action==='files.prepare') { res.writeHead(402,{'Content-Type':'application/json'}); res.end(JSON.stringify({ok:false,error:'Tu almacenamiento en la nube está agotado.',code:'storage_quota',storage:{allowed:10485760,used:10485760,requested:1}})); return; }
    if (action === 'files.download') {
      if (body.code !== 'chosen-code') {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end('{"ok":false,"error":"Incorrect code."}');
      } else {
        res.writeHead(200, { 'Content-Type': body.id === 'json' ? 'application/json' : 'text/plain' });
        res.end(body.id === 'json' ? jsonFile : textFile);
      }
    } else {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end('{"ok":true,"files":[]}');
    }
  });
  await new Promise(resolve => upstream.listen(0, '127.0.0.1', resolve));
  const reservation = http.createServer();
  await new Promise(resolve => reservation.listen(0, '127.0.0.1', resolve));
  const port = reservation.address().port;
  await new Promise(resolve => reservation.close(resolve));
  const root = path.resolve(__dirname, '../..');
  const php = spawn('php', ['-S', `127.0.0.1:${port}`, '-t', root, path.join(root, 'router.php')], {
    cwd: root, env: { ...process.env, HASHCOD_SHARED_CLOUD_URL: `http://127.0.0.1:${upstream.address().port}` }, stdio: 'ignore',
  });
  let spawnError;
  php.on('error', error => { spawnError = error; });
  const base = `http://127.0.0.1:${port}`;
  const url = base + '/api/hashcod-shared-files?action=download';
  let cookie = '';
  const headers = { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest', Origin: base };
  const post = (body, requestHeaders = headers) => fetch(url, { method: 'POST', headers: { ...requestHeaders, Cookie: cookie }, body: JSON.stringify(body) });
  try {
    let ready = false;
    for (let attempt = 0; attempt < 50; attempt++) {
      if (spawnError) throw spawnError;
      try { ready = (await fetch(base + '/api/hashcod-shared-files?action=list')).status === 403; } catch (_) {}
      if (ready) break;
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    assert(ready, 'PHP facade must start');
    // Nothing works before acceptance: the evidence is stored first and a signed cookie is issued.
    const blocked = await fetch(base + '/api/platform-period', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: base }, body: '{"entry":"free"}' });
    assert.equal(blocked.status, 403); assert.equal((await blocked.json()).code, 'policy_consent_required');
    const guarded = await fetch(base + '/api/hashcod-shared-files?action=list'); assert.equal((await guarded.json()).code, 'policy_consent_required');
    const refused = await fetch(base + '/api/policy-consent', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: base }, body: '{"accept":true,"version":"1999.01.01-1"}' });
    assert.equal(refused.status, 400, 'a stale policy version cannot be accepted');
    const consentResponse = await fetch(base + '/api/policy-consent', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: base }, body: '{"accept":true,"version":"2026.12.03-1"}' });
    assert.equal(consentResponse.status, 200);
    const consentCookie = consentResponse.headers.get('set-cookie'); assert.match(consentCookie, /hashcod_policy_consent_v1=/); assert.match(consentCookie, /HttpOnly/i); assert.match(consentCookie, /SameSite=Strict/i);
    const consentPair = consentCookie.split(';')[0];
    const realFetch = globalThis.fetch;
    globalThis.fetch = (target, options = {}) => { const h = { ...(options.headers || {}) }; h.Cookie = (h.Cookie ? h.Cookie + '; ' : '') + consentPair; return realFetch(target, { ...options, headers: h }); };
    const untouched=upstreamCalls;
    for(const route of ['/api/hashcod-shared-files?action=list','/api/hashcod-shared-state','/hashcod-sync.php','/hashcod-file-vault-fast-upload.php','/l8-codespace/api/hashcod-shared-files?action=list']) {
      const denied=await fetch(base+route);assert.equal(denied.status,403);assert.equal((await denied.json()).code,'platform_period_required');
    }
    assert.equal(upstreamCalls,untouched,'Requests without confirmation reached storage');
    const periodUrl = base + '/api/platform-period';
    const initial = await fetch(periodUrl);
    assert.equal(initial.status,200);
    assert(!(await initial.text()).includes(period.token), 'identity token leaked to browser JavaScript');
    cookie = initial.headers.get('set-cookie');
    assert.match(cookie, /HttpOnly/i);assert.match(cookie, /SameSite=Strict/i);cookie=cookie.split(';')[0];
    const periodPost = (body,extra={}) => fetch(periodUrl,{method:'POST',headers:{...headers,Cookie:cookie,...extra},body:JSON.stringify(body)});
    assert.equal((await periodPost({days:11})).status,400);
    assert.equal((await periodPost({days:20},{Origin:'https://other.example'})).status,403);
    assert.equal((await periodPost({days:20,code:'x'.repeat(257)})).status,400);
    const pending = await fetch(base+'/api/hashcod-shared-files?action=list',{headers:{Cookie:cookie}});
    assert.equal(pending.status,403);assert.equal((await pending.json()).code,'platform_period_required');
    const accepted = await periodPost({days:20,token:'forged-body-identity'});
    assert.equal(accepted.status,200);assert.equal((await accepted.json()).days,20);
    cookie=accepted.headers.get('set-cookie').split(';')[0];
    const freeDenied=await post({id:'json',code:'chosen-code'}); assert.equal(freeDenied.status,403); assert.equal((await freeDenied.json()).code,'subscription_required');
    // a FREE period (no Pro) can use the visual builder and see its storage numbers; the cloud Files above stay Pro-only
    const freeBuilder = await fetch(base + '/api/hashcod-builder', { method: 'POST', headers: { ...headers, Cookie: cookie }, body: JSON.stringify({ action: 'list' }) }); assert.equal(freeBuilder.status, 200, 'free periods can build');
    assert.equal((await fetch(base + '/api/hashcod-shared-storage', { headers: { Cookie: cookie } })).status, 200, 'free periods see their storage meter');
    assert.equal((await fetch(base + '/api/hashcod-builder', { method: 'POST', headers })).status, 403, 'no session, no builder');
    assert.equal((await periodPost({entry:'pro',code:'123456',paid:true,token:'forged'})).status,410, 'a browser cannot activate Premium+');
    assert.equal((await periodPost({entry:'pro',code:'654321',price:0,plan:'yearly',token:'forged'})).status,410, 'a browser cannot activate Premium+ with any code');
    // Premium+ now comes from the signed term on the period cookie (an administrator grant), not from this checkout.
    const proScript = '$_SERVER["HTTP_HOST"]=' + JSON.stringify('127.0.0.1:' + port) + ';require "platform-period-lib.php";echo mldsaSeal(["kind"=>"platform-period-v1","host"=>mldsaHost(),"token"=>' + JSON.stringify(period.token) + ',"state"=>"active","days"=>20,"expiresAt"=>time()+86400,"proExpiresAt"=>time()+86400]);';
    cookie = 'hashcod_platform_period_v1=' + execFileSync('php', ['-r', proScript], { cwd: root, env: process.env, encoding: 'utf8' }).trim();
    for (const [id, bytes] of [['json', jsonFile], ['text', textFile]]) {
      const response = await post({ id, code: 'chosen-code' });
      assert.equal(response.status, 200);
      assert.deepEqual(Buffer.from(await response.arrayBuffer()), bytes, 'download bytes must survive the proxy unchanged');
      assert.equal(Number(response.headers.get('content-length')), bytes.length);
    }
    const wrongCode = await post({ id: 'json', code: 'wrong' });
    assert.equal(wrongCode.status, 401);
    assert.equal((await wrongCode.json()).ok, false);
    // storage quota: numbers, Biscuit redemption (validated before it leaves PHP) and the 402 from the edge function passing through intact
    const storageUrl = base + '/api/hashcod-shared-storage', storagePost = (b, h = headers) => fetch(storageUrl, { method: 'POST', headers: { ...h, Cookie: cookie }, body: JSON.stringify(b) });
    const quotaState = await fetch(storageUrl, { headers: { Cookie: cookie } }); assert.equal(quotaState.status, 200); assert.equal((await quotaState.json()).locked, true);
    const beforeStorage = upstreamCalls;
    for (const bad of [{ action: 'unlock', biscuit: 'short' }, { action: 'unlock', biscuit: {} }, { action: 'unlock', biscuit: 'B'.repeat(50) + '<script>' }, { action: 'other', biscuit: 'B'.repeat(60) }, { biscuit: 'B'.repeat(60) }, { action: 'unlock', biscuit: 'B'.repeat(5000) }]) assert.equal((await storagePost(bad)).status, 400);
    assert.equal(upstreamCalls, beforeStorage, 'malformed unlock requests never reach the ledger');
    assert.equal((await storagePost({ action: 'unlock', biscuit: 'B'.repeat(60) }, { ...headers, Origin: 'https://other.example' })).status, 403);
    assert.equal((await storagePost({ action: 'unlock', biscuit: 'C'.repeat(60) })).status, 403);
    const unlocked = await storagePost({ action: 'unlock', biscuit: 'B'.repeat(60) }); assert.equal(unlocked.status, 200); assert.equal((await unlocked.json()).locked, false);
    // Uploads need a platform-issued file code (hashcod-file-code-lib.php); the quota is checked after it binds.
    const issued = await fetch(base + '/api/hashcod-file-code', { method: 'POST', headers: { ...headers, Cookie: cookie }, body: JSON.stringify({ action: 'issue' }) });
    assert.equal(issued.status, 200, 'a file code is issued for the upload'); const fileCode = (await issued.json()).code; assert.match(String(fileCode), /^HC/);
    const quotaRefusal = await fetch(base + '/api/hashcod-shared-upload?action=prepare', { method: 'POST', headers: { ...headers, Cookie: cookie }, body: JSON.stringify({ id: 'fv_quota12345', access_code: fileCode, name: 'a.bin', size: 1 }) });
    assert.equal(quotaRefusal.status, 402); const refusal = await quotaRefusal.json(); assert.equal(refusal.code, 'storage_quota'); assert.equal(refusal.storage.allowed, 10485760);
    // visual builder: validated before it leaves PHP, forwarded fields only, 402 passes through
    const builderUrl = base + '/api/hashcod-builder', builderPost = (b, h = headers) => fetch(builderUrl, { method: 'POST', headers: { ...h, Cookie: cookie }, body: JSON.stringify(b) });
    const UUID = '12345678-1234-1234-1234-123456789abc'; const beforeBuilder = upstreamCalls;
    for (const bad of [{}, { action: 'drop' }, { action: 'get', id: 'x' }, { action: 'get', id: UUID + 'x' }, { action: 'save', id: UUID, revision: '2' }, { action: 'save', id: UUID, revision: 0 }, { action: 'version', id: UUID, version: 10 }, { action: 'version', id: UUID, version: 'other' }, { action: 'create', data: 'text' }]) assert.equal((await builderPost(bad)).status, 400, JSON.stringify(bad));
    assert.equal(upstreamCalls, beforeBuilder, 'malformed builder requests never reach the edge function');
    assert.equal((await builderPost({ action: 'list' }, { ...headers, Origin: 'https://other.example' })).status, 403); assert.equal((await fetch(builderUrl, { headers: { Cookie: cookie } })).status, 405);
    const listed = await builderPost({ action: 'list', evil: 'x', token: 'forged' }); assert.equal(listed.status, 200); assert.equal((await listed.json()).action, 'builder.list');
    assert.equal((await builderPost({ action: 'save', id: UUID, revision: 2, data: { v: 1 }, extra: 'dropped' })).status, 200);
    const builderRefusal = await builderPost({ action: 'save', id: UUID, revision: 3, data: { v: 1 } }); assert.equal(builderRefusal.status, 402); assert.equal((await builderRefusal.json()).code, 'storage_quota');
    // review links (no account at all): validated in PHP, no period needed, same-origin only, only known fields reach the edge function
    const reviewUrl = base + '/api/hashcod-builder-review', TOKEN = 'A'.repeat(43), anon = (b, h = headers) => fetch(reviewUrl, { method: 'POST', headers: h, body: JSON.stringify(b) }), beforeReview = upstreamCalls;
    for (const bad of [{}, { action: 'view' }, { action: 'view', review: 'short' }, { action: 'view', review: TOKEN + 'A' }, { action: 'view', review: 'A'.repeat(42) + '=' }, { action: 'drop', review: TOKEN }, { action: 'comment', review: TOKEN, author: 5 }, { action: 'comment', review: TOKEN, body: 'x'.repeat(4001) }, { action: 'comment', review: TOKEN, node: ['x'] }]) {
      const r = await anon(bad); assert([400, 404].includes(r.status), 'malformed review request refused: ' + JSON.stringify(bad).slice(0, 60) + ' -> ' + r.status);
    }
    assert.equal(upstreamCalls, beforeReview, 'malformed review requests never reach the edge function');
    assert.equal((await anon({ action: 'view', review: TOKEN }, { 'Content-Type': 'application/json' })).status, 403, 'review calls still need same-origin'); assert.equal((await anon({ action: 'view', review: TOKEN }, { ...headers, Origin: 'https://other.example' })).status, 403); assert.equal((await fetch(reviewUrl)).status, 405);
    const viewed = await anon({ action: 'view', review: TOKEN, evil: 'x', token: 'forged' }); assert.equal(viewed.status, 200, 'a reviewer needs no platform period'); assert.equal((await viewed.json()).action, 'review.view');
    assert.equal((await anon({ action: 'comment', review: TOKEN, author: 'Marta', node: 'n1abc', page: 'p123', parent: 'x', body: 'hola', extra: 1 })).status, 200);
    assert.equal((await anon({ action: 'view', review: 'B'.repeat(43) })).status, 404, 'edge refusal passes through');
    // owner side: comments and links go through the builder route with validated fields
    const beforeOwner = upstreamCalls;
    for (const bad of [{ action: 'comment', id: UUID, body: 5 }, { action: 'comment.done', id: UUID, cid: 'nope' }, { action: 'share.create', id: UUID, days: 0 }, { action: 'share.create', id: UUID, days: 61 }, { action: 'share.create', id: UUID, canComment: 'yes' }, { action: 'share.revoke', id: UUID, sid: 'x' }, { action: 'comment', id: UUID, parent: 'x', body: 'a' }]) assert.equal((await builderPost(bad)).status, 400, 'owner review input validated: ' + JSON.stringify(bad));
    assert.equal(upstreamCalls, beforeOwner);
    assert.equal((await builderPost({ action: 'share.create', id: UUID, days: 7, canComment: true, label: 'Cliente', evil: 1 })).status, 200); assert.equal((await builderPost({ action: 'comment', id: UUID, node: 'n1abc', page: 'p123', body: 'ok', parent: UUID })).status, 200);
    console.log('Builder review PHP facade: public link without a period, same-origin, validated fields, owner comments and links OK');
    // administrator endpoints: the payment confirmation and the signed admin ticket are required before anything reaches the edge function
    const adminPost = b => fetch(base + '/api/platform-subscription', { method: 'POST', headers: { ...headers, Cookie: cookie }, body: JSON.stringify(b) });
    const beforeAdmin = upstreamCalls;
    assert.equal((await adminPost({ action: 'storage_issue', reference: period.token.slice(0, 36), grantMiB: 25 })).status, 400, 'issuing needs the payment confirmation');
    assert.equal((await adminPost({ action: 'storage_issue', reference: period.token.slice(0, 36), grantMiB: 25, confirmedPayment: true })).status, 403, 'issuing needs the administrator ticket');
    assert.equal((await adminPost({ action: 'storage_inspect', reference: period.token.slice(0, 36) })).status, 403, 'inspecting needs the administrator ticket');
    assert.equal(upstreamCalls, beforeAdmin, 'admin storage actions without a ticket never reach the edge function');
    const callsBeforeRejection = upstreamCalls;
    assert.equal((await post({}, { ...headers, Origin: 'https://other.example' })).status, 403);
    assert.equal((await post({}, { ...headers, 'Sec-Fetch-Site': 'cross-site' })).status, 403);
    assert.equal((await post({}, { 'Content-Type': 'application/json' })).status, 403);
    assert.equal(upstreamCalls, callsBeforeRejection, 'cross-origin requests must never reach storage');
    // The free month: the browser learns only that the tools are open (never the date); the signed cookie opens the tool routes but not the paid ones.
    const trialEnd=Math.floor(Date.now()/1000)+20*86400;
    period={...period,state:'active',expiresAt:Math.floor(Date.now()/1000)+864000,subscription:{tier:'free',plan:null,expiresAt:null,monthlyRequests:0,trial:{active:true,endsAt:trialEnd}}};
    const trialRes=await fetch(periodUrl,{headers:{Cookie:cookie}}); const trialJson=await trialRes.json();
    assert.deepEqual(trialJson.subscription.trial,{active:true},'the free month date never reaches the browser'); assert(!JSON.stringify(trialJson).includes(String(trialEnd)),'no trace of the trial end in the response');
    const trialCookie=trialRes.headers.get('set-cookie').split(';')[0];
    const toolRoute=await fetch(base+'/api/hashcod-shared-files?action=list',{headers:{Cookie:trialCookie}}); assert.notEqual(toolRoute.status,403,'the free month opens the tool routes');
    const paidRoute=await fetch(base+'/api/hashcod-review',{headers:{Cookie:trialCookie}}); assert.equal(paidRoute.status,403,'the free month does not open AI review'); assert.equal((await paidRoute.json()).code,'admin_required','AI request review lives only in the admin dashboard');
    period={...period,subscription:{tier:'free',plan:null,expiresAt:null,monthlyRequests:0,trial:{active:false,endsAt:null}}};
    const trialOver=await fetch(periodUrl,{headers:{Cookie:trialCookie}}); const overCookie=trialOver.headers.get('set-cookie').split(';')[0];
    const closedRoute=await fetch(base+'/api/hashcod-shared-files?action=list',{headers:{Cookie:overCookie}}); assert.equal(closedRoute.status,403,'after the month the tool routes close again'); assert.equal((await closedRoute.json()).code,'subscription_required');
    period={...period,state:'expired',expiresAt:Math.floor(Date.now()/1000)-1};
    // Once entered, the platform period never lapses back to "expired" (platform-period-api.php): the visitor is never
    // sent back to "Entrar Gratis". Paid tools stay closed by the subscription, not by the period.
    const expired=await fetch(periodUrl,{headers:{Cookie:cookie}});assert.equal((await expired.json()).state,'active','an entered period is pinned active');
    cookie=expired.headers.get('set-cookie').split(';')[0];
    const beforeBlocked=upstreamCalls;
    for(const route of ['/api/hashcod-shared-files?action=list','/api/hashcod-shared-state','/api/hashcod-file-vault?action=list','/hashcod-file-vault-fast-upload.php']) {
      const denied=await fetch(base+route,{headers:{Cookie:cookie}});assert.equal(denied.status,403);assert.equal((await denied.json()).code,'subscription_required','without Pro or the free month the tools stay closed');
    }
    assert.equal(upstreamCalls,beforeBlocked,'closed workspace actions reached upstream');
    assert.equal((await periodPost({days:30,code:'incorrect'})).status,403);
    const renewed=await periodPost({days:30,code:'test-renewal-key'});assert.equal(renewed.status,200);assert.equal((await renewed.json()).state,'active');
    const oldToken = period.token;
    period={...period,state:'expired',expiresAt:Math.floor(Date.now()/1000)-1};
    assert.equal((await periodPost({entry:'free'}, {Origin:'https://other.example'})).status,403);
    const free = await periodPost({entry:'free', days:60, token:'forged', cedula:'must-not-forward', otp:'123456', paid:true});
    assert.equal(free.status,200); const result=await free.json();
    assert.equal(result.days,10); assert.equal(result.state,'active'); assert.equal(period.token,oldToken);
    assert(!JSON.stringify(result).includes(period.token),'Free identity must remain HttpOnly');
    console.log('Period PHP facade: HttpOnly identity, free-entry bounds/CSRF/privacy, pinned period with subscription guards and legacy renewal OK');
    console.log('Shared PHP facade: exact JSON/text bytes, wrong-code errors and same-origin enforcement OK');
    console.log('Storage quota PHP facade: status, validated Biscuit redemption and 402 pass-through OK');
  } finally {
    php.kill();
    await new Promise(resolve => upstream.close(resolve));
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
