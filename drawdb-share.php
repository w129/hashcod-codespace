<?php
/**
 * Share / version-history backend for the embedded drawDB (third_party/drawdb). It speaks the small "gist" API the app expects
 * (src/api/gists.js), so Share links and "Versions" work without any external server. Mounted at /api/drawdb-share (public/config.js).
 *
 *   POST   /gists                          {filename, content}            -> 201 {data:{id}}
 *   PATCH  /gists/{id}                     {filename, content?}           -> {deleted}   (no content = remove that file; no files left = gist deleted)
 *   GET    /gists/{id}                     -> {data:{files:{name:{content}}}}   (latest version of every file)
 *   GET    /gists/{id}/{version}           -> {data:{files:{name:{content}}}}   (that version)
 *   GET    /gists/{id}/file-versions/{file}?limit&cursor -> {data:[{version, committed_at}], pagination:{hasMore, cursor}}   (newest first)
 *   GET    /gists/{id}/file/{file}/compare/{a}/{b} -> {data:{contentA, contentB}}
 *   DELETE /gists/{id}
 *
 * Ids are 128-bit random tokens: whoever has the link can read and change that diagram (like a secret gist). Access to the API is any active
 * platform period (free or Pro; router guard); writes also need a same-origin request and are rate limited. Storage: data_storage/drawdb-share/.
 */

require_once __DIR__ . '/shared-kv.php';

const DRAWDB_SHARE_MAX_CONTENT = 2097152;   // 2 MB per version
const DRAWDB_SHARE_MAX_VERSIONS = 100;      // per file; the oldest are dropped
const DRAWDB_SHARE_FILES = ['share.json', 'versionned.json'];

