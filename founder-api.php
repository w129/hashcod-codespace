<?php
declare(strict_types=1);
require_once __DIR__.'/founder-lib.php';
securityBootstrap('api');
$method=$_SERVER['REQUEST_METHOD']??'GET';
if(!in_array($method,['GET','POST'],true))hcsJson(['ok'=>false,'error'=>'Método no permitido.'],405);
if(($method==='POST'||isset($_SERVER['HTTP_ORIGIN']))&&!mldsaOriginAllowed())hcsJson(['ok'=>false,'error'=>'Se requiere una solicitud del mismo sitio.'],403);
if(($_SERVER['HTTP_SEC_FETCH_SITE']??'')==='cross-site')hcsJson(['ok'=>false,'error'=>'Se requiere una solicitud del mismo sitio.'],403);
$rate=securityRateAllowSliding('hashcod_founder',60,60);
if(empty($rate['allowed']))hcsJson(['ok'=>false,'error'=>'Demasiadas solicitudes. Espera un momento.'],429);
if((int)($_SERVER['CONTENT_LENGTH']??0)>4096)hcsJson(['ok'=>false,'error'=>'Solicitud demasiado grande.'],413);
$identity=founderIdentity();$token=$identity['token'];
$forward=['token'=>$token];
if($method==='GET') {
    $result=founderCloud('founder.status',$forward);$data=$result['data'];
    if(!empty($data['ok'])) {$data['reference']=$identity['reference'];$data['subscription']=$identity['subscription'];$data['csrfToken']=founderCsrf($token);$data['whatsappUrl']=founderWhatsapp($data['requestedFounder']===true,$data['reference']);}
    hcsJson($data,$result['status']);
}
if(!founderCsrfAllowed($token))hcsJson(['ok'=>false,'error'=>'Actualiza la página antes de continuar.'],403);
if(stripos((string)($_SERVER['CONTENT_TYPE']??''),'application/json')!==0)hcsJson(['ok'=>false,'error'=>'Solicitud incorrecta.'],415);
$raw=file_get_contents('php://input',false,null,0,4097);
$body=is_string($raw)&&strlen($raw)<=4096?json_decode($raw,true):null;
if(!is_array($body)||!is_string($body['action']??null))hcsJson(['ok'=>false,'error'=>'Solicitud incorrecta.'],400);
$action=$body['action'];
if(!in_array($action,['register','redeem','invite','auth','admin','set_open','issue','cancel','trial'],true))hcsJson(['ok'=>false,'error'=>'Acción incorrecta.'],400);
if($action==='auth') {
    if(!is_string($body['key']??null)||strlen($body['key'])>256)hcsJson(['ok'=>false,'error'=>'Clave incorrecta.'],400);
    // Reuse the existing server admin authenticator and revision-bound ticket.
    $period=founderCloud('period.free',$forward);
    if(empty($period['data']['ok']))hcsJson($period['data'],$period['status']);
    founderSavePeriod($period['data']);
    $result=founderCloud('tokenization.auth',$forward+['key'=>$body['key']]);$data=$result['data'];
    if(!empty($data['ok'])&&is_string($data['adminTicket']??null)&&strlen($data['adminTicket'])<=4096&&is_int($data['expiresAt']??null))mldsaCookie('hashcod_tokenization_admin_v1',mldsaSeal(['kind'=>'tokenization-admin-v1','host'=>mldsaHost(),'ticket'=>$data['adminTicket'],'expiresAt'=>$data['expiresAt']]),$data['expiresAt']);
    unset($data['adminTicket']);hcsJson($data,$result['status']);
}
if(in_array($action,['admin','set_open','issue','cancel'],true)) {
    $ticket=tokenizationAdminTicket();if($ticket==='')hcsJson(['ok'=>false,'error'=>'Se requiere acceso administrativo.'],403);
    $forward['adminTicket']=$ticket;
}
$cloud='founder.'.$action;
if($action==='register') {
    $source=$body['utm_source']??'directo';
    if(!is_string($source)||!preg_match('/^[A-Za-z0-9_-]{1,40}$/D',$source))hcsJson(['ok'=>false,'error'=>'Origen incorrecto.'],400);
    $forward['utm_source']=$source;
    if(isset($body['invite'])){if(!is_string($body['invite'])||!preg_match('/^[a-f0-9]{64}$/D',$body['invite']))hcsJson(['ok'=>false,'error'=>'Invitación incorrecta.'],400);$forward['invite']=$body['invite'];}
}
if($action==='redeem'){if(!is_string($body['code']??null)||!preg_match('/^[0-9]{6}$/D',$body['code']))hcsJson(['ok'=>false,'error'=>'Introduce tu código de 6 dígitos.'],400);$forward['code']=$body['code'];$cloud='subscription.redeem';}
if($action==='set_open'){if(!is_bool($body['open']??null))hcsJson(['ok'=>false,'error'=>'Estado incorrecto.'],400);$forward['open']=$body['open'];}
if($action==='issue'||$action==='cancel') {
    if(!is_string($body['reference']??null)||!preg_match('/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/D',$body['reference']))hcsJson(['ok'=>false,'error'=>'Referencia incorrecta.'],400);
    $forward['reference']=$body['reference'];
    if($action==='issue') {if(($body['confirmedPayment']??null)!==true)hcsJson(['ok'=>false,'error'=>'Confirma el pago antes de emitir el código.'],400);$forward['plan']='monthly';$forward['offer']='registered';$cloud='subscription.issue';}
}
if($action==='trial')$cloud='period.free';
$result=founderCloud($cloud,$forward);$data=$result['data'];
if(!empty($data['ok'])&&($action==='redeem'||$action==='trial')) {
    $period=founderCloud('period.status',['token'=>$token]);if(empty($period['data']['ok']))hcsJson($period['data'],$period['status']);founderSavePeriod($period['data']);$data['subscription']=$period['data']['subscription'];unset($data['token']);
}
if(!empty($data['ok'])&&$action==='register')$data['whatsappUrl']=founderWhatsapp($data['requestedFounder']===true,$identity['reference']);
hcsJson($data,$result['status']);
