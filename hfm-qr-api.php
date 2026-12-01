<?php
declare(strict_types=1);
define('HCS_LIBRARY_ONLY', true);
require_once __DIR__ . '/hashcod-shared-cloud.php';
require_once __DIR__ . '/platform-period-lib.php';
require_once __DIR__ . '/hfm-qr-lib.php';
securityBootstrap('api');
header('Cache-Control: no-store');
header('Referrer-Policy: no-referrer');
if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'POST') hcsJson(['ok'=>false,'error'=>'Method not allowed'],405);
if (!mldsaOriginAllowed() || in_array($_SERVER['HTTP_SEC_FETCH_SITE'] ?? '', ['cross-site','same-site'], true)) hcsJson(['ok'=>false,'error'=>'Same-origin request required'],403);
$parsed=securityReadJsonBody(HFM_QR_MAX*6+4096);
if (empty($parsed['ok'])) hcsJson(['ok'=>false,'error'=>'Documento demasiado grande o inválido.'],400);
$body=$parsed['data'];
if (($body['action'] ?? '') === 'issue') {
    platformPeriodGuard(false);
    $rate=securityRateAllowSliding('hfm_qr_issue', 20, 60);
    if (empty($rate['allowed'])) hcsJson(['ok'=>false,'error'=>'Demasiados QR. Intenta de nuevo en un minuto.'],429);
    $doc=$body['doc'] ?? null; $name=$body['name'] ?? null;
    if (!is_string($doc) || strlen($doc)>HFM_QR_MAX || !is_string($name) || strlen($name)>240 || !preg_match('/\.(md|markdown)$/iD',$name) || preg_match('/[\x00-\x1f\x7f]/',$name)) hcsJson(['ok'=>false,'error'=>'Selecciona un Markdown de hasta 256 KiB.'],400);
    $result=hfmQrIssue($name,$doc,($body['dark'] ?? false)===true);
    if (!$result) hcsJson(['ok'=>false,'error'=>'El almacenamiento temporal no está disponible.'],503);
    hcsJson(['ok'=>true]+$result);
}
if (($body['action'] ?? '') === 'read') {
    $rate=securityRateAllowSliding('hfm_qr_read',60,60);
    if (empty($rate['allowed'])) hcsJson(['ok'=>false,'error'=>'Demasiados intentos.'],429);
    $token=$body['token'] ?? '';
    $data=is_string($token)?hfmQrRead($token):null;
    if (!$data) hcsJson(['ok'=>false,'error'=>'Este QR ha vencido o no existe. Solicita uno nuevo.'],410);
    hcsJson(['ok'=>true,'document'=>$data]);
}
hcsJson(['ok'=>false,'error'=>'Acción inválida'],400);
