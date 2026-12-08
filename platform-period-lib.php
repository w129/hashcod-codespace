<?php
declare(strict_types=1);
require_once __DIR__ . '/mldsa-access.php';
require_once __DIR__ . '/policy-consent-lib.php';
require_once __DIR__ . '/platform-auth-lib.php';
require_once __DIR__ . '/platform-invite-lib.php';
require_once __DIR__ . '/account-pro-lib.php';

function platformPeriodData(): ?array {
    $raw = (string)($_COOKIE['hashcod_platform_period_v1'] ?? '');
    if ($raw === '') return null;
    $data = mldsaOpen($raw);
    if (!is_array($data) || ($data['kind'] ?? '') !== 'platform-period-v1'
        || !hash_equals((string)($data['host'] ?? ''), mldsaHost())) return ['state' => 'expired'];
    return $data;
}
function platformPeriodExpired(): bool {
    $data = platformPeriodData();
    return is_array($data) && (($data['state'] ?? '') === 'expired'
        || (!empty($data['expiresAt']) && (int)$data['expiresAt'] <= time()));
}
function platformPeriodActive(): bool {
    // With HASHCOD_REQUIRE_LOGIN=1 nothing counts as "inside" without a signed-in account, so every guard built on this closes too.
    if (!hashcodAuthOk()) return false;
    // An invited guest's 5-day window (platform-invite-lib.php) is its own access on its own browser,
    // never the owner's period/subscription — it only needs to satisfy this outer "inside" check.
    if (guestActive()) return true;
    $data = platformPeriodData();
    return is_array($data) && ($data['state'] ?? '') === 'active'
        && in_array($data['days'] ?? null, [10, 20, 30, 60], true)
        && is_int($data['expiresAt'] ?? null) && $data['expiresAt'] > time()
        && is_string($data['token'] ?? null) && $data['token'] !== '';
}
function platformProEnds(): ?int {
    // The period API seals the paid term into this cookie (`proExpiresAt`). Guards read that
    // signature so a request does not call Supabase. A live account grant can only extend it:
    // an empty lookup (no admin key, or no grant yet) must not throw away a still-valid term.
    if (!platformPeriodActive()) return null;
    $data = platformPeriodData();
    $signedUntil = is_array($data) ? ($data['proExpiresAt'] ?? null) : null;
    $signed = is_int($signedUntil) && $signedUntil > time() ? $signedUntil : null;
    $session = hashcodAuthSession();
    if ($session === null) return $signed;
    $account = accountProEnds($session['uid']);
    if ($account === null) return $signed;
    return $signed === null ? $account : max($signed, $account);
}
function platformProActive(): bool { return platformProEnds() !== null; }
/**
 * The free month: every new session counts a trial window from its first entry (the server keeps it; `trialEndsAt` rides in the signed cookie and is
 * never sent to the browser as a date). During it the tools behind `platformPeriodGuard(true)` (Toolbook tools, Files, workspace) are open; what is
 * paid stays paid (`platformPaidGuard()`: tokenization, the PSOT certificate, AI review). The storage quota keeps applying in the cloud.
 */
function platformTrialActive(): bool {
    $data = platformPeriodData();
    return platformPeriodActive() && is_int($data['trialEndsAt'] ?? null) && $data['trialEndsAt'] > time();
}
/** Paid Pro, the free month, or an invited guest's 5-day window: what the tool endpoints need. */
function platformToolsActive(): bool { return platformProActive() || platformTrialActive() || guestActive(); }
/** Strictly paid: the free month does not open these (first tokenization, PSOT certificate, AI review, skill chat). */
function platformPaidGuard(): void {
    policyConsentGuard();
    require_once __DIR__ . '/raas-debt-lib.php'; raasDebtNotBlocked();   // cuenta bloqueada por deuda RaaS: nada responde (docs/RAAS_DEBT.md)
    require_once __DIR__ . '/platform-auth-lib.php';
    if (platformPeriodActive() && (platformProActive() || hashcodAuthRentalActive() !== null)) return;
    http_response_code(403);
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store');
    echo json_encode(['ok' => false, 'code' => platformPeriodActive() ? 'subscription_required' : (platformPeriodExpired() ? 'platform_period_expired' : 'platform_period_required'), 'error' => platformPeriodActive() ? 'Esta función requiere Premium+. Solicita la activación de tu cuenta al administrador.' : 'Inicia la sesión desde Entrar Gratis. Si ya entraste, recarga la plataforma.']);
    exit;
}
/**
 * $peak: the tool routes ($requirePro) also stop in a TBU peak pause and slow down in ERDT (platform-peak-lib.php, peakGuard);
 * the autosave of the user's own work (workspace state, blobs, images, sync) passes false so nothing already written is lost.
 */
function platformPeriodGuard(bool $requirePro = false, bool $peak = true): void {
    // Nothing in the platform works until the Use and Privacy Policy is accepted.
    policyConsentGuard();
    require_once __DIR__ . '/raas-debt-lib.php'; raasDebtNotBlocked();   // cuenta bloqueada por deuda RaaS: nada responde (docs/RAAS_DEBT.md)
    if (platformPeriodActive() && (!$requirePro || platformToolsActive())) {
        if ($requirePro && $peak) { require_once __DIR__ . '/platform-peak-lib.php'; peakGuard(); }
        return;
    }
    $expired = platformPeriodExpired();
    http_response_code(403);
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store');
    $proRequired = platformPeriodActive() && $requirePro;
    echo json_encode(['ok' => false, 'code' => $proRequired ? 'subscription_required' : ($expired ? 'platform_period_expired' : 'platform_period_required'), 'error' => $proRequired ? 'Esta función requiere Premium+. Solicita la activación de tu cuenta al administrador.' : 'Inicia la sesión desde Entrar Gratis. Si ya entraste, recarga la plataforma.']);
    exit;
}
