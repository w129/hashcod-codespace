<?php
declare(strict_types=1);
define('HCS_LIBRARY_ONLY', true);
require_once __DIR__ . '/hashcod-shared-cloud.php';
require_once __DIR__ . '/platform-period-lib.php';
require_once __DIR__ . '/account-pro-lib.php';

$method = strtoupper((string)($_SERVER['REQUEST_METHOD'] ?? 'GET'));
if (!in_array($method, ['GET', 'POST'], true)) hcsJson(['ok' => false, 'error' => 'Method not allowed.'], 405);
if (($method === 'POST' || isset($_SERVER['HTTP_ORIGIN'])) && !mldsaOriginAllowed()) hcsJson(['ok' => false, 'error' => 'Same-origin request required.'], 403);
if (isset($_SERVER['HTTP_SEC_FETCH_SITE']) && $_SERVER['HTTP_SEC_FETCH_SITE'] === 'cross-site') hcsJson(['ok' => false, 'error' => 'Same-origin request required.'], 403);
if ((int)($_SERVER['CONTENT_LENGTH'] ?? 0) > 2048) hcsJson(['ok' => false, 'error' => 'Request too large.'], 413);
securityBootstrap('api');
if ($method === 'POST') policyConsentGuard();
$stored = platformPeriodData();
$body = $method === 'POST' ? hcsBody() : [];
$freeEntry = $method === 'POST' && ($body['entry'] ?? null) === 'free';
if ($method === 'POST' && !hashcodAuthOk()) hcsJson(['ok' => false, 'code' => 'auth_required', 'error' => 'Inicia sesión para entrar.'], 401);
$redeem = $method === 'POST' && ($body['entry'] ?? null) === 'pro';
// Identity is always taken from the signed HttpOnly cookie, never the body.
$forward = ['token' => is_array($stored) ? (string)($stored['token'] ?? '') : ''];
if ($redeem) {
    if (!$forward['token']) hcsJson(['ok' => false, 'error' => 'Espera a que se cargue tu referencia de pago.'], 409);
    if (!is_string($body['code'] ?? null) || !preg_match('/^[0-9]{6}$/D', $body['code'])) hcsJson(['ok' => false, 'error' => 'Introduce el código de 6 dígitos.'], 400);
    $redemption = hcsCall('subscription.redeem', ['token' => $forward['token'], 'code' => $body['code']]);
    $result = json_decode($redemption['raw'], true);
    if (!is_array($result) || empty($result['ok'])) hcsJson(['ok' => false, 'error' => $result['error'] ?? 'No se pudo validar el código.'], $redemption['status']);
}
if ($method === 'POST' && !$freeEntry && !$redeem) {
    if (!isset($body['days']) || !is_int($body['days']) || !in_array($body['days'], [10, 20, 30, 60], true)) hcsJson(['ok' => false, 'error' => 'Selecciona 10, 20, 30 o 60 días.'], 400);
    $forward['days'] = $body['days'];
    $forward['code'] = is_string($body['code'] ?? null) ? $body['code'] : '';
    if (strlen($forward['code']) > 256) hcsJson(['ok' => false, 'error' => 'Clave de renovación incorrecta.'], 400);
    if (!$forward['token']) hcsJson(['ok' => false, 'error' => 'Recarga la ventana antes de seleccionar el plazo.'], 409);
}
$workspace = $_SERVER['HTTP_X_HASHCOD_JUPYTER_WORKSPACE'] ?? null;
$jupyterSubmission = $method === 'GET' && $workspace !== null;
if ($jupyterSubmission) {
    $session = hashcodAuthSession();
    if (!$session || !empty($session['guestUntil']) || !hash_equals(hash('sha256', 'jupyter-account:' . $session['uid']), (string)$workspace)) {
        hcsJson(['ok' => false, 'error' => 'La cuenta cambió. Recarga Jupyter MFA antes de continuar.'], 409);
    }
}
$response = hcsCall($method === 'GET' || $redeem ? 'period.status' : ($freeEntry ? 'period.free' : 'period.accept'), $forward);
$data = json_decode($response['raw'], true);
if (!is_array($data)) hcsJson(['ok' => false, 'error' => 'No se pudo verificar el plazo.'], 503);
if (empty($data['ok'])) hcsJson(['ok' => false, 'error' => $data['error'] ?? 'No se pudo verificar el plazo.'], $response['status']);
// Jupyter submissions use Files, whose cloud period must be live even when
// the signed platform cookie keeps an already-entered session open.
if ($jupyterSubmission) {
    if (($data['state'] ?? '') === 'expired' && $forward['token'] !== '' && ($data['token'] ?? null) === $forward['token']) {
        policyConsentGuard();
        $renewal = hcsCall('period.free', ['token' => $forward['token']]);
        $renewed = json_decode($renewal['raw'], true);
        if (!is_array($renewed) || empty($renewed['ok']) || ($renewed['state'] ?? '') !== 'active'
            || ($renewed['token'] ?? null) !== $forward['token']) {
            hcsJson(['ok' => false, 'error' => 'No se pudo actualizar la sesión de Files. Intenta de nuevo.'], 503);
        }
        $data = $renewed;
    }
}
if (!in_array($data['state'] ?? '', ['choose', 'active', 'expired'], true) || !is_string($data['token'] ?? null) || !preg_match('/^[a-f0-9-]{36}\.[a-f0-9]{64}$/D', $data['token'])
    || !is_int($data['serverNow'] ?? null) || ($data['state'] !== 'choose' && (!in_array($data['days'] ?? null, [10, 20, 30, 60], true) || !is_int($data['expiresAt'] ?? null)))) hcsJson(['ok' => false, 'error' => 'No se pudo verificar el plazo.'], 503);