function drawdbShareDir(): string {
    $dir = (getenv('HASHCOD_DRAWDB_SHARE_DIR') ?: __DIR__ . '/data_storage/drawdb-share');
    if (!is_dir($dir)) @mkdir($dir, 0700, true);
    return $dir;
}
function drawdbShareJson(array $payload, int $code = 200): void {
    http_response_code($code);
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store');
    echo json_encode($payload, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
}
function drawdbSharePath(string $id): ?string { return preg_match('/^[a-f0-9]{32}$/', $id) ? drawdbShareDir() . '/' . $id . '.json' : null; }

/** Reads a gist; [$doc|null, $handle|null]. With $lock the file stays locked until drawdbShareSave()/drawdbShareRelease(). */
function drawdbShareLoad(string $id, bool $lock = false) {
    if (drawdbShareShared()) {   // read-only path (PATCH goes through drawdbSharePatchShared)
        $raw = preg_match('/^[a-f0-9]{32}$/', $id) ? sharedKvGet('drawdb-share', $id) : null;
        $doc = $raw === null ? null : json_decode($raw, true);
        return [is_array($doc) && isset($doc['files']) && is_array($doc['files']) ? $doc : null, null];
    }
    $path = drawdbSharePath($id);
    if ($path === null || !is_file($path)) return [null, null];
    $h = fopen($path, 'r+');
    if (!$h) return [null, null];
    flock($h, $lock ? LOCK_EX : LOCK_SH);
    $doc = json_decode((string)stream_get_contents($h), true);
    if (!is_array($doc) || !isset($doc['files']) || !is_array($doc['files'])) { flock($h, LOCK_UN); fclose($h); return [null, null]; }
    if (!$lock) { flock($h, LOCK_UN); fclose($h); return [$doc, null]; }
    return [$doc, $h];
}
function drawdbShareSave($h, array $doc): void {
    ftruncate($h, 0); rewind($h);
    fwrite($h, json_encode($doc, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES));
    fflush($h); flock($h, LOCK_UN); fclose($h);
}
function drawdbShareRelease($h): void { if ($h) { flock($h, LOCK_UN); fclose($h); } }

function drawdbShareFileName($v): ?string { return is_string($v) && in_array($v, DRAWDB_SHARE_FILES, true) ? $v : null; }
function drawdbShareLatest(array $versions): ?array { return $versions ? $versions[count($versions) - 1] : null; }

/** With a shared database the gists live there (every instance sees them); without one, the instance-local files below, as before. */
function drawdbShareShared(): bool { return sharedKvEnabled(); }

function drawdbShareHandleApi($uri): bool {
    try { return drawdbShareHandleApiInner($uri); }
    catch (RuntimeException $e) {
        if ($e->getMessage() !== 'shared_kv_unavailable') throw $e;
        drawdbShareJson(['ok' => false, 'error' => 'El servicio de compartir no está disponible. Inténtalo en unos minutos.'], 503);
        return true;
    }
}

/** PATCH on a shared gist: the whole read-modify-write runs under a row lock. @return array{0:int,1:array} */
function drawdbSharePatchShared(string $id, array $body, string $now): array {
    $result = [404, ['ok' => false, 'error' => 'No encontrado']];
    sharedKvUpdate('drawdb-share', $id, function (?string $cur) use (&$result, $body, $now) {
        $doc = json_decode((string)$cur, true);
        if (!is_array($doc) || !isset($doc['files']) || !is_array($doc['files'])) return ['keep'];
        $file = drawdbShareFileName($body['filename'] ?? null);
        if ($file === null) { $result = [422, ['ok' => false, 'error' => 'Archivo no válido']]; return ['keep']; }
        if (array_key_exists('content', $body) && $body['content'] !== null) {
            if (!is_string($body['content']) || $body['content'] === '' || strlen($body['content']) > DRAWDB_SHARE_MAX_CONTENT) { $result = [422, ['ok' => false, 'error' => 'Contenido no válido']]; return ['keep']; }
            $doc['files'][$file][] = ['version' => bin2hex(random_bytes(10)), 'committed_at' => $now, 'content' => $body['content']];
            if (count($doc['files'][$file]) > DRAWDB_SHARE_MAX_VERSIONS) $doc['files'][$file] = array_slice($doc['files'][$file], -DRAWDB_SHARE_MAX_VERSIONS);
            $result = [200, ['deleted' => false]];
            return ['write', json_encode($doc, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES)];
        }
        unset($doc['files'][$file]);
        if (!$doc['files']) { $result = [200, ['deleted' => true]]; return ['delete']; }
        $result = [200, ['deleted' => false]];
        return ['write', json_encode($doc, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES)];
    });
    return $result;
}

function drawdbShareHandleApiInner($uri): bool {
    $uri = (string)$uri;
    if (strpos($uri, '/api/drawdb-share/gists') !== 0) return false;
    $path = trim(substr($uri, strlen('/api/drawdb-share/gists')), '/');
    $parts = $path === '' ? [] : explode('/', $path);
    $method = $_SERVER['REQUEST_METHOD'] ?? 'GET';
    if ($method !== 'GET') {
        if (!function_exists('mldsaOriginAllowed') || !mldsaOriginAllowed()) { drawdbShareJson(['ok' => false, 'error' => 'Se requiere una solicitud del mismo origen.'], 403); return true; }
        $limit = securityRateAllowSliding('drawdb_share_write', 60, 60);
        if (empty($limit['allowed'])) { drawdbShareJson(['ok' => false, 'error' => 'Demasiadas operaciones seguidas. Espera un minuto.'], 429); return true; }
    }
    $body = [];
    if ($method === 'POST' || $method === 'PATCH') {
        $raw = (string)file_get_contents('php://input', false, null, 0, DRAWDB_SHARE_MAX_CONTENT + 4096);
        $body = json_decode($raw, true);
        if (!is_array($body)) { drawdbShareJson(['ok' => false, 'error' => 'JSON no válido'], 400); return true; }
    }
    $now = gmdate('Y-m-d\TH:i:s\Z');

    if ($method === 'POST' && !$parts) {
        $file = drawdbShareFileName($body['filename'] ?? null); $content = $body['content'] ?? null;
        if ($file === null || !is_string($content) || $content === '' || strlen($content) > DRAWDB_SHARE_MAX_CONTENT) { drawdbShareJson(['ok' => false, 'error' => 'Contenido no válido'], 422); return true; }
        $id = bin2hex(random_bytes(16));
        $doc = ['created' => $now, 'files' => [$file => [['version' => bin2hex(random_bytes(10)), 'committed_at' => $now, 'content' => $content]]]];
        if (drawdbShareShared()) sharedKvInsertOnce('drawdb-share', $id, json_encode($doc, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES));
        else {
            file_put_contents(drawdbSharePath($id), json_encode($doc, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES), LOCK_EX);
            @chmod(drawdbSharePath($id), 0600);
        }
        drawdbShareJson(['data' => ['id' => $id]], 201); return true;
    }
    $id = $parts[0] ?? '';
    if (drawdbSharePath($id) === null) { drawdbShareJson(['ok' => false, 'error' => 'No encontrado'], 404); return true; }

    if ($method === 'PATCH' && count($parts) === 1 && drawdbShareShared()) {
        [$code, $payload] = drawdbSharePatchShared($id, $body, $now);
        drawdbShareJson($payload, $code); return true;
    }
    if ($method === 'PATCH' && count($parts) === 1) {
        [$doc, $h] = drawdbShareLoad($id, true);
        if ($doc === null) { drawdbShareJson(['ok' => false, 'error' => 'No encontrado'], 404); return true; }
        $file = drawdbShareFileName($body['filename'] ?? null);
        if ($file === null) { drawdbShareRelease($h); drawdbShareJson(['ok' => false, 'error' => 'Archivo no válido'], 422); return true; }
        if (array_key_exists('content', $body) && $body['content'] !== null) {
            if (!is_string($body['content']) || strlen($body['content']) > DRAWDB_SHARE_MAX_CONTENT) { drawdbShareRelease($h); drawdbShareJson(['ok' => false, 'error' => 'Contenido no válido'], 422); return true; }
            $doc['files'][$file][] = ['version' => bin2hex(random_bytes(10)), 'committed_at' => $now, 'content' => $body['content']];
            if (count($doc['files'][$file]) > DRAWDB_SHARE_MAX_VERSIONS) $doc['files'][$file] = array_slice($doc['files'][$file], -DRAWDB_SHARE_MAX_VERSIONS);
            drawdbShareSave($h, $doc); drawdbShareJson(['deleted' => false]); return true;
        }
        unset($doc['files'][$file]);
        if (!$doc['files']) { drawdbShareRelease($h); @unlink(drawdbSharePath($id)); drawdbShareJson(['deleted' => true]); return true; }
        drawdbShareSave($h, $doc); drawdbShareJson(['deleted' => false]); return true;
    }
    if ($method === 'DELETE' && count($parts) === 1) { if (drawdbShareShared()) sharedKvDelete('drawdb-share', $id); else @unlink(drawdbSharePath($id)); drawdbShareJson(['ok' => true]); return true; }
    if ($method !== 'GET') { header('Allow: GET, POST, PATCH, DELETE'); drawdbShareJson(['ok' => false, 'error' => 'Método no permitido'], 405); return true; }

    [$doc] = drawdbShareLoad($id);
    if ($doc === null) { drawdbShareJson(['ok' => false, 'error' => 'No encontrado'], 404); return true; }
    if (count($parts) === 1) {
        $files = [];
        foreach ($doc['files'] as $name => $versions) if ($last = drawdbShareLatest($versions)) $files[$name] = ['content' => $last['content']];
        drawdbShareJson(['data' => ['id' => $id, 'files' => $files]]); return true;
    }
    if (count($parts) === 2 && preg_match('/^[a-f0-9]{20}$/', $parts[1])) {                       // one version
        foreach ($doc['files'] as $name => $versions) foreach ($versions as $v) if ($v['version'] === $parts[1]) { drawdbShareJson(['data' => ['files' => [$name => ['content' => $v['content']]]]]); return true; }
        drawdbShareJson(['ok' => false, 'error' => 'Versión no encontrada'], 404); return true;
    }
    if (count($parts) === 3 && $parts[1] === 'file-versions' && ($file = drawdbShareFileName($parts[2])) !== null) {
        $all = array_reverse($doc['files'][$file] ?? []);                                          // newest first
        $limit = max(1, min(50, (int)($_GET['limit'] ?? 10))); $offset = max(0, (int)($_GET['cursor'] ?? 0));
        $page = array_slice($all, $offset, $limit);
        $has = $offset + $limit < count($all);
        drawdbShareJson(['data' => array_map(fn($v) => ['version' => $v['version'], 'committed_at' => $v['committed_at']], $page), 'pagination' => ['hasMore' => $has, 'cursor' => $has ? (string)($offset + $limit) : null]]); return true;
    }
    if (count($parts) === 6 && $parts[1] === 'file' && $parts[3] === 'compare' && ($file = drawdbShareFileName($parts[2])) !== null) {
        $find = function (string $version) use ($doc, $file) { foreach ($doc['files'][$file] ?? [] as $v) if ($v['version'] === $version) return $v['content']; return null; };
        $a = $find($parts[4]); $b = $parts[5] === 'null' ? null : $find($parts[5]);
        if ($a === null) { drawdbShareJson(['ok' => false, 'error' => 'Versión no encontrada'], 404); return true; }
        drawdbShareJson(['data' => ['contentA' => $a, 'contentB' => $b]]); return true;
    }
    drawdbShareJson(['ok' => false, 'error' => 'Ruta no encontrada'], 404);
    return true;
}
