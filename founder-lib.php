<?php
declare(strict_types=1);
if (!defined('HCS_LIBRARY_ONLY')) define('HCS_LIBRARY_ONLY',true);
require_once __DIR__.'/hashcod-shared-cloud.php';
require_once __DIR__.'/tokenization-lib.php';

function founderCloud(string $action,array $body): array {
    $response=hcsCall($action,$body);
    $data=json_decode($response['raw'],true);
    if (!is_array($data)) return ['status'=>503,'data'=>['ok'=>false,'error'=>'Servicio temporalmente no disponible.']];
    if($response['status']>=500) $data=['ok'=>false,'error'=>'Servicio temporalmente no disponible.'];
    return ['status'=>$response['status'],'data'=>$data];
}
function founderSavePeriod(array $data): void {
    if(empty($data['ok'])||!is_string($data['token']??null)||!preg_match('/^[a-f0-9-]{36}\.[a-f0-9]{64}$/D',$data['token'])||!in_array($data['state']??'', ['choose','active','expired'],true)) hcsJson(['ok'=>false,'error'=>'No se pudo confirmar la sesión.'],503);
    mldsaCookie('hashcod_platform_period_v1',mldsaSeal(['kind'=>'platform-period-v1','host'=>mldsaHost(),'token'=>$data['token'],'state'=>$data['state'],'days'=>$data['days'],'expiresAt'=>$data['expiresAt'],'proExpiresAt'=>($data['subscription']['tier']??'')==='pro'?(int)($data['subscription']['expiresAt']??0):0]),time()+5*365*86400);
}
function founderIdentity(): array {
    $result=founderCloud('period.status',['token'=>(string)(platformPeriodData()['token']??'')]);
    if(empty($result['data']['ok'])) hcsJson($result['data'],$result['status']);
    founderSavePeriod($result['data']);
    return $result['data'];
}
function founderCsrf(string $token): string {
    return mldsaSeal(['kind'=>'founder-csrf','host'=>mldsaHost(),'identity'=>hash('sha256',$token),'expiresAt'=>time()+3600]);
}
function founderCsrfAllowed(string $token): bool {
    $raw=(string)($_SERVER['HTTP_X_CSRF_TOKEN']??'');if(strlen($raw)>2048)return false;
    $value=mldsaOpen($raw);
    return is_array($value)&&($value['kind']??'')==='founder-csrf'&&hash_equals((string)($value['host']??''),mldsaHost())&&hash_equals((string)($value['identity']??''),hash('sha256',$token))&&(int)($value['expiresAt']??0)>time();
}
function founderAdminAuthorized(): bool {
    $token=(string)(platformPeriodData()['token']??'');$ticket=tokenizationAdminTicket();
    if($token===''||$ticket==='') return false;
    $result=founderCloud('founder.admin',['token'=>$token,'adminTicket'=>$ticket]);
    return $result['status']===200&&!empty($result['data']['ok']);
}
function founderWhatsapp(bool $founder,string $reference): string {
    return 'https://wa.me/18294721257?text='.rawurlencode('Hola, quiero el plan '.($founder?'Fundador US$10':'Hashcod Pro US$20').'/mes. Referencia de activación: '.$reference.'. Confírmame disponibilidad y pago mensual.');
}