// Missing/malformed entitlement data is not a confirmed free subscription.
if (!is_array($data['subscription'] ?? null) || !in_array($data['subscription']['tier'] ?? '', ['pro', 'free'], true)
    || (($data['subscription']['tier'] ?? '') === 'pro' && !is_int($data['subscription']['expiresAt'] ?? null))) hcsJson(['ok' => false, 'code' => 'subscription_unavailable', 'error' => 'No se pudo verificar la suscripción. Intenta de nuevo.'], 503);
// With accounts required the free month is the account's (counted from its creation), not the anonymous session's: the same end on every device.
$accountTrialEnds = hashcodAuthTrialEnds();
if ($accountTrialEnds !== null && isset($data['subscription']) && is_array($data['subscription'])) {
    $data['subscription']['trial'] = ['active' => $accountTrialEnds > time(), 'endsAt' => $accountTrialEnds];
}
// Pro granted by an administrator to this account: Pro on every device, whatever the browser's payment reference says.
$authSession = hashcodAuthSession();
$accountGrant = $authSession !== null ? accountProLookup($authSession['uid']) : ['verified' => true, 'until' => null];
$edgeProActive = ($data['subscription']['tier'] ?? '') === 'pro' && is_int($data['subscription']['expiresAt'] ?? null) && $data['subscription']['expiresAt'] > $data['serverNow'];
// A negative cache on another instance may predate the signed active grant. Confirm a potential
// downgrade against the account service before clearing that grant; genuine revocations still win.
if ($authSession !== null && $accountGrant['verified'] && $accountGrant['until'] === null && !$edgeProActive
    && is_int($stored['proExpiresAt'] ?? null) && $stored['proExpiresAt'] > time()) $accountGrant = accountProLookup($authSession['uid'], true);
// An unavailable account service is not a confirmed cancellation. Do not overwrite the signed
// entitlement cookie or publish a misleading free state; paid endpoint guards remain unchanged.
if (!$accountGrant['verified'] && !$edgeProActive) hcsJson(['ok' => false, 'code' => 'subscription_unavailable', 'error' => 'No se pudo verificar la suscripción. Intenta de nuevo.'], 503);
$accountPro = $accountGrant['until'];
if ($accountPro !== null) {
    if (!isset($data['subscription']) || !is_array($data['subscription'])) $data['subscription'] = [];
    $edgeEnds = ($data['subscription']['tier'] ?? '') === 'pro' && is_int($data['subscription']['expiresAt'] ?? null) ? $data['subscription']['expiresAt'] : 0;
    $data['subscription']['tier'] = 'pro';
    $data['subscription']['expiresAt'] = max($edgeEnds, $accountPro);
}
// Guest Pro is a real account grant, bounded by the original 72-hour pass even if a browser
// still holds an unrelated period cookie. It never becomes the account's usual free month.
if (($authSession['guestUntil'] ?? 0) > 0) {
    $data['subscription']['expiresAt'] = min((int)($data['subscription']['expiresAt'] ?? 0), $authSession['guestUntil']);
    $data['subscription']['trial'] = ['active' => false];
}
// Once someone has ever picked a window ('active' or 'expired' both carry days/expiresAt; only a
// first-time 'choose' has neither), pin their period open for good instead of re-expiring it: no
// one should see "Inicia la sesión desde Entrar Gratis" again after their first entry. This never
// touches Pro (proExpiresAt/subscription below) or the free-trial window (trialEndsAt) — those stay
// on their own real clocks.
if (($data['state'] ?? '') !== 'choose') {
    $data['state'] = 'active';
    $data['expiresAt'] = time() + 20 * 365 * 86400;
}
// A delayed 'choose' status must not overwrite an accepted cookie in another tab.
if ($method === 'POST' || !$forward['token'] || $data['state'] !== 'choose') mldsaCookie('hashcod_platform_period_v1', mldsaSeal([
    'kind' => 'platform-period-v1', 'host' => mldsaHost(), 'token' => $data['token'],
    'state' => $data['state'], 'days' => $data['days'], 'expiresAt' => $data['expiresAt'],
    'proExpiresAt' => ($data['subscription']['tier'] ?? '') === 'pro' && is_int($data['subscription']['expiresAt'] ?? null) ? $data['subscription']['expiresAt'] : 0,
    'trialEndsAt' => $accountTrialEnds !== null ? max(0, $accountTrialEnds) : (!empty($data['subscription']['trial']['active']) && is_int($data['subscription']['trial']['endsAt'] ?? null) ? $data['subscription']['trial']['endsAt'] : 0)
]), time() + 5 * 365 * 86400);
unset($data['token']);
// The free month is counted by the server and never shown: the browser only learns whether the tools are open, not when that ends.
if (isset($data['subscription']) && is_array($data['subscription'])) $data['subscription']['trial'] = ['active' => !empty($data['subscription']['trial']['active'])];
// An invited guest's 5-day window (platform-invite-lib.php): its own signed cookie, not part of the
// edge function's subscription record, so it's layered on here, the same way trial already is above.
if (!isset($data['subscription']) || !is_array($data['subscription'])) $data['subscription'] = [];
$data['subscription']['guest'] = ['active' => guestActive()];
// Tools sold apart that an administrator assigned to this account (account-addons-lib.php): the page shows only these.
require_once __DIR__ . '/account-addons-lib.php';
$data['addons'] = accountAddonsActive();
hcsJson($data);


