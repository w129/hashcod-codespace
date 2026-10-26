const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const net = require('node:net');
const { spawn, execFileSync } = require('node:child_process');
const root = path.resolve(__dirname, '../..');
const php = process.env.PHP_PATH || 'php';

async function freePort() {
  const server = net.createServer();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  await new Promise(resolve => server.close(resolve));
  return port;
}

async function main() {
  if (process.platform === 'win32') throw new Error('This HTTP native-fixture test uses Unix executable scripts; run test_native.py for Windows binaries.');
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'hashcod-markdown-api-'));
  let server, diagnostics = '', privateDirectory;
  try {
    for (const file of ['markdown-tools-api.php', 'markdown-tools-lib.php']) await fs.copyFile(path.join(root, file), path.join(directory, file));
    await fs.writeFile(path.join(directory, 'hashcod-shared-cloud.php'), `<?php
      function hcsJson(array $body, int $status=200): void { http_response_code($status); header('Content-Type: application/json'); echo json_encode($body); exit; }
      function mldsaOriginAllowed(): bool { return ($_SERVER['HTTP_ORIGIN']??'') === 'http://'.($_SERVER['HTTP_HOST']??''); }
      function hashcodAuthSession(): ?array { return ($_SERVER['HTTP_X_TEST_AUTH']??'yes')==='no' ? null : ['uid'=>'12345678-1234-4234-8234-123456789abc']; }
      function securityRateAllowSliding(...$args): array { return ['allowed'=>(($_SERVER['HTTP_X_TEST_RATE']??'yes')!=='no')]; }
    `);
    await fs.writeFile(path.join(directory, 'platform-period-lib.php'), `<?php
      function platformPeriodGuard(bool $pro=false): void { if (!$pro || ($_SERVER['HTTP_X_TEST_PLAN']??'yes')==='no') hcsJson(['ok'=>false,'code'=>'subscription_required'],403); }
    `);
    const native = path.join(directory, 'tools/markdown-edit/bin/hashcod-markdown');
    await fs.mkdir(path.dirname(native), { recursive: true });
    await fs.writeFile(native, `#!${process.execPath}
let input='';process.stdin.setEncoding('utf8');process.stdin.on('data',chunk=>input+=chunk);process.stdin.on('end',()=>{
 const value=JSON.parse(input);
 if(value.content==='__timeout')return setTimeout(()=>{},10000);
 if(value.content==='__overflow')return process.stdout.write('x'.repeat(17*1024*1024));
 if(value.content==='__badjson')return process.stdout.write('SECRET-EXAMPLE');
 if(value.content==='__badexit'){process.stdout.write(JSON.stringify({ok:true,issues:[]}));process.exitCode=1;return;}
 if(value.content==='__error')return console.log(JSON.stringify({ok:false,code:'INTERNAL',error:'SECRET-EXAMPLE'}));
 if(value.content==='__env')return console.log(JSON.stringify({ok:true,markdown:JSON.stringify({secret:process.env.OPENAI_API_KEY,proxy:process.env.HTTPS_PROXY,root:process.env.MARKDOWN_TOOLS_ROOT})}));
 if(value.action==='present')return console.log(JSON.stringify({ok:true,html:'<!doctype html><html><body>Deck</body></html>'}));
 if(value.action==='convert')return console.log(JSON.stringify({ok:true,markdown:Buffer.from(value.data,'base64').toString('utf8')}));
 if(value.action==='lint-fix')return console.log(JSON.stringify({ok:true,markdown:value.content,issues:[]}));
 console.log(JSON.stringify({ok:true,issues:[{line:1,rule:'MD018',message:'Missing space after heading'}]}));
});
`);
    await fs.chmod(native, 0o755);
    const helper = path.join(directory, 'helper.php');
    await fs.writeFile(helper, `<?php require __DIR__.'/markdown-tools-lib.php';
      if ($argv[1]==='base') { echo markdownToolsPrivateDirectory(); exit; }
      if ($argv[1]==='lock') { $base=markdownToolsPrivateDirectory(); $first=markdownToolsLock($base,'unit'); try { markdownToolsLock($base,'unit'); } catch(Throwable $e) { echo $e->getMessage(); } fclose($first); exit; }
      try { echo json_encode(markdownToolsRun(['action'=>'lint','content'=>$argv[1]],__DIR__.'/tools/markdown-edit',$argv[1]==='__timeout'?0.15:2.0)); }
      catch(Throwable $e) { echo json_encode(['code'=>$e->getMessage(),'status'=>$e->getCode()]); }
    `);
    privateDirectory = execFileSync(php, [helper, 'base'], { encoding: 'utf8' });
    const port = await freePort(), url = `http://127.0.0.1:${port}`;
    server = spawn(php, ['-d', 'upload_max_filesize=9M', '-d', 'post_max_size=10M', '-S', `127.0.0.1:${port}`, '-t', directory], { env: { ...process.env, OPENAI_API_KEY: 'SECRET-EXAMPLE', HTTPS_PROXY: 'http://127.0.0.1:1' }, stdio: ['ignore','pipe','pipe'] });
    server.stdout.on('data', chunk => diagnostics += chunk); server.stderr.on('data', chunk => diagnostics += chunk);
    for (let attempt=0; attempt<100; attempt++) {
      try { await fetch(url+'/markdown-tools-api.php'); break; } catch { await new Promise(resolve => setTimeout(resolve,25)); }
    }
    async function request(body, options={}) {
      const headers={Origin:url,'Sec-Fetch-Site':'same-origin',...options.headers};
      const raw=body instanceof FormData ? body : JSON.stringify(body);
      if (!(body instanceof FormData)) headers['Content-Type']='application/json';
      const response=await fetch(url+'/markdown-tools-api.php',{method:options.method||'POST',headers,...((options.method||'POST')==='GET'?{}:{body:raw})});
      return { status:response.status, body:await response.json() };
    }
    let result=await request({}, {method:'GET'}); assert.equal(result.status,405);
    result=await request({action:'lint',content:'#Bad'}, {headers:{Origin:'https://attacker.invalid'}}); assert.equal(result.status,403);
    result=await request({action:'lint',content:'#Bad'}, {headers:{'Sec-Fetch-Site':'cross-site'}}); assert.equal(result.status,403);
    result=await request({action:'lint',content:'#Bad'}, {headers:{'X-Test-Auth':'no'}}); assert.equal(result.status,401);
    result=await request({action:'lint',content:'#Bad'}, {headers:{'X-Test-Plan':'no'}}); assert.equal(result.status,403);
    result=await request({action:'lint',content:'#Bad'}, {headers:{'X-Test-Rate':'no'}}); assert.equal(result.status,429);
    result=await request({action:'shell',content:'not allowed'}); assert.equal(result.status,400);
    result=await request({action:'lint',content:'x'.repeat(1048577)}); assert.equal(result.status,413);
    result=await request({action:'lint',content:'"'.repeat(1048576)}); assert.equal(result.status,200,'Valid maximum Markdown survives JSON escaping');
    result=await request({action:'lint',content:'#Bad'}); assert.equal(result.status,200); assert.equal(result.body.issues[0].rule,'MD018');
    const literal='$(touch SHOULD_NOT_EXIST); `whoami` "quoted"';
    result=await request({action:'lint-fix',content:literal}); assert.equal(result.body.markdown,literal,'Payload remains literal stdin, never shell source');
    result=await request({action:'lint-fix',content:'__env'}); const environment=JSON.parse(result.body.markdown); assert.equal(environment.secret,undefined); assert.equal(environment.proxy,undefined); assert.equal(environment.root,path.join(directory,'tools/markdown-edit'));
    result=await request({action:'present',content:'# Slide'}); assert.equal(result.status,200); assert.match(result.body.html,/Deck/);
    for (const content of ['__error','__badjson','__badexit']) { result=await request({action:'lint',content}); assert.equal(result.status,502); assert.equal(JSON.stringify(result.body).includes('SECRET-EXAMPLE'),false); }
    const form=new FormData(); form.set('action','convert'); form.set('file',new Blob(['Nombre,Valor\nEmil,42\n'],{type:'text/csv'}),'data.csv');
    result=await request(form); assert.equal(result.status,200); assert.match(result.body.markdown,/Emil/);
    const forbidden=new FormData(); forbidden.set('action','convert'); forbidden.set('file',new Blob(['no']),'data.zip');
    result=await request(forbidden); assert.equal(result.status,400);
    const tooLarge=new FormData(); tooLarge.set('action','convert'); tooLarge.set('file',new Blob([Buffer.alloc(8388609)]),'large.txt');
    result=await request(tooLarge); assert.equal(result.status,413);
    assert.equal(execFileSync(php,[helper,'lock'],{encoding:'utf8'}),'BUSY');
    for (const [input,code,status] of [['__timeout','TIMEOUT',504],['__overflow','SIZE',413]]) {
      const value=JSON.parse(execFileSync(php,[helper,input],{encoding:'utf8',timeout:5000})); assert.equal(value.code,code); assert.equal(value.status,status);
    }
    assert.deepEqual((await fs.readdir(privateDirectory)).filter(name=>name.startsWith('request-')),[],'Every private request directory is cleaned');
    await assert.rejects(fs.stat(path.join(directory,'tools/markdown-edit/SHOULD_NOT_EXIST')));
    console.log('PASS: actual PHP HTTP facade method/origin/account/plan/rate guards, JSON/upload limits, literal argv/stdin, environment scrub, sanitized failures, timeout/output caps, locks and cleanup.');
  } catch(error) { if(diagnostics) console.error(diagnostics.slice(-2000)); throw error; }
  finally {
    if(server) { server.kill(); await new Promise(resolve=>{server.once('exit',resolve);setTimeout(resolve,1000).unref();}); }
    await fs.rm(directory,{recursive:true,force:true}); if(privateDirectory) await fs.rm(privateDirectory,{recursive:true,force:true});
  }
}
main().catch(error=>{console.error(error);process.exitCode=1;});
