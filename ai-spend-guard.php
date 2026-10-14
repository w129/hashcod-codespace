<?php
/**
 * Spending guard for AI calls paid with the OWNER's keys (env/server keys). A visitor must not be able to turn a provider key into an open bill.
 * Daily quotas (UTC), counted atomically across replicas when Redis is configured (l8CacheInc):
 *   L8_AI_ENV_DAILY_LIMIT       per user (platform-period token, else IP)   default 40    free period
 *   L8_AI_ENV_DAILY_LIMIT_PRO   per user with Hashcod Pro                   default 200
 *   L8_AI_ENV_GLOBAL_DAILY      all users together                          default 1000
 * A value of 0 blocks every call that uses a server key (kill switch). Calls with the USER's own key/OAuth are not counted here (they pay).
 */
require_once __DIR__ . '/cache.php';

function aiSpendLimit(string $name, int $default): int {
    $v = getenv($name); if ($v === false || trim($v) === '' || !preg_match('/^\d{1,7}$/', trim($v))) return $default;
    return (int)trim($v);
}

function aiSpendIdentity(): string {
    if (function_exists('platformPeriodData')) { $d = platformPeriodData(); if (is_array($d) && !empty($d['token']) && is_string($d['token'])) return 'p:' . hash('sha256', $d['token']); }
    return 'i:' . hash('sha256', function_exists('securityClientIp') ? securityClientIp() : (string)($_SERVER['REMOTE_ADDR'] ?? ''));
}

/** @return array|null null = allowed; otherwise ['code'=>'ai_quota','error'=>string,'retry_after'=>int,'scope'=>'user'|'global'] */
function aiSpendGuard(string $channel = 'ai', ?string $identity = null, ?bool $pro = null, ?int $now = null): ?array {
    $now = $now ?? time(); $day = gmdate('Ymd', $now); $retry = max(60, 86400 - ($now % 86400));
    $pro = $pro ?? (function_exists('platformProActive') && platformProActive());
    $user = $pro ? aiSpendLimit('L8_AI_ENV_DAILY_LIMIT_PRO', 200) : aiSpendLimit('L8_AI_ENV_DAILY_LIMIT', 40);
    $global = aiSpendLimit('L8_AI_ENV_GLOBAL_DAILY', 1000);
    $deny = fn(string $scope, string $msg) => ['code' => 'ai_quota', 'error' => $msg, 'retry_after' => $retry, 'scope' => $scope];
    if ($user === 0 || $global === 0) return $deny('global', 'El asistente con IA del servidor está desactivado por ahora.');
    if (l8CacheInc("aispend:$channel:$day:global", 1, 90000) > $global) return $deny('global', 'Se alcanzó el límite diario del asistente con IA. Vuelve mañana o conecta tu propia cuenta.');
    $id = $identity ?? aiSpendIdentity();
    if (l8CacheInc("aispend:$channel:$day:" . hash('sha256', $id), 1, 90000) > $user) return $deny('user', 'Alcanzaste tu límite diario del asistente con IA. Vuelve mañana o conecta tu propia cuenta.');
    // Monthly included allowance is shared across channels and desktop/hosted replicas.
    if ($pro) return aiSpendMonthlyGuard();
    return null;
}

function aiSpendMonthlyGuard(): ?array {
    $deny=['code'=>'ai_quota','error'=>'No se pudo confirmar tu cuota de IA. Inténtalo de nuevo.','retry_after'=>60,'scope'=>'user'];
    $data=function_exists('platformPeriodData')?platformPeriodData():null;
    $token=is_array($data)&&is_string($data['token']??null)?$data['token']:'';
    if($token==='')return $deny;
    if(!function_exists('hcsCall')) {if(!defined('HCS_LIBRARY_ONLY'))define('HCS_LIBRARY_ONLY',true);require_once __DIR__.'/hashcod-shared-cloud.php';}
    $response=hcsCall('subscription.consume_ai',['token'=>$token]);
    $result=json_decode($response['raw'],true);
    if(is_array($result)&&!empty($result['ok']))return null;
    if($response['status']===429)$deny['error']='Alcanzaste tus 25 solicitudes de IA de este mes UTC. Conecta tu propia clave o espera al mes siguiente.';
    return $deny;
}

