<?php
declare(strict_types=1);
/**
 * /api/platform-habit — «Tu hora en Hashcod» (platform-habit-lib.php, docs/HABIT_PLANNER.md).
 *   GET                      → el plan, la racha, la fuerza, la semana y la próxima sesión.
 *   POST {plan: {...}}       → guarda el plan (hora, duración, días, zona, jornada, intención, personas).
 *   POST {plan: null}        → quita el plan y su historia.
 *   POST {checkin: true}     → si la ventana de la sesión está abierta AHORA (reloj del servidor), apunta el día.
 * Dueño: la cuenta con sesión o este navegador (el mismo que la bitácora y Horas pico).
 */
define('HCS_LIBRARY_ONLY', true);
require_once __DIR__ . '/hashcod-shared-cloud.php';
require_once __DIR__ . '/platform-habit-lib.php';

$method = (string)($_SERVER['REQUEST_METHOD'] ?? '');
if (!in_array($method, ['GET', 'POST'], true)) hcsJson(['ok' => false, 'error' => 'Method not allowed.'], 405);
if (!mldsaOriginAllowed()) hcsJson(['ok' => false, 'error' => 'Same-origin request required.'], 403);
if (isset($_SERVER['HTTP_SEC_FETCH_SITE']) && $_SERVER['HTTP_SEC_FETCH_SITE'] === 'cross-site') hcsJson(['ok' => false, 'error' => 'Same-origin request required.'], 403);
securityBootstrap('api');
$rate = securityRateAllowSliding('platform_habit_' . strtolower($method), 40, 60);
if (empty($rate['allowed'])) hcsJson(['ok' => false, 'error' => 'Demasiados intentos. Espera un minuto.'], 429);

$owner = habitOwner();
try {
    if ($method === 'GET') hcsJson(['ok' => true] + habitView($owner));
    $body = hcsBody();
    if (array_key_exists('plan', $body)) {
        $body['plan'] === null ? habitClear($owner) : habitSavePlan($owner, $body['plan']);
        hcsJson(['ok' => true, 'saved' => true] + habitView($owner));
    }
    if (($body['checkin'] ?? null) === true) {
        [$counted, $milestone] = habitCheckin($owner);
        hcsJson(['ok' => true, 'counted' => $counted, 'milestone' => $milestone] + habitView($owner));
    }
    hcsJson(['ok' => false, 'error' => 'Petición no reconocida.'], 400);
} catch (HabitInvalid $e) {
    hcsJson(['ok' => false, 'error' => $e->getMessage()], 400);
} catch (Throwable $e) {
    error_log('[habit] ' . get_class($e));
    hcsJson(['ok' => false, 'error' => 'Tu hora no está disponible ahora. Intenta de nuevo.'], 503);
}
