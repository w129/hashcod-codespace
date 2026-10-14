<?php
/**
 * Hashcod Craft (the WordCraft editor, wordcraft-build/): the document being edited, kept in the platform database so it reopens where it was left.
 *
 *   GET  /api/hashcod-craft                    -> {ok, doc: null | {name, data (base64 .docx), state (view state JSON), autosave, updatedAt, size}}
 *   POST /api/hashcod-craft {name, data|null, state, autosave}   save (data null = update only the view state / the AutoSave flag of the stored copy)
 *   POST /api/hashcod-craft {action:"clear"}   forget the stored copy
 *
 * One document per platform session (free or Pro; the signed period cookie's token, hashed, is the key). Writes need a same-origin request and are
 * rate limited. Storage: the shared PostgreSQL store when it is enabled (every replica sees it), otherwise a file under data_storage/craft/ (the
 * desktop edition and local runs). The editor only sends while the user has AutoSave switched on.
 */
require_once __DIR__ . '/shared-kv.php';

const CRAFT_MAX_DOC = 4194304;                    // bytes of the .docx
const CRAFT_MAX_STATE = 16384;                    // bytes of the view state JSON
const CRAFT_MAX_BODY = 6291456;                   // request body (base64 of the .docx + the rest)

function craftJson(array $payload, int $code = 200): void {
    http_response_code($code);
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store');
    header('X-Content-Type-Options: nosniff');
    echo json_encode($payload, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
}

/** The key of this platform session's document, or null without an active period. */
function craftKey(): ?string {
    if (!function_exists('platformPeriodData')) require_once __DIR__ . '/platform-period-lib.php';
    $data = platformPeriodData();
    $token = is_array($data) ? (string)($data['token'] ?? '') : '';
    return $token === '' ? null : substr(hash('sha256', 'hashcod-craft:v1:' . $token), 0, 40);
}

function craftDir(): string {
    $dir = getenv('HASHCOD_CRAFT_DIR') ?: __DIR__ . '/data_storage/craft';
    if (!is_dir($dir)) @mkdir($dir, 0700, true);
    return $dir;
}

function craftRead(string $key): ?array {
    if (sharedKvEnabled()) $raw = sharedKvGet('hashcod-craft', $key);
    else { $path = craftDir() . '/' . $key . '.json'; $raw = is_file($path) ? (string)file_get_contents($path) : null; }
    $doc = $raw === null || $raw === '' ? null : json_decode($raw, true);
    return is_array($doc) && isset($doc['data'], $doc['name']) ? $doc : null;
}

function craftWrite(string $key, array $doc): void {
    $raw = json_encode($doc, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    if (sharedKvEnabled()) { sharedKvPut('hashcod-craft', $key, $raw); return; }
    $path = craftDir() . '/' . $key . '.json';
    file_put_contents($path, $raw, LOCK_EX);
    @chmod($path, 0600);
}

function craftForget(string $key): void {
    if (sharedKvEnabled()) { sharedKvDelete('hashcod-craft', $key); return; }
    @unlink(craftDir() . '/' . $key . '.json');
}

function craftCleanName($name): string {
    $name = is_string($name) ? $name : '';
    $name = preg_replace('/[\x00-\x1f\x7f\/\\\\:*?"<>|]+/u', '', $name) ?? '';
    $name = trim(mb_substr($name, 0, 120));
    if ($name === '' || !preg_match('/\.docx$/i', $name)) $name = ($name === '' ? 'Document1' : $name) . '.docx';
    return $name;
}

/** Returns true when the request was answered. */
function craftHandleApi($uri): bool {
    if ((string)$uri !== '/api/hashcod-craft') return false;
    try { craftHandleApiInner(); }
    catch (RuntimeException $e) {
        if ($e->getMessage() !== 'shared_kv_unavailable') throw $e;
        craftJson(['ok' => false, 'error' => 'El guardado en la nube no está disponible. Inténtalo en unos minutos.'], 503);
    }
    return true;
}

function craftHandleApiInner(): void {
    $method = $_SERVER['REQUEST_METHOD'] ?? 'GET';
    if ($method !== 'GET' && $method !== 'POST') { header('Allow: GET, POST'); craftJson(['ok' => false, 'error' => 'Método no permitido.'], 405); return; }
    $key = craftKey();
    if ($key === null) { craftJson(['ok' => false, 'error' => 'Inicia la sesión en la plataforma para guardar en la nube.'], 403); return; }
    if ($method === 'GET') {
        $doc = craftRead($key);
        craftJson(['ok' => true, 'doc' => $doc === null ? null : [
            'name' => (string)$doc['name'], 'data' => (string)$doc['data'], 'state' => (string)($doc['state'] ?? ''),
            'autosave' => !empty($doc['autosave']), 'updatedAt' => (int)($doc['updatedAt'] ?? 0), 'size' => (int)($doc['size'] ?? 0),
        ]]);
        return;
    }
    if (!function_exists('mldsaOriginAllowed') || !mldsaOriginAllowed()) { craftJson(['ok' => false, 'error' => 'Se requiere una solicitud del mismo origen.'], 403); return; }
    $limit = securityRateAllowSliding('craft_write', 120, 60);
    if (empty($limit['allowed'])) { craftJson(['ok' => false, 'error' => 'Demasiados guardados seguidos. Espera un momento.'], 429); return; }
    $len = (int)($_SERVER['CONTENT_LENGTH'] ?? 0);
    if ($len > CRAFT_MAX_BODY) { craftJson(['ok' => false, 'error' => 'El documento es demasiado grande para guardarlo en la nube.'], 413); return; }
    $raw = (string)file_get_contents('php://input', false, null, 0, CRAFT_MAX_BODY + 1);
    if (strlen($raw) > CRAFT_MAX_BODY) { craftJson(['ok' => false, 'error' => 'El documento es demasiado grande para guardarlo en la nube.'], 413); return; }
    $body = json_decode($raw, true);
    if (!is_array($body)) { craftJson(['ok' => false, 'error' => 'JSON no válido.'], 400); return; }
    if (($body['action'] ?? '') === 'clear') { craftForget($key); craftJson(['ok' => true]); return; }

    $state = $body['state'] ?? '';
    if (!is_string($state) || strlen($state) > CRAFT_MAX_STATE) { craftJson(['ok' => false, 'error' => 'Estado no válido.'], 422); return; }
    if ($state !== '' && json_decode($state, true) === null) { craftJson(['ok' => false, 'error' => 'Estado no válido.'], 422); return; }
    if (!is_bool($body['autosave'] ?? null)) { craftJson(['ok' => false, 'error' => 'Datos no válidos.'], 422); return; }
    $current = craftRead($key);
    $data = $body['data'] ?? null;
    if ($data === null) {
        // View state / AutoSave flag only: there must already be a stored copy.
        if ($current === null) { craftJson(['ok' => false, 'error' => 'No hay documento guardado.'], 409); return; }
        $current['state'] = $state; $current['autosave'] = $body['autosave']; $current['updatedAt'] = time();
        craftWrite($key, $current);
        craftJson(['ok' => true]);
        return;
    }
    if (!is_string($data) || $data === '' || strlen($data) > (int)(CRAFT_MAX_DOC * 4 / 3) + 8) { craftJson(['ok' => false, 'error' => 'El documento es demasiado grande para guardarlo en la nube.'], 413); return; }
    $bytes = base64_decode($data, true);
    if ($bytes === false || strlen($bytes) < 4 || strlen($bytes) > CRAFT_MAX_DOC || substr($bytes, 0, 2) !== 'PK') { craftJson(['ok' => false, 'error' => 'El archivo no es un documento válido.'], 422); return; }
    craftWrite($key, ['name' => craftCleanName($body['name'] ?? ''), 'data' => $data, 'state' => $state, 'autosave' => $body['autosave'], 'updatedAt' => time(), 'size' => strlen($bytes)]);
    craftJson(['ok' => true, 'size' => strlen($bytes)]);
}
