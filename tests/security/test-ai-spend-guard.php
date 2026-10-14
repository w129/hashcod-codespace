<?php
// Spending guard for AI calls paid with the owner's keys: per-user and global daily quotas, Pro tier, kill switch, UTC rollover, wiring.
$root = dirname(__DIR__, 2); $n = 0;
function check($ok, string $name): void { global $n; if (!$ok) throw new RuntimeException('FAIL: ' . $name); $n++; }
putenv('L8_AI_ENV_DAILY_LIMIT=3'); putenv('L8_AI_ENV_DAILY_LIMIT_PRO=6'); putenv('L8_AI_ENV_GLOBAL_DAILY=10'); putenv('L8_AI_ENV_KILL');
// Isolate the new central monthly allowance while testing the original daily guard.
function platformPeriodData(): array { return ['token'=>'daily-limit-fixture']; }
function hcsCall(string $action,array $body): array { if($action!=='subscription.consume_ai')throw new RuntimeException('Unexpected cloud action');return ['status'=>200,'raw'=>'{"ok":true}']; }
require $root . '/ai-spend-guard.php';
$day = 1900000000; $u = fn() => 'user-' . bin2hex(random_bytes(6)); $ch = 'ch' . bin2hex(random_bytes(3));

$a = $u(); $r = []; for ($i = 0; $i < 4; $i++) $r[] = aiSpendGuard($ch, $a, false, $day);
check($r[0] === null && $r[1] === null && $r[2] === null && $r[3]['code'] === 'ai_quota' && $r[3]['scope'] === 'user', 'usuario gratuito: 3 llamadas pasan, la 4a se corta (limite diario)');
check($r[3]['retry_after'] >= 60 && $r[3]['retry_after'] <= 86400, 'indica cuanto falta para reintentar (hasta medianoche UTC)');
$b = $u(); check(aiSpendGuard($ch, $b, false, $day) === null, 'otro usuario no se ve afectado por el limite del primero');
$p = $u(); $ok = 0; for ($i = 0; $i < 8; $i++) $ok += aiSpendGuard($ch . 'p', $p, true, $day) === null ? 1 : 0;
check($ok === 6, 'usuario Pro: limite mas alto (6 en la prueba)');
check(aiSpendGuard($ch, $a, false, $day + 86400) === null, 'al cambiar de dia UTC el contador empieza de nuevo');
// global cap: 10 per channel/day in total
$gch = 'g' . bin2hex(random_bytes(3)); $pass = 0; for ($i = 0; $i < 14; $i++) { $res = aiSpendGuard($gch, $u(), false, $day); if ($res === null) $pass++; elseif ($i >= 10) check($res['scope'] === 'global', 'tope global alcanzado'); }
check($pass === 10, 'tope global: solo 10 llamadas pasan entre todos los usuarios (' . $pass . ')');
// kill switch
putenv('L8_AI_ENV_DAILY_LIMIT=0'); $k = aiSpendGuard('k' . bin2hex(random_bytes(3)), $u(), false, $day); check($k !== null && $k['scope'] === 'global', 'valor 0 = interruptor: bloquea todo uso de claves del servidor');
putenv('L8_AI_ENV_DAILY_LIMIT=3'); putenv('L8_AI_ENV_GLOBAL_DAILY=0'); check(aiSpendGuard('k2' . bin2hex(random_bytes(3)), $u(), false, $day) !== null, 'tope global 0 tambien bloquea'); putenv('L8_AI_ENV_GLOBAL_DAILY=10');
// invalid env values fall back to the safe defaults, never to "unlimited"
putenv('L8_AI_ENV_DAILY_LIMIT=abc'); check(aiSpendLimit('L8_AI_ENV_DAILY_LIMIT', 40) === 40, 'valor invalido: se usa el valor por defecto'); putenv('L8_AI_ENV_DAILY_LIMIT=-5'); check(aiSpendLimit('L8_AI_ENV_DAILY_LIMIT', 40) === 40, 'negativo: valor por defecto'); putenv('L8_AI_ENV_DAILY_LIMIT=999999999999'); check(aiSpendLimit('L8_AI_ENV_DAILY_LIMIT', 40) === 40, 'numero absurdo: valor por defecto'); putenv('L8_AI_ENV_DAILY_LIMIT=3');
// identity: the counter is keyed by a hash, never by the raw token/IP
check(aiSpendIdentity() !== '' && strpos(aiSpendIdentity(), '203.0.113') === false && preg_match('/^[pi]:[a-f0-9]{64}$/', aiSpendIdentity()) === 1, 'la identidad es un hash (sin IP ni token en claro)');
// wiring: server-key paths are guarded, user-owned auth is not counted
$ai = file_get_contents($root . '/ai-chat.php'); $or = file_get_contents($root . '/openrouter-chat.php');
check(strpos($ai, "strpos((string)(\$auth['auth_method'] ?? ''), 'env_') === 0") !== false && strpos($ai, "aiSpendGuard('aichat')") !== false && strpos($ai, 'ai-spend-guard.php') !== false, 'ai-chat: solo las llamadas con clave del servidor (env_*) pasan por el guardia');
check(strpos($or, "aiSpendGuard('openrouter')") !== false && strpos($or, "'Retry-After: '") !== false, 'openrouter-chat: guardia diario antes de llamar al proveedor');
check(strpos($ai, 'aiSpendGuard') < strpos($ai, 'aiChatCompleteOpenAI($meta'), 'ai-chat: el guardia corre ANTES de llamar al proveedor');
check(strpos($or, "aiSpendGuard('openrouter')") < strpos($or, '$result = openrouterChatRequest('), 'openrouter-chat: el guardia corre ANTES de la llamada al proveedor');
echo "OK ai-spend-guard: $n checks\n";

