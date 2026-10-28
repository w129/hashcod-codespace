// Real PHP controller/crypto with explicit test doubles for platform auth/rate and DNS.
// No claim of original OpenDesign application or real production authentication testing.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawn } = require('node:child_process');
const net = require('node:net');
const root = path.resolve(__dirname, '../..');
async function main() {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'open-design-api-'));
  const listener = net.createServer(); await new Promise(r => listener.listen(0, '127.0.0.1', r));
  const port = listener.address().port; await new Promise(r => listener.close(r));
  const origin = `http://127.0.0.1:${port}`;
  for (const file of ['open-design-lib.php','open-design-app.php']) fs.copyFileSync(path.join(root,file),path.join(temp,file));
  fs.writeFileSync(path.join(temp,'magpie-lib.php'), fs.readFileSync(path.join(root,'magpie-lib.php'),'utf8').replace('function magpieResolve(', 'function unusedActualMagpieResolve(') + '\nfunction magpieResolve(string $origin): string { return "8.8.8.8"; }\n');
  fs.writeFileSync(path.join(temp,'security.php'), `<?php
function mldsaScheme(){return 'http';} function mldsaHost(){return '127.0.0.1:${port}';}
function mldsaAccessSecret(){return str_repeat('fixture-secret-',4);} function mldsaHttps(){return false;} function mldsaUa(){return 'fixture';}
function hashcodAuthSession(){return isset($_COOKIE['fixture_user']) ? ['uid'=>$_COOKIE['fixture_user']] : null;} function hashcodAuthRequired(){return true;}
function securityRateAllowSliding(...$args){return ['allowed'=>empty($_SERVER['HTTP_X_FIXTURE_LIMIT']),'retry_after'=>60];}
`);
  fs.writeFileSync(path.join(temp,'platform-period-lib.php'), `<?php
function platformPeriodActive(){return ($_COOKIE['fixture_period']??'')==='active';}
function platformPeriodGuard(bool $pro=false){if(!platformPeriodActive() || !isset($_COOKIE['fixture_user'])){http_response_code(403);header('Content-Type: application/json');echo '{"ok":false}';exit;}}
`);
  fs.writeFileSync(path.join(temp,'router.php'), `<?php require __DIR__.'/open-design-app.php'; if(parse_url($_SERVER['REQUEST_URI'],PHP_URL_PATH)==='/api/open-design')openDesignApiServe();else openDesignAppServe();`);
  const child = spawn(process.env.PHP_BIN || 'php',['-S',`127.0.0.1:${port}`,path.join(temp,'router.php')],{stdio:'ignore'});
  let cookie = 'fixture_user=a; fixture_period=active';
  async function request(route, body, extra={}) {
    return fetch(origin+route,{method:body===undefined?'GET':'POST',headers:{Cookie:cookie, Origin:origin,'X-Requested-With':'XMLHttpRequest',...(body!==undefined?{'Content-Type':'application/json'}:{}),...extra},...(body!==undefined?{body:JSON.stringify(body)}:{})});
  }
  try {
    for(let i=0;i<60;i++){try{await fetch(origin+'/api/open-design');break;}catch{await new Promise(r=>setTimeout(r,50));}}
    assert.equal((await fetch(origin+'/api/open-design')).status,403);
    assert.equal((await request('/api/open-design')).status,200);
    assert.equal((await request('/api/open-design',{action:'connect',url:'https://design.example.com'},{Origin:'https://attacker.com'})).status,403);
    assert.equal((await request('/api/open-design',{action:'connect',url:'https://design.example.com',key:'not-accepted'})).status,400);
    assert.equal((await request('/api/open-design',{action:'connect',url:'https://127.0.0.1'})).status,422);
    assert.equal((await request('/api/open-design',{action:'session'})).status,409);
    assert.equal((await request('/api/open-design',{action:'connect',url:'https://design.example.com'},{'X-Fixture-Limit':'1'})).status,429);
    const connected = await request('/api/open-design',{action:'connect',url:'https://design.example.com'});
    assert.equal(connected.status,200); const session=await connected.json(); assert.equal(session.url,'https://design.example.com');
    const setCookie=connected.headers.get('set-cookie'); assert.match(setCookie,/HttpOnly/i); assert.match(setCookie,/SameSite=Strict/i); assert.ok(!setCookie.includes('example.com'));
    cookie+='; '+setCookie.split(';')[0];
    const wrapper=await request(session.src); assert.equal(wrapper.status,200);
    assert.match(wrapper.headers.get('content-security-policy'),/frame-src https:\/\/design\.example\.com;/);
    assert.equal(wrapper.headers.get('x-frame-options'),'SAMEORIGIN');
    const html=await wrapper.text(); assert.match(html,/src="https:\/\/design\.example\.com\/"/); assert.ok(!html.includes('<script'));
    assert.equal((await request('/apps/open-design/?origin=https%3A%2F%2Fattacker.com')).status,403);
    assert.equal((await request(session.src+'&extra=1')).status,403);
    cookie=cookie.replace('fixture_user=a','fixture_user=b');
    assert.equal((await (await request('/api/open-design')).json()).configured,false);
    assert.equal((await request(session.src)).status,409);
    cookie=cookie.replace('fixture_user=b','fixture_user=a');
    assert.equal((await (await request('/api/open-design',{action:'session'})).json()).url,session.url);
    cookie=cookie.replace('fixture_period=active','fixture_period=expired');
    assert.equal((await request(session.src)).status,403);
    cookie=cookie.replace('fixture_period=expired','fixture_period=active');
    const disconnect=await request('/api/open-design',{action:'disconnect'}); assert.equal(disconnect.status,200); assert.match(disconnect.headers.get('set-cookie'),/Max-Age=0/);
    cookie='fixture_user=a; fixture_period=active';
    assert.equal((await request(session.src)).status,409);
    console.log('OpenDesign real PHP connector API checks passed (auth fixture, account binding, expiry, CSRF, CSP, config and disconnect).');
  } finally { child.kill(); fs.rmSync(temp,{recursive:true,force:true}); }
}
main().catch(e=>{console.error(e);process.exitCode=1;});
