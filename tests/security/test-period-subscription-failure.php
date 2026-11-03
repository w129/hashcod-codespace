<?php
declare(strict_types=1);
$root = dirname(__DIR__, 2);
$temp = sys_get_temp_dir() . '/hashcod-period-failure-' . bin2hex(random_bytes(6));
mkdir($temp, 0700);
foreach (['platform-period-api.php','account-pro-lib.php'] as $file) copy($root . '/' . $file, $temp . '/' . $file);
file_put_contents($temp . '/platform-auth-lib.php', <<<'PHPSTUB'
<?php
function hashcodAuthAdminKey(): string { return 'fixture-only'; }
function hashcodAuthConfig(): array { return ['url'=>'https://fixture.invalid']; }
function hashcodAuthAdmin(string $method,string $path,?array $body=null,int $timeout=5): array {
 if (in_array(getenv('SCENARIO'),['outage','edge'],true)) return ['status'=>503,'data'=>null];
 return ['status'=>200,'data'=>['id'=>'12345678-1234-4234-8234-123456789abc','app_metadata'=>in_array(getenv('SCENARIO'),['grant','stale','guest'],true)?['hashcod_pro'=>['until'=>time()+3600]]:[]]];
}
PHPSTUB);
file_put_contents($temp . '/platform-period-lib.php', <<<'PHPSTUB'
<?php
require_once __DIR__.'/platform-auth-lib.php';
function platformPeriodData(): array { return ['token'=>'12345678-1234-4234-8234-123456789abc.'.str_repeat('a',64), 'proExpiresAt'=>getenv('SCENARIO')==='stale'?time()+3600:0]; }
function hashcodAuthOk(): bool { return true; }
function hashcodAuthRequired(): bool { return true; }
function hashcodAuthSession(): array { return ['uid'=>'12345678-1234-4234-8234-123456789abc', 'guestUntil'=>getenv('SCENARIO')==='guest'?time()+600:0]; }
function hashcodAuthTrialEnds() { return null; }
function guestActive(): bool { return false; }
function policyConsentGuard(): void {}
PHPSTUB);
file_put_contents($temp . '/hashcod-shared-cloud.php', <<<'PHPSTUB'
<?php
function securityBootstrap(string $area): void {}
function l8CacheGet(string $key) { return getenv('SCENARIO')==='stale'?['until'=>0]:null; }
function l8CacheSet(string $key,array $value,int $ttl): void {}
function hcsJson(array $data,int $status=200): never { echo json_encode(['status'=>$status,'data'=>$data,'cookieWrites'=>$GLOBALS['cookieWrites']??0]); exit; }
function hcsCall(string $action,array $body): array {
 $data=['ok'=>true,'state'=>'active','token'=>'12345678-1234-4234-8234-123456789abc.'.str_repeat('a',64),'days'=>10,'expiresAt'=>time()+86400,'serverNow'=>time(),'subscription'=>getenv('SCENARIO')==='edge'?['tier'=>'pro','expiresAt'=>time()+3600]:['tier'=>'free']];
 if (getenv('SCENARIO')==='malformed') unset($data['subscription']);
 return ['status'=>200,'raw'=>json_encode($data)];
}
function mldsaHost(): string { return 'fixture.invalid'; }
function mldsaSeal(array $data): string { return 'fixture-signed-cookie'; }
function mldsaCookie(string $key,string $value,int $expires): void { $GLOBALS['cookieWrites']=($GLOBALS['cookieWrites']??0)+1; }
PHPSTUB);
try {
 foreach (['outage','free','grant','edge','malformed','stale','guest'] as $scenario) {
  putenv('SCENARIO='.$scenario);
  $result=shell_exec(escapeshellarg(PHP_BINARY).' '.escapeshellarg($temp.'/platform-period-api.php'));
  $data=json_decode((string)$result,true,512,JSON_THROW_ON_ERROR);
  if (in_array($scenario,['outage','malformed'],true)) {
   if ($data['status']!==503 || $data['cookieWrites']!==0) throw new RuntimeException('Unknown grant must not clear the entitlement cookie');
  } else {
   if ($data['status']!==200 || $data['cookieWrites']!==1) throw new RuntimeException('Confirmed snapshot should update its cookie');
   if ($data['data']['subscription']['tier']!==($scenario==='free'?'free':'pro')) throw new RuntimeException('Wrong confirmed tier');
   if($scenario==='guest' && ($data['data']['subscription']['expiresAt']>time()+600 || $data['data']['subscription']['trial']['active']!==false)) throw new RuntimeException('Guest cannot extend its deadline or get a free month');
  }
 }
 echo "PASS actual period API: unavailable/malformed verification returns 503 before cookie writes; confirmed free, account Pro and independent edge Pro remain correct.\n";
} finally { foreach(glob($temp.'/*') as $file) unlink($file);rmdir($temp);putenv('SCENARIO'); }

