'use strict';
const fs=require('node:fs'),assert=require('node:assert/strict'),{spawnSync}=require('node:child_process');
const cli=require.resolve('@php-wasm/cli/php-wasm.js');
const phpSource=fs.readFileSync('ai-spend-guard.php','utf8').replace('<?php','').replace("require_once __DIR__ . '/cache.php';",'');
const fixture=`function l8CacheInc($key,$delta,$ttl){static $counts=[];return $counts[$key]=($counts[$key]??0)+1;}
function platformPeriodData(){return ['token'=>'fixture-identity'];}
function hcsCall($action,$body){global $called,$status;$called++;if($action!=='subscription.consume_ai'||$body['token']!=='fixture-identity')throw new Exception('Wrong identity/action');return ['status'=>$status,'raw'=>json_encode(['ok'=>$status===200])];}
${phpSource}
$called=0;$status=200;if(aiSpendGuard('aichat',null,true)!==null||$called!==1)throw new Exception('Monthly guard skipped');
$status=429;$res=aiSpendGuard('openrouter','explicit-server-identity',true);if($res===null||strpos($res['error'],'25')===false||$called!==2)throw new Exception('Monthly cap failed');
$status=503;if(aiSpendGuard('aichat',null,true)===null)throw new Exception('Cloud failure must deny');
$before=$called;aiSpendGuard('free',null,false);if($called!==$before)throw new Exception('Free daily path changed');
putenv('L8_AI_ENV_GLOBAL_DAILY=0');$r=aiSpendGuard('aichat',null,true);if($r===null||$r['scope']!=='global'||$called!==$before)throw new Exception('Daily global kill switch changed');
echo 'PASS PHP quota: shared server-paid allowance,25/month rejection,central failclosed,free daily path,global kill switch'.PHP_EOL;`;
const result=spawnSync(process.execPath,[cli,'-r',fixture],{encoding:'utf8'});assert.equal(result.status,0,result.stderr+'\n'+result.stdout);process.stdout.write(result.stdout);
for(const file of ['founder-api.php','founder-lib.php','router.php','ai-spend-guard.php']){const lint=spawnSync(process.execPath,[cli,'-l',file],{encoding:'utf8'});assert.equal(lint.status,0,lint.stderr+'\n'+lint.stdout);process.stdout.write(lint.stdout);}
