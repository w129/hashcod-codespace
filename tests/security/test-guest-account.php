<?php
declare(strict_types=1);
// Production guest/auth/account-Pro helpers, isolated provider transport and cookie fixtures.
$root = dirname(__DIR__, 2);
$temp = sys_get_temp_dir() . '/hashcod-guest-' . bin2hex(random_bytes(6));
mkdir($temp, 0700);
foreach (['guest-account-lib.php', 'platform-auth-lib.php', 'account-pro-lib.php'] as $file) {
    $source = file_get_contents($root . '/' . $file);
    file_put_contents($temp . '/' . $file, str_replace('declare(strict_types=1);', 'declare(strict_types=1); namespace GuestFixture;', $source));
}
file_put_contents($temp . '/mldsa-access.php', <<<'STUB'
<?php namespace GuestFixture;
function mldsaHost(): string { return $GLOBALS['host']; }
function mldsaSeal(array $data): string { $raw=base64_encode(json_encode($data)); return $raw.'.'.hash_hmac('sha256',$raw,'fixture-only'); }
function mldsaOpen(string $raw): ?array { $parts=explode('.',$raw); if(count($parts)!==2||!hash_equals(hash_hmac('sha256',$parts[0],'fixture-only'),$parts[1]))return null; return json_decode(base64_decode($parts[0]),true); }
function mldsaCookie(string $name,string $value,int $exp): void { $GLOBALS['writes'][$name]=['value'=>$value,'exp'=>$exp]; }
function secretGet(string $name,$default='') { return envValue($name,$default); }
function securityRateAllowSliding(string $bucket,int $count,int $seconds): array { $GLOBALS['rates'][]=[$bucket,$count,$seconds]; return ['allowed'=>$GLOBALS['allowed']]; }
function l8CacheGet(string $key) { return null; }
function l8CacheSet(string $key,array $data,int $ttl): void {}
function curl_init(string $url) { return (object)['url'=>$url,'options'=>[]]; }
function curl_setopt_array($ch,array $options): void { $ch->options=$options; }
function curl_setopt($ch,$key,$value): void { $ch->options[$key]=$value; }
function curl_exec($ch) {
 $GLOBALS['calls'][]=$ch;
 if($GLOBALS['status']!==200)return json_encode(['error'=>'fixture']);
 if(($ch->options[CURLOPT_CUSTOMREQUEST]??'')==='POST'){
  $body=json_decode($ch->options[CURLOPT_POSTFIELDS],true);
  $GLOBALS['user']=['id'=>'12345678-1234-4234-8234-123456789abc','created_at'=>gmdate('c'),'app_metadata'=>$body['app_metadata'],'email'=>$body['email']];
 }
 return json_encode($GLOBALS['user']);
}
function curl_getinfo($ch,$option): int { return $GLOBALS['status']; }
function curl_close($ch): void {}
STUB);
file_put_contents($temp . '/secrets.php', '<?php');
file_put_contents($temp . '/supabase.php', '<?php namespace GuestFixture; function envValue(string $name,$default="") { $v=getenv($name);return $v===false?$default:$v; }');
file_put_contents($temp . '/pqc-actions-lib.php', '<?php namespace GuestFixture; function pqaPublicKeyB64(): string { return "fixture-recovery-enabled"; }');
foreach (['CURLOPT_CUSTOMREQUEST','CURLOPT_RETURNTRANSFER','CURLOPT_FOLLOWLOCATION','CURLOPT_CONNECTTIMEOUT','CURLOPT_TIMEOUT','CURLOPT_MAXFILESIZE','CURLOPT_HTTPHEADER','CURLOPT_POSTFIELDS','CURLINFO_RESPONSE_CODE'] as $i=>$constant) if (!defined($constant)) define($constant, $i+1);
try {
    require $temp . '/guest-account-lib.php';
    require $temp . '/account-pro-lib.php';
    putenv('HASHCOD_REQUIRE_LOGIN=1'); putenv('HASHCOD_AUTH_SUPABASE_SERVICE_KEY=fixture'); putenv('HASHCOD_AUTH_SUPABASE_URL=https://fixture.invalid');
    $host='fixture.invalid'; $allowed=true; $status=200; $writes=[]; $rates=[]; $calls=[]; $user=null; $_COOKIE=[];
    $check=static function(bool $ok,string $message): void { if(!$ok)throw new RuntimeException($message); };
    $first=GuestFixture\guestAccountEnter();
    $check($first['ok'] && $first['signedIn'], 'Guest creation starts a session');
    $until=$first['guest']['expiresAt'];
    $check(abs($until-time()-3*86400)<=1, 'Exactly 72 hours from server time');
    $auth=GuestFixture\mldsaOpen($writes[GuestFixture\HASHCOD_AUTH_COOKIE]['value']);
    $pass=$writes[GuestFixture\GUEST_ACCOUNT_PASS_COOKIE]['value'];
    $check($auth['exp']===$until && $auth['guestUntil']===$until && $auth['ca']===0 && $auth['email']==='Invitado', 'Bounded session and no free month');
    $create=json_decode($calls[0]->options[CURLOPT_POSTFIELDS],true);
    $check(strlen($create['password'])===64 && str_ends_with($create['email'],'@guest.hashcod.invalid') && $create['email_confirm']===true, 'Independent synthetic account with private random credentials');
    $check($create['app_metadata']['hashcod_pro']['until']===$until, 'Pro is a server-owned account grant');
    $check(!str_contains(json_encode($first),$create['password']) && !str_contains(json_encode($first),$create['email']), 'No internal credentials in response');
    $check($rates[0]===['auth-guest-create',3,86400], 'Creation rate cap');
    $check(isset($writes['hashcod_platform_period_v1']) && $writes['hashcod_platform_period_v1']['exp']<time(), 'No inherited browser entitlement');
    $_COOKIE[GuestFixture\HASHCOD_AUTH_COOKIE]=$writes[GuestFixture\HASHCOD_AUTH_COOKIE]['value'];
    $check(GuestFixture\hashcodAuthSession()['guestUntil']===$until, 'Real session revalidation accepts trusted guest metadata');
    $validCookie=$_COOKIE[GuestFixture\HASHCOD_AUTH_COOKIE];
    $tooLong=$auth; $tooLong['exp']=$until+1; $_COOKIE[GuestFixture\HASHCOD_AUTH_COOKIE]=GuestFixture\mldsaSeal($tooLong);
    $check(GuestFixture\hashcodAuthSession()===null, 'Guest auth cannot outlive its original deadline');
    $expired=$auth; $expired['guestUntil']=time()-1; $_COOKIE[GuestFixture\HASHCOD_AUTH_COOKIE]=GuestFixture\mldsaSeal($expired);
    $check(GuestFixture\hashcodAuthSession()===null, 'Expired guest cannot authorize a request');
    $_COOKIE[GuestFixture\HASHCOD_AUTH_COOKIE]=$validCookie;
    $check(GuestFixture\hashcodAuthTrialEnds()===null, 'No account-created 30-day grant');
    $check(GuestFixture\accountProLookup($user['id'])['until']===$until, 'Existing Pro lookup accepts guest grant');
    $check(GuestFixture\guestAccountEnter()['status']===409, 'Do not replace a signed-in account');
    unset($_COOKIE[GuestFixture\HASHCOD_AUTH_COOKIE]); $_COOKIE[GuestFixture\GUEST_ACCOUNT_PASS_COOKIE]=$pass;
    $before=count($calls); $writes=[];
    $resumed=GuestFixture\guestAccountEnter();
    $check($resumed['ok'] && $resumed['guest']['expiresAt']===$until && count($calls)===$before+1, 'Resume same account without a new window or POST');
    $check(!isset($writes[GuestFixture\GUEST_ACCOUNT_PASS_COOKIE]), 'Resume never extends pass');
    $status=503; $writes=[];
    $check(GuestFixture\guestAccountEnter()['status']===503 && $writes===[], 'Provider failure cannot create a session');
    $status=200; $user['banned_until']='2099-01-01';
    $check(!GuestFixture\guestAccountEnter()['ok'], 'Banned guest cannot resume'); unset($user['banned_until']);
    $user['app_metadata']['hashcod_guest']['until']++;
    $check(!GuestFixture\guestAccountEnter()['ok'], 'Changed or malformed metadata rejected');
    $_COOKIE[GuestFixture\GUEST_ACCOUNT_PASS_COOKIE]=substr($pass,0,-2).'xx';
    $check(GuestFixture\guestAccountEnter()['status']===403, 'Forged pass rejected');
    $_COOKIE[GuestFixture\GUEST_ACCOUNT_PASS_COOKIE]=GuestFixture\mldsaSeal(['kind'=>'guest-account-pass-v1','host'=>$host,'uid'=>'12345678-1234-4234-8234-123456789abc','until'=>time()-1]);
    $check(GuestFixture\guestAccountEnter()['status']===410, 'Expired pass cannot restart');
    $_COOKIE=[]; $allowed=false;
    $check(GuestFixture\guestAccountEnter()['status']===429, 'Rate cap enforced before provider creation');
    $allowed=true; putenv('HASHCOD_AUTH_SUPABASE_SERVICE_KEY');
    $check(GuestFixture\guestAccountEnter()['status']===503, 'Unconfigured desktop fails clearly');
    $check(GuestFixture\hashcodAuthGuestUntil(['user_metadata'=>['hashcod_guest'=>['issuedAt'=>time(),'until'=>time()+3*86400]]])===0, 'User metadata cannot grant visitor status');
    echo "PASS guest accounts: 72h server deadline, real Pro metadata, separate identity, bounded session, resume, no renewal/free month, outage, tampering, ban and rate cap. Provider/cookie transport is isolated.\n";
} finally { foreach(glob($temp.'/*') as $file)unlink($file);rmdir($temp); }
