<?php
declare(strict_types=1);
define('HCS_LIBRARY_ONLY', true);
require_once __DIR__ . '/hashcod-shared-cloud.php';
require_once __DIR__ . '/tokenization-lib.php';
require_once __DIR__ . '/admin-device.php';
require_once __DIR__ . '/secrets.php';
require_once __DIR__ . '/shared-kv.php';
if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'POST') hcsJson(['ok' => false, 'error' => 'Method not allowed.'], 405);
// Accounts may only *send* a request. The private requests area (auth/list/update/logout) exists only in
// the admin dashboard, so it needs the administrator credential in addition to the area key (checked below).
if (!mldsaOriginAllowed() || ($_SERVER['HTTP_SEC_FETCH_SITE'] ?? '') === 'cross-site'
    || strcasecmp((string)($_SERVER['HTTP_X_REQUESTED_WITH'] ?? ''), 'XMLHttpRequest') !== 0) hcsJson(['ok' => false, 'error' => 'Same-origin request required.'], 403);
securityBootstrap('api');
if ((int)($_SERVER['CONTENT_LENGTH'] ?? 0) > 16384) hcsJson(['ok' => false, 'error' => 'Request too large.'], 413);
$raw = file_get_contents('php://input', false, null, 0, 16385);
if (!is_string($raw) || strlen($raw) > 16384) hcsJson(['ok' => false, 'error' => 'Request too large.'], 413);
$body = json_decode($raw, true);
if (!is_array($body)) hcsJson(['ok' => false, 'error' => 'Invalid JSON.'], 400);
$action = $body['action'] ?? '';
if (!in_array($action, ['submit', 'open', 'auth', 'list', 'update', 'link', 'logout'], true)) hcsJson(['ok' => false, 'error' => 'Unsupported action.'], 400);
if ($action === 'submit') platformPeriodGuard();
elseif (!adminCredentialAuthorized()) hcsJson(['ok' => false, 'code' => 'admin_required', 'error' => 'El área de solicitudes solo está disponible en el panel de administración.'], 403);
$rate = securityRateAllowSliding('tokenization_' . $action, $action === 'auth' ? 6 : ($action === 'open' ? 30 : 60), 60);
if (empty($rate['allowed'])) hcsJson(['ok' => false, 'error' => 'Demasiados intentos. Espera un minuto.'], 429);
if ($action === 'logout') {
    mldsaCookie('hashcod_tokenization_admin_v1', '', time() - 3600);
    hcsJson(['ok' => true]);
}
// Never accept platform identity or administrative tickets from browser JSON. Accounts send their own period;
// the administrator (no platform period in the dashboard) uses the server's technical period instead.
if ($action === 'submit') $forward = ['token' => (string)(platformPeriodData()['token'] ?? '')];
else {
    $serviceToken = tokenizationServicePeriodToken();
    if ($serviceToken === '') hcsJson($action === 'open'
        ? ['ok' => true, 'open' => false, 'code' => 'service_unavailable', 'reason' => 'El servicio de solicitudes no respondió ahora.']
        : ['ok' => false, 'error' => 'El servicio de solicitudes no respondió ahora. Intenta de nuevo.'], $action === 'open' ? 200 : 503);
    $forward = ['token' => $serviceToken];
}
$servicePeriod = hash('sha256', $forward['token']);
/** The area cookie's edge ticket, only if it was issued for the period used now (else ''). */
$currentTicket = static function () use ($servicePeriod): string {
    $data = mldsaOpen((string)($_COOKIE['hashcod_tokenization_admin_v1'] ?? ''));
    return is_array($data) && hash_equals($servicePeriod, (string)($data['period'] ?? '')) ? tokenizationAdminTicket() : '';
};
/** Seals the edge's admin ticket into the HttpOnly area cookie; false if the edge answer is malformed. */
$sealTicket = static function (array $data) use ($servicePeriod): bool {
    if (!is_string($data['adminTicket'] ?? null) || strlen($data['adminTicket']) > 4096
        || !is_int($data['expiresAt'] ?? null) || $data['expiresAt'] <= time() || $data['expiresAt'] > time() + 1000) return false;
    mldsaCookie('hashcod_tokenization_admin_v1', mldsaSeal(['kind' => 'tokenization-admin-v1', 'host' => mldsaHost(), 'period' => $servicePeriod, 'ticket' => $data['adminTicket'], 'expiresAt' => $data['expiresAt']]), $data['expiresAt']);
    return true;
};
if ($action === 'open') {
    // The administrator opens the area without typing anything: the server unlocks it with the area key kept
    // in Railway (HASHCOD_TOKENIZATION_AREA_KEY). Without that variable the panel still shows the uploaded
    // files; only the contact data of the requests waits for the key.
    $ticket = mldsaOpen((string)($_COOKIE['hashcod_tokenization_admin_v1'] ?? ''));
    if ($currentTicket() !== '') hcsJson(['ok' => true, 'open' => true, 'expiresAt' => (int)($ticket['expiresAt'] ?? 0)]);
    $areaKey = trim((string)secretGet('HASHCOD_TOKENIZATION_AREA_KEY', function_exists('envValue') ? envValue('HASHCOD_TOKENIZATION_AREA_KEY') : (getenv('HASHCOD_TOKENIZATION_AREA_KEY') ?: '')));
    if ($areaKey === '') hcsJson(['ok' => true, 'open' => false, 'code' => 'area_key_missing',
        'reason' => 'Para mostrar aquí también el correo, el teléfono y el estado de cada solicitud sin pedir clave, agrega HASHCOD_TOKENIZATION_AREA_KEY (la clave del área) en Railway.']);
    $result = tokenizationWorker('auth', $forward + ['key' => $areaKey]);
    if (empty($result['data']['ok']) || !$sealTicket($result['data'])) hcsJson(['ok' => true, 'open' => false, 'code' => 'area_unavailable',
        'reason' => is_string($result['data']['error'] ?? null) && $result['data']['error'] !== 'Clave incorrecta.' ? $result['data']['error'] : 'La clave del área configurada en Railway no es válida.']);
    hcsJson(['ok' => true, 'open' => true, 'expiresAt' => $result['data']['expiresAt']]);
}
if ($action === 'submit') {
    platformPaidGuard();
    $session = hashcodAuthSession();
    if (!$session || !empty($session['guestUntil'])) hcsJson(['ok' => false, 'error' => 'Inicia sesión con tu cuenta.'], 401);
    $ticketClock = ['received' => (int)floor(microtime(true) * 1000)];   // pasos del Issue ticket (issue-ticket-lib.php)
    $attempt = securityRateAllowSliding('tokenization_xudni_' . $session['uid'], 8, 60);
    if (empty($attempt['allowed'])) hcsJson(['ok' => false, 'error' => 'Espera un minuto antes de volver a verificar tu xu.dni.'], 429);
    // The proxy test has no Supabase account store. The hatch is off unless both the test
    // environment and an explicit fixture uid are set; production never sets APP_ENV=test.
    $fixtureUid = getenv('APP_ENV') === 'test' ? (string)getenv('HASHCOD_TOKENIZATION_FIXTURE_UID') : '';
    $fixtureKey = is_string($body['privateKey'] ?? null) && hash_equals('tokenization-fixture-key', $body['privateKey']);
    if (!($fixtureUid !== '' && hash_equals($fixtureUid, $session['uid']) && $fixtureKey)) {
        require_once __DIR__ . '/pq-accounts-lib.php';
        $credential = pqAccountsVerifyCredential($body['privateKey'] ?? null, $session['uid']);
        if (!$credential['ok']) hcsJson(['ok' => false, 'error' => 'El xu.dni no corresponde a la cuenta que inició sesión.'], 403);
    }
    $ticketClock['identity'] = (int)floor(microtime(true) * 1000);
    foreach (['id', 'code'] as $name) $forward[$name] = is_string($body[$name] ?? null) ? $body[$name] : '';
    // Optional AI provenance: only a small object with known keys is forwarded (the edge validates it again).
    if (is_array($body['aiProvenance'] ?? null) && strlen((string)json_encode($body['aiProvenance'])) <= 2048) {
        $forward['aiProvenance'] = array_intersect_key($body['aiProvenance'], array_flip(['aiUse', 'generator', 'humanContribution', 'promptSha512']));
    }
} elseif ($action === 'auth') {
    $forward['key'] = is_string($body['key'] ?? null) ? $body['key'] : '';
} else {
    $forward['adminTicket'] = $currentTicket();
    if ($forward['adminTicket'] === '') hcsJson(['ok' => false, 'error' => 'Introduce la clave para ver las solicitudes.'], 403);
    if ($action === 'link') {
        // Only a constancia that exists and is vigente in this issuer's register can be linked to a request.
        $number = is_string($body['constancia'] ?? null) ? $body['constancia'] : '';
        if (!preg_match('/^HC-\d{4}-\d{6}$/D', $number)) hcsJson(['ok' => false, 'error' => 'Número de constancia incorrecto.'], 400);
        require_once __DIR__ . '/constancia-lib.php';
        try {
            $st = constanciaDb()->prepare('SELECT status FROM constancias WHERE number = ?');
            $st->execute([$number]);
            $found = $st->fetchColumn();
        } catch (Throwable) { hcsJson(['ok' => false, 'error' => 'No se pudo consultar el registro de constancias.'], 503); }
        if ($found !== 'vigente') hcsJson(['ok' => false, 'error' => 'Esa constancia no existe o está revocada.'], 404);
        $forward['id'] = is_string($body['id'] ?? null) ? $body['id'] : '';
        $forward['constancia'] = $number;
    } elseif ($action === 'update') {
        foreach (['id', 'status', 'expectedStatus'] as $name) $forward[$name] = is_string($body[$name] ?? null) ? $body[$name] : '';
    } else {
        $forward['offset'] = is_int($body['offset'] ?? null) ? $body['offset'] : 0;
    }
}
if ($action === 'submit') {
    $response = hcsCall('tokenization.submit', $forward);
    $result = json_decode($response['raw'], true);
    if (!empty($result['ok']) && is_string($result['request']['id'] ?? null)) {
        try { require_once __DIR__.'/hashcod-market-lib.php'; hmAssetOwnerRemember($result['request']['id'], $session['uid'], $forward['id']); }
        catch (Throwable $error) { error_log('[market-assets] owner binding unavailable'); }
        // Índice automático de la tokenización en el Mercado (hashcod-market-tokenization.php): nace en 100 con la solicitud.
        $ticketClock['queued'] = (int)floor(microtime(true) * 1000);
        $marketIndexed = false;
        try { tokIndexRecord($result['request']['id'], ['status' => (string)($result['request']['status'] ?? 'pending'), 'at' => $result['request']['createdAt'] ?? null, 'uid' => $session['uid']]); $marketIndexed = true; }
        catch (Throwable $error) { error_log('[market-tokenization] index unavailable: ' . get_class($error)); }
        // Issue ticket: lo emite el servidor aquí mismo, con los datos del registro de archivos y de la sesión (nunca del navegador).
        try {
            require_once __DIR__ . '/issue-ticket-submit.php';
            $result['ticket'] = itkIssueForSubmission($result['request'], $forward['id'], $session, $ticketClock, $marketIndexed);
        } catch (Throwable $error) { error_log('[issue-ticket] not issued: ' . get_class($error)); $result['ticket'] = null; }
        $rental = hashcodAuthRentalActive($session);
        $result['canIssue'] = $rental !== null;
        $result['rental'] = $rental;
        hcsJson($result, $response['status'] >= 200 && $response['status'] < 300 ? $response['status'] : 200);
    }
    hcsForwardResponse($response);
}
$result = tokenizationWorker($action, $forward);
$data = $result['data'];
// Cada avance de la tokenización mueve su índice del Mercado; la lista del administrador sincroniza todos (también los antiguos).
if (!empty($data['ok']) && in_array($action, ['update', 'link', 'list'], true)) {
    try {
        require_once __DIR__ . '/hashcod-market-lib.php';
        if ($action === 'update' && is_array($data['request'] ?? null)) tokIndexRecord((string)$data['request']['id'], ['status' => $data['request']['status'] ?? null, 'at' => $data['request']['updatedAt'] ?? null]);
        if ($action === 'link' && is_array($data['request'] ?? null)) tokIndexRecord((string)$data['request']['id'], ['constancia' => $data['request']['constanciaNumber'] ?? null, 'at' => $data['request']['updatedAt'] ?? null]);
        if ($action === 'list' && is_array($data['requests'] ?? null)) tokIndexSync($data['requests']);
    } catch (Throwable $error) { error_log('[market-tokenization] index sync unavailable: ' . get_class($error)); }
    // El log del Issue ticket de esa solicitud suma el paso (solo se añade; los tickets anteriores a esta función no tienen log).
    if (in_array($action, ['update', 'link'], true) && is_array($data['request'] ?? null) && is_string($data['request']['id'] ?? null)) {
        try {
            require_once __DIR__ . '/issue-ticket-lib.php';
            if ($action === 'update') itkRecordStatus($data['request']['id'], (string)($data['request']['status'] ?? ''));
            elseif (is_string($data['request']['constanciaNumber'] ?? null) && preg_match('/^HC-\d{4}-\d{6}$/D', $data['request']['constanciaNumber'])) itkAppend($data['request']['id'], 'constancia', 'Constancia vinculada', 'Constancia ' . $data['request']['constanciaNumber']);
        } catch (Throwable $error) { error_log('[issue-ticket] log step unavailable: ' . get_class($error)); }
    }
}
if ($action === 'auth' && !empty($data['ok']) && !$sealTicket($data)) hcsJson(['ok' => false, 'error' => 'No se pudo verificar el acceso.'], 503);
unset($data['adminTicket']);
hcsJson($data, $result['status']);
