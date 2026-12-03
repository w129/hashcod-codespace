<?php
declare(strict_types=1);

/*
 * Same-origin facade for the public shared workspace. The browser never sees
 * database or storage credentials; this endpoint only forwards bounded,
 * user-facing actions to the Supabase Edge Function.
 */
require_once __DIR__ . '/security.php';

const HCS_MAX_BODY = 2097152;
const HCS_EDGE_DEFAULT = HASHCOD_SHARED_CLOUD_EDGE_DEFAULT;

function hcsJson(array $payload, int $status = 200): void {
    http_response_code($status);
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store, max-age=0, must-revalidate');
    header('X-Content-Type-Options: nosniff');
    echo json_encode($payload, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    exit;
}

function hcsEdgeUrl(): string {
    $value = getenv('HASHCOD_SHARED_CLOUD_URL');
    $value = is_string($value) && trim($value) !== '' ? trim($value) : HCS_EDGE_DEFAULT;
    return rtrim($value, '/');
}

/** Shared secret the edge function expects from this server (see supabase/functions/hashcod-shared-cloud/gateway.ts); empty = not configured. */
function hcsGatewaySecret(): string {
    $v = getenv('HASHCOD_EDGE_GATEWAY_SECRET');
    return is_string($v) ? trim($v) : '';
}

function hcsBody(): array {
    $length = (int)($_SERVER['CONTENT_LENGTH'] ?? 0);
    if ($length > HCS_MAX_BODY) hcsJson(['ok' => false, 'error' => 'Request too large.'], 413);
    $raw = (string)file_get_contents('php://input', false, null, 0, HCS_MAX_BODY + 1);
    if (strlen($raw) > HCS_MAX_BODY) hcsJson(['ok' => false, 'error' => 'Request too large.'], 413);
    if (trim($raw) === '') return [];
    $data = json_decode($raw, true);
    if (!is_array($data)) hcsJson(['ok' => false, 'error' => 'Invalid JSON.'], 400);
    return $data;
}

function hcsAction(string $route, string $method, array $body, array $query): array {
    if ($method !== 'GET' && $method !== 'POST') hcsJson(['ok' => false, 'error' => 'Method not allowed.'], 405);
    if ($route === '/api/hashcod-shared-state') return ['state', $method === 'POST' ? $body : null];
    if ($route === '/api/hashcod-shared-text-editor') {
        $key = 'hashcod:text-editor:draft:v1';
        if ($method === 'GET') return ['state', null, $key];
        $content = (string)($body['content'] ?? '');
        if (strlen($content) > 524288) hcsJson(['ok' => false, 'error' => 'Text is too large.'], 413);
        $now = (int)round(microtime(true) * 1000);
        return ['state', ['entries' => [$key => ['value' => $content, 'updatedAt' => $now, 'deleted' => false]]], $key];
    }
    if ($route === '/api/hashcod-builder-review') {
        // Review link of the visual builder (no account): read the draft and comment. The edge function checks the link; only known fields are forwarded.
        if ($method !== 'POST') hcsJson(['ok' => false, 'error' => 'Method not allowed.'], 405);
        $reviewAction = strtolower(trim((string)($body['action'] ?? '')));
        if (!in_array($reviewAction, ['view', 'comment'], true)) hcsJson(['ok' => false, 'error' => 'Unsupported review action.'], 400);
        if (!is_string($body['review'] ?? null) || !preg_match('/^[A-Za-z0-9_-]{43}$/', $body['review'])) hcsJson(['ok' => false, 'error' => 'Enlace no válido o caducado.'], 404);
        $forward = ['review' => $body['review']];
        if ($reviewAction === 'comment') {
            foreach (['author' => 120, 'node' => 40, 'page' => 20, 'parent' => 40, 'body' => 4000] as $field => $max) {
                if (isset($body[$field])) { if (!is_string($body[$field]) || strlen($body[$field]) > $max) hcsJson(['ok' => false, 'error' => 'Datos no válidos.'], 400); $forward[$field] = $body[$field]; }
            }
        }
        return ['review.' . $reviewAction, $forward];
    }
    if ($route === '/api/hashcod-builder') {
        // Visual builder: sites stored in the platform database, open to free and Pro periods (the storage quota limits it). Only known fields are forwarded.
        if ($method !== 'POST') hcsJson(['ok' => false, 'error' => 'Method not allowed.'], 405);
        $builderAction = strtolower(trim((string)($body['action'] ?? '')));
        if (!in_array($builderAction, ['list', 'create', 'get', 'save', 'publish', 'restore', 'version', 'delete', 'comments', 'comment', 'comment.done', 'comment.delete', 'share.create', 'share.revoke'], true)) hcsJson(['ok' => false, 'error' => 'Unsupported builder action.'], 400);
        $forward = [];
        $uuid = '/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/';
        foreach (['id' => 'Sitio no válido.', 'cid' => 'Comentario no válido.', 'sid' => 'Enlace no válido.', 'parent' => 'Comentario no válido.'] as $field => $message) {
            if (isset($body[$field])) { if (!is_string($body[$field]) || !preg_match($uuid, $body[$field])) hcsJson(['ok' => false, 'error' => $message], 400); $forward[$field] = $body[$field]; }
        }
        if (isset($body['revision'])) { if (!is_int($body['revision']) || $body['revision'] < 1) hcsJson(['ok' => false, 'error' => 'Revisión no válida.'], 400); $forward['revision'] = $body['revision']; }
        if (isset($body['version'])) { if (!(is_int($body['version']) && $body['version'] >= 0 && $body['version'] < 10) && $body['version'] !== 'published') hcsJson(['ok' => false, 'error' => 'Versión no válida.'], 400); $forward['version'] = $body['version']; }
        if (isset($body['data'])) { if (!is_array($body['data'])) hcsJson(['ok' => false, 'error' => 'El sitio no es válido.'], 400); $forward['data'] = $body['data']; }
        foreach (['node' => 40, 'page' => 20, 'body' => 4000, 'label' => 200] as $field => $max) {
            if (isset($body[$field])) { if (!is_string($body[$field]) || strlen($body[$field]) > $max) hcsJson(['ok' => false, 'error' => 'Datos no válidos.'], 400); $forward[$field] = $body[$field]; }
        }
        if (isset($body['days'])) { if (!is_int($body['days']) || $body['days'] < 1 || $body['days'] > 60) hcsJson(['ok' => false, 'error' => 'Duración no válida.'], 400); $forward['days'] = $body['days']; }
        foreach (['canComment', 'done'] as $flag) { if (isset($body[$flag])) { if (!is_bool($body[$flag])) hcsJson(['ok' => false, 'error' => 'Datos no válidos.'], 400); $forward[$flag] = $body[$flag]; } }
        return ['builder.' . $builderAction, $forward];
    }
    if ($route === '/api/hashcod-shared-storage') {
        // Storage quota: current numbers (GET) or redeem a Biscuit unlock token (POST). The edge function enforces the quota itself.
        if ($method === 'GET') return ['storage.status', null];
        if (strtolower(trim((string)($body['action'] ?? ''))) !== 'unlock') hcsJson(['ok' => false, 'error' => 'Unsupported storage action.'], 400);
        $biscuit = $body['biscuit'] ?? null;
        if (!is_string($biscuit) || strlen($biscuit) < 40 || strlen($biscuit) > 4096 || !preg_match('/^(?:biscuit:)?[A-Za-z0-9_=+\/-]+$/', trim($biscuit))) {
            hcsJson(['ok' => false, 'error' => 'Pega el token Biscuit completo.'], 400);
        }
        return ['storage.unlock', ['biscuit' => trim($biscuit)]];
    }
    $action = strtolower(trim((string)($query['action'] ?? 'list')));
    $allowed = ['list', 'prepare', 'complete', 'download', 'delete'];
    if (!in_array($action, $allowed, true)) hcsJson(['ok' => false, 'error' => 'Unsupported action.'], 400);
    if ($method === 'GET' && $action !== 'list') hcsJson(['ok' => false, 'error' => 'Method not allowed.'], 405);
    if ($method !== 'GET' && $method !== 'POST') hcsJson(['ok' => false, 'error' => 'Method not allowed.'], 405);
    if ($action === 'prepare') {
        // Files uploads: only a platform-generated code, bound to this file id now (hashcod-file-code-lib.php).
        require_once __DIR__ . '/hashcod-file-code-lib.php';
        $fileId = is_string($body['id'] ?? null) ? $body['id'] : '';
        $code = hfcNormalize(is_string($body['access_code'] ?? null) ? $body['access_code'] : '');
        $codeState = hfcConsume($code, $fileId);
        if ($codeState !== 'ok') hcsJson(['ok' => false, 'code' => 'file_code_' . $codeState, 'error' => hfcRefusal($codeState)], $codeState === 'storage' ? 503 : 400);
        $body['access_code'] = $code;
    }
    return ['files.' . $action, $method === 'POST' ? $body : null];
}

/**
 * The platform keeps an entered session open for good (platform-period-api.php pins its cookie), but the edge's technical
 * period behind it lasts 10 days. Once that ran out, every edge action that checks it (Files uploads and deletes, state,
 * builder, tokenization…) answered «Tu plazo ha terminado» while the platform still showed the user inside. Renew that
 * same technical session (period.free keeps its id, so files and data stay the same) and repeat the call once.
 */
function hcsCall(string $action, ?array $body): array {
    $result = hcsCallOnce($action, $body);
    if ($result['status'] === 403 && !str_starts_with($action, 'period.') && is_string($body['token'] ?? null) && $body['token'] !== ''
        && hcsPeriodExpired($result['raw']) && hcsRenewPeriod($body['token'])) {
        $result = hcsCallOnce($action, $body);
    }
    return $result;
}

function hcsPeriodExpired(string $raw): bool {
    $data = json_decode($raw, true);
    return is_array($data) && ($data['error'] ?? '') === 'Tu plazo ha terminado. Renueva el acceso.';
}

/** Renews the edge's technical period for a platform session that is still open; false if it cannot. */
function hcsRenewPeriod(string $token): bool {
    if (!function_exists('platformPeriodActive')) require_once __DIR__ . '/platform-period-lib.php';
    if (!platformPeriodActive() || !hash_equals((string)(platformPeriodData()['token'] ?? ''), $token)) return false;
    $renewal = hcsCallOnce('period.free', ['token' => $token]);
    $data = json_decode($renewal['raw'], true);
    $ok = is_array($data) && !empty($data['ok']) && ($data['state'] ?? '') === 'active' && ($data['token'] ?? null) === $token;
    if (!$ok) error_log('[hashcod-shared-cloud] period renewal failed (HTTP ' . $renewal['status'] . ')');
    return $ok;
}

function hcsCallOnce(string $action, ?array $body): array {
    if (!function_exists('curl_init')) hcsJson(['ok' => false, 'error' => 'Shared cloud is unavailable.'], 503);
    $url = hcsEdgeUrl() . '?action=' . rawurlencode($action);
    $method = $body === null ? 'GET' : 'POST';
    $ch = curl_init($url);
    if ($ch === false) hcsJson(['ok' => false, 'error' => 'Shared cloud is unavailable.'], 503);
    $options = [
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_FOLLOWLOCATION => false,
        CURLOPT_CONNECTTIMEOUT => 8,
        CURLOPT_TIMEOUT => 70,
        CURLOPT_CUSTOMREQUEST => $method,
        CURLOPT_HTTPHEADER => ['Accept: application/json, application/octet-stream', 'X-Client-Route: hashcod-shared-cloud', 'X-Forwarded-For: ' . (function_exists('securityClientIp') ? (string)securityClientIp() : '')],
    ];
    if (hcsGatewaySecret() !== '') $options[CURLOPT_HTTPHEADER][] = 'X-Hashcod-Gateway: ' . hcsGatewaySecret();
    if ($body !== null) {
        // The assertion is produced only from the validated signed-in account.
        unset($body['accountPro']);
        if (str_starts_with($action, 'files.') || $action === 'state' || $action === 'state.read' || $action === 'tokenization.submit') {
            require_once __DIR__ . '/account-pro-lib.php';
            // La cuenta: la de la sesión del navegador o, para el comando de terminal (hashcod-files-cli-api.php), la de su token.
            $accountUid = $GLOBALS['hcsAccountUidOverride'] ?? (hashcodAuthSession()['uid'] ?? null);
            $secret = hashcodAuthAdminKey();
            if (is_string($accountUid) && $accountUid !== '' && $secret !== '' && !empty($body['token']) && ($until = accountProEnds($accountUid)) !== null) {
                $expires = min($until, time() + 60);
                $message = 'hashcod-pro-v1|' . $action . '|' . $body['token'] . '|' . $expires;
                $body['accountPro'] = ['expires' => $expires, 'signature' => hash_hmac('sha256', $message, $secret)];
            }
        }
        $encoded = json_encode($body, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
        if (!is_string($encoded)) hcsJson(['ok' => false, 'error' => 'Invalid request.'], 400);
        $options[CURLOPT_POSTFIELDS] = $encoded;
        $options[CURLOPT_HTTPHEADER][] = 'Content-Type: application/json';
    }
    curl_setopt_array($ch, $options);
    $raw = curl_exec($ch);
    $status = (int)curl_getinfo($ch, CURLINFO_HTTP_CODE);
    $type = (string)curl_getinfo($ch, CURLINFO_CONTENT_TYPE);
    $error = curl_error($ch);
    curl_close($ch);
    if ($raw === false || $status < 200 || $status >= 600) {
        if (!empty($GLOBALS['hcsThrowOnUnavailable'])) throw new RuntimeException('files_cloud_unavailable');   // el comando de terminal responde en su idioma
        hcsJson(['ok' => false, 'error' => $error !== '' ? 'Shared cloud is temporarily unavailable.' : 'Shared cloud is unavailable.'], 503);
    }
    return ['status' => $status, 'type' => $type, 'raw' => (string)$raw];
}

/**
 * Files upload relay. Normally the browser PUTs the file straight to the signed Supabase upload URL that
 * files.prepare returned. When that direct connection fails (a network that blocks *.supabase.co, an old
 * page whose CSP did not list the project, a flaky route), fast-upload sends the same bytes here and this
 * server PUTs them to the same signed URL — so the file still lands in the cloud instead of only on the
 * device. Only signed *upload* URLs of the Files edge function's own project are accepted (no SSRF), the
 * body is streamed (never held in memory) and capped at the Files limit.
 */
const HCS_RELAY_MAX_BYTES = 95 * 1048576;
function hcsRelayUpload(): void {
    $target = (string)($_SERVER['HTTP_X_UPLOAD_URL'] ?? '');
    $edge = parse_url(hcsEdgeUrl());
    $origin = is_array($edge) && ($edge['scheme'] ?? '') === 'https' && !empty($edge['host']) ? 'https://' . strtolower($edge['host']) : '';
    $prefix = $origin . '/storage/v1/object/upload/sign/';
    if ($origin === '' || !str_starts_with($target, $prefix) || preg_match('~[\s\\\\]|\.\.|%2e%2e~i', $target) || strlen($target) > 4096) {
        hcsJson(['ok' => false, 'error' => 'Invalid upload target.'], 400);
    }
    $length = (int)($_SERVER['CONTENT_LENGTH'] ?? -1);
    if ($length < 0) hcsJson(['ok' => false, 'error' => 'Content-Length required.'], 411);
    if ($length > HCS_RELAY_MAX_BYTES) hcsJson(['ok' => false, 'error' => 'Cloud files must be 95 MB or smaller.'], 413);
    if (function_exists('securityRateAllowSliding')) {
        $rate = securityRateAllowSliding('hashcod_shared_relay', 60, 600);
        if (empty($rate['allowed'])) hcsJson(['ok' => false, 'error' => 'Too many uploads. Wait a few minutes.'], 429);
    }
    if (!function_exists('curl_init')) hcsJson(['ok' => false, 'error' => 'Shared cloud is unavailable.'], 503);
    $in = fopen('php://input', 'rb');
    $type = (string)($_SERVER['HTTP_X_UPLOAD_TYPE'] ?? 'application/octet-stream');
    if (!preg_match('~^[a-z0-9.+-]+/[a-z0-9.+-]+$~i', $type)) $type = 'application/octet-stream';
    $ch = curl_init($target);
    curl_setopt_array($ch, [
        CURLOPT_PUT => true, CURLOPT_INFILE => $in, CURLOPT_INFILESIZE => $length,
        CURLOPT_RETURNTRANSFER => true, CURLOPT_FOLLOWLOCATION => false,
        CURLOPT_CONNECTTIMEOUT => 10, CURLOPT_TIMEOUT => 300,
        CURLOPT_HTTPHEADER => ['Content-Type: ' . $type, 'x-upsert: true'],
    ]);
    $raw = curl_exec($ch);
    $status = (int)curl_getinfo($ch, CURLINFO_HTTP_CODE);
    curl_close($ch);
    if (is_resource($in)) fclose($in);
    if ($raw === false || $status === 0) hcsJson(['ok' => false, 'error' => 'Cloud storage could not be reached.'], 503);
    if ($status < 200 || $status >= 300) hcsJson(['ok' => false, 'error' => 'Cloud storage refused the file.', 'storageStatus' => $status], $status >= 500 ? 503 : 502);
    hcsJson(['ok' => true, 'relayed' => true]);
}

function hcsForwardResponse(array $response, bool $fileDownload = false): void {
    $type = strtolower((string)$response['type']);
    $status = (int)$response['status'];
    $raw = (string)$response['raw'];
    // A protected JSON/text file is still a file: never decode or reserialize
    // successful downloads, even when its bytes look like an API response.
    if (!$fileDownload || $status < 200 || $status >= 300) {
        $decoded = json_decode($raw, true);
        if (!is_array($decoded)) hcsJson(['ok' => false, 'error' => 'Invalid cloud response.'], 503);
        hcsJson($decoded, $status);
    }
    require_once __DIR__ . '/raas-debt-lib.php'; raasDebtNoDownload();   // con deuda RaaS no se descarga nada (docs/RAAS_DEBT.md)
    http_response_code($status);
    header('Content-Type: ' . ($type !== '' ? $type : 'application/octet-stream'));
    header('Cache-Control: no-store');
    header('X-Content-Type-Options: nosniff');
    header('Content-Length: ' . strlen($raw));
    echo $raw;
    exit;
}

function hcsTextResponse(array $response, string $key): void {
    $decoded = json_decode((string)$response['raw'], true);
    if (!is_array($decoded) || empty($decoded['ok'])) hcsForwardResponse($response);
    $entry = is_array($decoded['entries'][$key] ?? null) ? $decoded['entries'][$key] : [];
    $updated = (int)($entry['updatedAt'] ?? 0);
    hcsJson([
        'ok' => true,
        'content' => !empty($entry['deleted']) ? '' : (string)($entry['value'] ?? ''),
        'updated_at' => $updated > 0 ? gmdate('c', (int)floor($updated / 1000)) : null,
        'saved' => 'cloud',
        'cloud_available' => true,
    ], 200);
}

function hashcodSharedCloudHandle(): void {
    require_once __DIR__ . '/platform-period-lib.php';
    $route = (string)($_SERVER['HASHCOD_SHARED_ROUTE'] ?? '/api/hashcod-shared-files');
    // The builder and the storage quota are open to every active period (free or Pro); the cloud Files and shared state still need Pro.
    if ($route !== '/api/hashcod-builder-review') platformPeriodGuard(!in_array($route, ['/api/hashcod-builder', '/api/hashcod-shared-storage'], true));      // the review link is its own credential
    securityBootstrap('api');
    $method = strtoupper((string)($_SERVER['REQUEST_METHOD'] ?? 'GET'));
    if ($method === 'POST') {
        $site = strtolower(trim((string)($_SERVER['HTTP_SEC_FETCH_SITE'] ?? '')));
        if ($site === 'cross-site' || strcasecmp((string)($_SERVER['HTTP_X_REQUESTED_WITH'] ?? ''), 'XMLHttpRequest') !== 0) {
            hcsJson(['ok' => false, 'error' => 'Same-origin request required.'], 403);
        }
        $origin = trim((string)($_SERVER['HTTP_ORIGIN'] ?? ''));
        if ($origin !== '') {
            $parts = parse_url($origin);
            $host = strtolower((string)($parts['host'] ?? ''));
            $port = isset($parts['port']) ? ':' . (int)$parts['port'] : '';
            if (!is_array($parts) || strtolower((string)($parts['scheme'] ?? '')) !== (securityIsHttps() ? 'https' : 'http')
                || $host === '' || !hash_equals(strtolower((string)($_SERVER['HTTP_HOST'] ?? '')), $host . $port)) {
                hcsJson(['ok' => false, 'error' => 'Same-origin request required.'], 403);
            }
        }
    }
    $query = $_GET;
    if ($route === '/api/hashcod-shared-upload' && $method === 'POST' && ($query['action'] ?? '') === 'relay') hcsRelayUpload();
    $body = $method === 'POST' ? hcsBody() : [];
    [$action, $forwardBody, $textKey] = array_pad(hcsAction($route, $method, $body, $query), 3, null);
    if ($method === 'POST' && function_exists('securityRateAllowSliding')) {
        $rate = securityRateAllowSliding('hashcod_shared_cloud', 120, 60);
        if (empty($rate['allowed'])) hcsJson(['ok' => false, 'error' => 'Too many requests.'], 429);
    }
    $forwardBody = is_array($forwardBody) ? $forwardBody : [];
    $forwardBody['token'] = $route === '/api/hashcod-builder-review' ? '' : (string)(platformPeriodData()['token'] ?? '');
    if ($action === 'state' && $method === 'GET') $action = 'state.read';
    $response = hcsCall((string)$action, $forwardBody);
    if ($action === 'files.prepare' && $response['status'] === 200) {
        // Comando de terminal de Files: el archivo queda vinculado a esta cuenta y a este período (hashcod-files-cli-lib.php).
        try {
            require_once __DIR__ . '/platform-auth-lib.php';
            require_once __DIR__ . '/hashcod-files-cli-lib.php';
            hfcliRecordUpload(hashcodAuthSession()['uid'] ?? null, (string)$forwardBody['token'], (string)($forwardBody['id'] ?? ''));
            // Bitácora diaria: la subida queda anotada (platform-journal-lib.php).
            require_once __DIR__ . '/platform-journal-lib.php';
            $uploadName = is_string($forwardBody['name'] ?? null) ? $forwardBody['name'] : 'un archivo';
            pjAppend(pjOwner(), 'upload', 'Subió «' . mb_substr($uploadName, 0, 120) . '» a Files');
        } catch (Throwable $e) { error_log('[files-cli] no se pudo vincular la subida: ' . get_class($e)); }
    }
    if ($textKey !== null) hcsTextResponse($response, $textKey);
    hcsForwardResponse($response, $action === 'files.download');
}

if (!defined('HCS_LIBRARY_ONLY')) hashcodSharedCloudHandle();
