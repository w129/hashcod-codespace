<?php
declare(strict_types=1);
/**
 * /api/sherlock — username search across social networks with Sherlock (sherlock-lib.php).
 *   GET                      → {available, job: last search of this account | null}
 *   GET ?job=sh_…            → {job} (only the account's own)
 *   POST {action: start, username} → {job}   (6 an hour, one at a time per account)
 * Same origin (X-Requested-With) for POST, signed-in account.
 */
define('HCS_LIBRARY_ONLY', true);
require_once __DIR__ . '/hashcod-shared-cloud.php';
require_once __DIR__ . '/sherlock-lib.php';
if (!function_exists('mldsaOriginAllowed')) require_once __DIR__ . '/mldsa-access.php';

$method = strtoupper((string)($_SERVER['REQUEST_METHOD'] ?? 'GET'));
try {
    securityBootstrap('api');
    require_once __DIR__ . '/platform-auth-lib.php';
    $session = hashcodAuthSession();
    if ($session === null) hcsJson(['ok' => false, 'code' => 'signin_required', 'error' => 'Inicia sesión con tu cuenta para usar Sherlock.'], 401);
    $uid = (string)$session['uid'];
    $pdo = constanciaDb();
    if ($method === 'GET') {
        $id = (string)($_GET['job'] ?? '');
        if ($id !== '') {
            $job = preg_match('/^sh_[a-f0-9]{24}$/', $id) ? sherlockJobGet($pdo, $id) : null;
            if (!$job || !hash_equals((string)$job['uid'], $uid)) hcsJson(['ok' => false, 'error' => 'Búsqueda no encontrada.'], 404);
            hcsJson(['ok' => true, 'job' => sherlockJobPublic($job)]);
        }
        $last = sherlockLastJob($pdo, $uid);
        hcsJson(['ok' => true, 'available' => sherlockAvailable(), 'job' => $last ? sherlockJobPublic($last) : null]);
    }
    if ($method !== 'POST') hcsJson(['ok' => false, 'error' => 'Method not allowed.'], 405);
    if (!mldsaOriginAllowed() || strcasecmp((string)($_SERVER['HTTP_X_REQUESTED_WITH'] ?? ''), 'XMLHttpRequest') !== 0) hcsJson(['ok' => false, 'error' => 'Same-origin request required.'], 403);
    $body = hcsBody();
    if ((string)($body['action'] ?? '') !== 'start') hcsJson(['ok' => false, 'error' => 'Acción no válida.'], 400);
    $username = sherlockCheckUsername((string)($body['username'] ?? ''));
    if (!preg_match('/^[A-Za-z0-9_.-]+$/', $username)) hcsJson(['ok' => false, 'error' => $username], 422);
    if (!sherlockAvailable()) hcsJson(['ok' => false, 'code' => 'unavailable', 'error' => 'Sherlock no está instalado en este servidor.'], 503);
    if (sherlockRunningCount($pdo, $uid) > 0) hcsJson(['ok' => false, 'code' => 'running', 'error' => 'Ya tienes una búsqueda en marcha. Espera a que termine.'], 409);
    if (sherlockRunningCount($pdo) >= SHERLOCK_MAX_RUNNING) hcsJson(['ok' => false, 'code' => 'busy', 'error' => 'Hay muchas búsquedas en marcha ahora mismo. Inténtalo en un minuto.'], 429);
    $rate = securityRateAllowSliding('sherlock', 6, 3600, $uid);
    if (empty($rate['allowed'])) hcsJson(['ok' => false, 'code' => 'rate', 'error' => 'Has hecho 6 búsquedas en la última hora. Vuelve a intentarlo más tarde.'], 429);
    $id = 'sh_' . bin2hex(random_bytes(12));
    $now = time();
    $pdo->prepare('INSERT INTO sherlock_jobs (id, uid, username, status, checked, total, found, created_at, updated_at) VALUES (?, ?, ?, \'running\', 0, 0, \'[]\', ?, ?)')
        ->execute([$id, $uid, $username, $now, $now]);
    if (!sherlockSpawn($id)) { sherlockJobUpdate($pdo, $id, ['status' => 'failed', 'error' => 'No se pudo iniciar la búsqueda.']); hcsJson(['ok' => false, 'error' => 'No se pudo iniciar la búsqueda.'], 500); }
    hcsJson(['ok' => true, 'job' => sherlockJobPublic(sherlockJobGet($pdo, $id))]);
} catch (Throwable $e) {
    error_log('[sherlock] ' . $e->getMessage());
    hcsJson(['ok' => false, 'error' => 'No se pudo completar la acción.'], 500);
}
