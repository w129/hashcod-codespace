<?php
declare(strict_types=1);

require_once __DIR__ . '/../../security.php';
require_once __DIR__ . '/../../mldsa-access.php';

// Server-only TOPT verifier for Review Scientific Article.
// Never store the plaintext code in the repository. Rotate at any time by
// setting the RSA_TOPT_CODE_HASH environment variable (Argon2id/bcrypt hash
// of hash_hmac('sha256', 'topt|' . $code, RSA_TOPT_DOMAIN_KEY)).
const RSA_TOPT_DOMAIN_KEY = 'hashcod-review-scientific-article-topt-v1';
const RSA_TOPT_DEFAULT_HASH = '$argon2id$v=19$m=65536,t=4,p=1$WlRkc2cxaUJocE9nUDFrQw$dEMUFs1N7yXZMVtIv4gTuUfdYPLoJtepHoXpYPMM0nM';
const RSA_TOPT_COOKIE_NAME = 'rsa_topt_access_v1';
const RSA_TOPT_CODE_LENGTH = 7;

function rsaToptExpectedHash(): string {
    $configured = trim((string)secretGet('RSA_TOPT_CODE_HASH', ''));
    if ($configured !== '' && (str_starts_with($configured, '$argon2id$') || str_starts_with($configured, '$2y$'))) {
        return $configured;
    }
    return RSA_TOPT_DEFAULT_HASH;
}

function rsaToptDigest(string $code): string {
    return hash_hmac('sha256', 'topt|' . $code, RSA_TOPT_DOMAIN_KEY);
}

function rsaToptVerifyCode(string $code): bool {
    if (!preg_match('/^\d{' . RSA_TOPT_CODE_LENGTH . '}$/D', $code)) {
        return false;
    }
    return password_verify(rsaToptDigest($code), rsaToptExpectedHash());
}

function rsaToptProof(): string {
    return hash('sha256', rsaToptExpectedHash());
}

function rsaToptAuthorized(): bool {
    $token = (string)($_COOKIE[RSA_TOPT_COOKIE_NAME] ?? '');
    if ($token === '') return false;
    $data = mldsaOpen($token);
    if (!is_array($data)) return false;
    if (($data['kind'] ?? '') !== 'rsa-topt-access-v1') return false;
    if ((int)($data['exp'] ?? 0) < time()) return false;
    if (!hash_equals((string)($data['ua'] ?? ''), mldsaUa())) return false;
    if (!hash_equals((string)($data['host'] ?? ''), mldsaHost())) return false;
    return hash_equals((string)($data['proof'] ?? ''), rsaToptProof());
}

function rsaToptGrant(): void {
    $now = time();
    $ttl = max(300, min(86400, (int)secretGet('RSA_TOPT_ACCESS_TTL', '7200')));
    mldsaCookie(RSA_TOPT_COOKIE_NAME, mldsaSeal([
        'kind' => 'rsa-topt-access-v1',
        'iat' => $now,
        'exp' => $now + $ttl,
        'ua' => mldsaUa(),
        'host' => mldsaHost(),
        'proof' => rsaToptProof(),
    ]), $now + $ttl);
}

function rsaToptJson(int $status, array $payload): void {
    http_response_code($status);
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store, private');
    header('X-Content-Type-Options: nosniff');
    echo json_encode($payload, JSON_UNESCAPED_SLASHES);
}

function rsaToptRevoke(): void {
    mldsaCookie(RSA_TOPT_COOKIE_NAME, '', time() - 3600);
    unset($_COOKIE[RSA_TOPT_COOKIE_NAME]);
    mldsaCookie('rsa_ai_key_v1', '', time() - 3600);
    unset($_COOKIE['rsa_ai_key_v1']);
}

function rsaToptHandleApi(): void {
    $method = strtoupper((string)($_SERVER['REQUEST_METHOD'] ?? 'GET'));
    if ($method === 'OPTIONS') {
        header('Allow: GET, POST, DELETE, OPTIONS');
        http_response_code(204);
        return;
    }
    if ($method === 'GET') {
        rsaToptJson(200, ['ok' => true, 'authorized' => rsaToptAuthorized()]);
        return;
    }
    if ($method !== 'POST' && $method !== 'DELETE') {
        header('Allow: GET, POST, DELETE, OPTIONS');
        rsaToptJson(405, ['ok' => false, 'error' => 'Method not allowed.']);
        return;
    }

    $secFetchSite = strtolower(trim((string)($_SERVER['HTTP_SEC_FETCH_SITE'] ?? '')));
    if (
        !mldsaOriginAllowed()
        || strcasecmp((string)($_SERVER['HTTP_X_REQUESTED_WITH'] ?? ''), 'XMLHttpRequest') !== 0
        || in_array($secFetchSite, ['cross-site', 'same-site'], true)
    ) {
        rsaToptJson(403, ['ok' => false, 'error' => 'Same-origin request required.']);
        return;
    }

    if ($method === 'DELETE') {
        rsaToptRevoke();
        rsaToptJson(200, ['ok' => true, 'authorized' => false]);
        return;
    }

    $rate = securityRateAllowSliding('rsa_topt_verify', 5, 300);
    if (empty($rate['allowed'])) {
        $retry = max(1, (int)($rate['retry_after'] ?? 60));
        header('Retry-After: ' . $retry);
        rsaToptJson(429, ['ok' => false, 'code' => 'rate_limited', 'retryAfter' => $retry, 'error' => 'Too many attempts. Please wait before trying again.']);
        return;
    }

    $raw = file_get_contents('php://input', false, null, 0, 512);
    $body = is_string($raw) ? json_decode($raw, true) : null;
    $code = is_array($body) && is_string($body['code'] ?? null) ? trim($body['code']) : '';

    if (!rsaToptVerifyCode($code)) {
        rsaToptJson(401, ['ok' => false, 'code' => 'invalid_code', 'error' => 'Invalid TOPT code. Please check and try again.']);
        return;
    }

    rsaToptGrant();
    rsaToptJson(200, ['ok' => true, 'authorized' => true]);
}
