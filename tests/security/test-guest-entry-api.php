<?php
declare(strict_types=1);
// Exact auth endpoint and guest helper; isolated dependencies, no live credentials/accounts.
$root=dirname(__DIR__,2);$temp=sys_get_temp_dir().'/hashcod-guest-api-'.bin2hex(random_bytes(6));mkdir($temp,0700);
foreach(['platform-auth-api.php','guest-account-lib.php','platform-invite-api.php'] as $file)copy($root.'/'.$file,$temp.'/'.$file);
file_put_contents($temp.'/hashcod-shared-cloud.php', <<<'STUB'
<?php
$scenario=getenv('GUEST_SCENARIO');$_SERVER['REQUEST_METHOD']=$scenario==='get'?'GET':'POST';
$_SERVER['CONTENT_LENGTH']=$scenario==='large'?2049:50;
if($scenario==='cross')$_SERVER['HTTP_SEC_FETCH_SITE']='cross-site';
function mldsaOriginAllowed(): bool {return getenv('GUEST_SCENARIO')!=='origin';}
function securityBootstrap(string $area): void {}
function hcsBody(): array {return ['action'=>getenv('GUEST_SCENARIO')==='guest-invite'?'create':'guest','turnstileToken'=>getenv('GUEST_SCENARIO')==='captcha'?'':'fixture'];}
function hcsJson(array $data,int $status=200): never {echo json_encode(['status'=>$status,'data'=>$data,'writes'=>$GLOBALS['writes']??0]);exit;}
function securityRateAllowSliding(string $bucket,int $count,int $window,?string $key=null): array {return ['allowed'=>getenv('GUEST_SCENARIO')!=='rate'];}
function mldsaHost(): string {return 'fixture.invalid';}
function mldsaCookie(string $name,string $value,int $until): void {$GLOBALS['writes']=($GLOBALS['writes']??0)+1;}
function mldsaSeal(array $data): string {return 'fixture-signed';}
STUB);
file_put_contents($temp.'/platform-auth-lib.php', <<<'STUB'
<?php
function hashcodAuthSession() {return getenv('GUEST_SCENARIO')==='guest-invite'?['guestUntil'=>time()+600]:null;}
function hashcodAuthAdminKey(): string {return getenv('GUEST_SCENARIO')==='unconfigured'?'':'fixture';}
function hashcodAuthGuestUntil(array $user): int {return $user['app_metadata']['hashcod_guest']['until']??0;}
function hashcodAuthStart(string $uid,string $email,array $user): void {$GLOBALS['writes']=($GLOBALS['writes']??0)+1;}
function hashcodAuthAdmin(string $method,string $path,?array $body=null,int $timeout=5): array {return ['status'=>200,'data'=>['id'=>'12345678-1234-4234-8234-123456789abc','app_metadata'=>$body['app_metadata']]];}
STUB);
file_put_contents($temp.'/policy-consent-lib.php','<?php function policyConsentGuard(): void {if(getenv("GUEST_SCENARIO")==="consent")hcsJson(["ok"=>false],403);}');
file_put_contents($temp.'/cloudflare-turnstile.php','<?php function cfTurnstileIsEnabled(): bool {return in_array(getenv("GUEST_SCENARIO"),["captcha","captcha-bad","captcha-ok"],true);} function cfTurnstileVerify(string $token): array {return ["ok"=>getenv("GUEST_SCENARIO")==="captcha-ok"];}');
foreach(['platform-session-alert-lib.php','pq-accounts-lib.php','admin-device.php'] as $file)file_put_contents($temp.'/'.$file,'<?php');
file_put_contents($temp.'/platform-period-lib.php','<?php require_once __DIR__."/platform-auth-lib.php";require_once __DIR__."/policy-consent-lib.php";function platformPeriodActive(): bool {return true;} function platformProActive(): bool {return true;}');
file_put_contents($temp.'/run.php','<?php $_GET["action"]="guest";require __DIR__.(getenv("GUEST_SCENARIO")==="guest-invite"?"/platform-invite-api.php":"/platform-auth-api.php");');
try{
 foreach(['ok'=>200,'captcha-ok'=>200,'get'=>400,'origin'=>403,'cross'=>403,'large'=>413,'rate'=>429,'consent'=>403,'captcha'=>403,'captcha-bad'=>403,'unconfigured'=>503,'guest-invite'=>403] as $scenario=>$expected){
  putenv('GUEST_SCENARIO='.$scenario);
  $result=json_decode((string)shell_exec(escapeshellarg(PHP_BINARY).' '.escapeshellarg($temp.'/run.php')),true,512,JSON_THROW_ON_ERROR);
  if($result['status']!==$expected)throw new RuntimeException($scenario.': wrong status '.json_encode($result));
  if($expected!==200 && $result['writes']!==0)throw new RuntimeException('Rejected request wrote cookies');
  if($expected===200 && empty($result['data']['guest']['active']))throw new RuntimeException('Guest entry must succeed');
 }
 echo "PASS guest API: POST only, origin/fetch-site, body bound, consent, rate limits, configured service and Cloudflare verification before session writes. Isolated dependencies.\n";
}finally{foreach(glob($temp.'/*') as $file)unlink($file);rmdir($temp);putenv('GUEST_SCENARIO');}
