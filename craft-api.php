<?php
/**
 * Hashcod Craft (the WordCraft editor, wordcraft-build/): the documents kept in the platform database so the editor reopens where it was left.
 *
 *   GET  /api/hashcod-craft               -> {ok, docs:[{id,name,size,updatedAt,autosave}] newest first, latest:{id,name,autosave,updatedAt,state}|null, usedBytes}
 *   GET  /api/hashcod-craft?id=ID         -> the .docx bytes of that document (application/octet-stream)
 *   POST /api/hashcod-craft  (multipart: id, name, autosave "1"|"0", state JSON, doc = the .docx file | no file = update only the view state / flag)
 *   POST /api/hashcod-craft  (JSON) {action:"delete", id} | {action:"clear"} | {action:"recovery.create"} | {action:"recovery.use", code}
 *
 * Up to 25 documents of 25 MB each per platform session (100 MB in all). A session is the signed period cookie's token (hashed); the recovery code
 * ("recovery.create") lets a new session (another browser, cleared site data) take over a copy of those documents with "recovery.use": whoever
 * has the code can read them, so it is shown once and treated like a password. Open to free and Pro periods (router guard); writes need a same-origin
 * request and are rate limited. Storage: the shared PostgreSQL store when enabled (every replica sees it), otherwise files under data_storage/craft/
 * (desktop edition and local runs; HASHCOD_CRAFT_DIR overrides). The editor only sends while the user has AutoSave on.
 */
require_once __DIR__ . '/shared-kv.php';

const CRAFT_MAX_DOC = 26214400;        // 25 MB per .docx
const CRAFT_MAX_DOCS = 25;             // per session
const CRAFT_MAX_TOTAL = 104857600;     // 100 MB per session
const CRAFT_MAX_STATE = 16384;         // view state JSON

function craftJson(array $payload, int $code = 200): void {
    http_response_code($code);
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store');
    header('X-Content-Type-Options: nosniff');
    echo json_encode($payload, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
}

function craftKey(): ?string {
    if (!function_exists('platformPeriodData')) require_once __DIR__ . '/platform-period-lib.php';
    $data = platformPeriodData();
    $token = is_array($data) ? (string)($data['token'] ?? '') : '';
    return $token === '' ? null : substr(hash('sha256', 'hashcod-craft:v1:' . $token), 0, 40);
}

function craftDir(string $key): string {
    $dir = (getenv('HASHCOD_CRAFT_DIR') ?: __DIR__ . '/data_storage/craft') . '/' . $key;
    if (!is_dir($dir)) @mkdir($dir, 0700, true);
    return $dir;
}
/** Writes a file atomically (a reader sees the old or the new content, never half of it). */
function craftAtomicWrite(string $path, string $bytes): void {
    $tmp = $path . '.' . bin2hex(random_bytes(4)) . '.tmp';
    file_put_contents($tmp, $bytes, LOCK_EX); @chmod($tmp, 0600);
    rename($tmp, $path);
}
function craftValidId($id): bool { return is_string($id) && preg_match('/^[a-f0-9]{16,32}$/', $id) === 1; }

/** The index of a session: {docs: {id: {name,size,updatedAt,autosave,state}}}. */
function craftIndex(string $key): array {
    $raw = sharedKvEnabled() ? sharedKvGet('hashcod-craft', 'idx:' . $key) : (is_file($f = craftDir($key) . '/index.json') ? (string)file_get_contents($f) : null);
    $idx = $raw === null || $raw === '' ? null : json_decode($raw, true);
    return is_array($idx) && isset($idx['docs']) && is_array($idx['docs']) ? $idx : ['docs' => []];
}
function craftIndexSave(string $key, array $idx): void {
    $raw = json_encode($idx, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    if (sharedKvEnabled()) { sharedKvPut('hashcod-craft', 'idx:' . $key, $raw); return; }
    craftAtomicWrite(craftDir($key) . '/index.json', $raw);
}
function craftBlobGet(string $key, string $id): ?string {
    if (sharedKvEnabled()) { $b = sharedKvGet('hashcod-craft', 'doc:' . $key . ':' . $id); return $b === null ? null : (base64_decode($b, true) ?: null); }
    $f = craftDir($key) . '/' . $id . '.docx'; return is_file($f) ? (string)file_get_contents($f) : null;
}
function craftBlobPut(string $key, string $id, string $bytes): void {
    if (sharedKvEnabled()) { sharedKvPut('hashcod-craft', 'doc:' . $key . ':' . $id, base64_encode($bytes)); return; }
    craftAtomicWrite(craftDir($key) . '/' . $id . '.docx', $bytes);
}
function craftBlobDelete(string $key, string $id): void {
    if (sharedKvEnabled()) { sharedKvDelete('hashcod-craft', 'doc:' . $key . ':' . $id); return; }
    @unlink(craftDir($key) . '/' . $id . '.docx');
}
function craftUsed(array $idx): int { $n = 0; foreach ($idx['docs'] as $d) $n += (int)($d['size'] ?? 0); return $n; }
function craftSorted(array $idx): array {
    $docs = [];
    foreach ($idx['docs'] as $id => $d) $docs[] = ['id' => (string)$id, 'name' => (string)$d['name'], 'size' => (int)$d['size'], 'updatedAt' => (int)$d['updatedAt'], 'autosave' => !empty($d['autosave'])];
    usort($docs, fn($a, $b) => $b['updatedAt'] <=> $a['updatedAt']);
    return $docs;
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
    require_once __DIR__ . '/account-addons-lib.php';
    accountAddonGuard('craft');   // sold apart: the saved documents stay stored, and reopen once an administrator assigns it
    try { craftHandleApiInner(); }
    catch (RuntimeException $e) {
        if ($e->getMessage() !== 'shared_kv_unavailable') throw $e;
        craftJson(['ok' => false, 'error' => 'El guardado en la nube no está disponible. Inténtalo en unos minutos.'], 503);
    }
    return true;
}

function craftDocs(string $key): array {
    $idx = craftIndex($key); $docs = craftSorted($idx);
    $latest = null;
    if ($docs) { $d = $idx['docs'][$docs[0]['id']]; $latest = ['id' => $docs[0]['id'], 'name' => $docs[0]['name'], 'autosave' => $docs[0]['autosave'], 'updatedAt' => $docs[0]['updatedAt'], 'state' => (string)($d['state'] ?? '')]; }
    return ['ok' => true, 'docs' => $docs, 'latest' => $latest, 'usedBytes' => craftUsed($idx), 'maxBytes' => CRAFT_MAX_TOTAL];
}

function craftHandleApiInner(): void {
    $method = $_SERVER['REQUEST_METHOD'] ?? 'GET';
    if ($method !== 'GET' && $method !== 'POST') { header('Allow: GET, POST'); craftJson(['ok' => false, 'error' => 'Método no permitido.'], 405); return; }
    $key = craftKey();
    if ($key === null) { craftJson(['ok' => false, 'error' => 'Inicia la sesión en la plataforma para guardar en la nube.'], 403); return; }
    if ($method === 'GET') {
        $readLimit = securityRateAllowSliding('craft_read', 240, 60);
        if (empty($readLimit['allowed'])) { craftJson(['ok' => false, 'error' => 'Demasiadas consultas seguidas. Espera un momento.'], 429); return; }
        $id = $_GET['id'] ?? null;
        if ($id === null) { craftJson(craftDocs($key)); return; }
        if (!craftValidId($id)) { craftJson(['ok' => false, 'error' => 'Documento no válido.'], 400); return; }
        $bytes = craftBlobGet($key, $id);
        if ($bytes === null) { craftJson(['ok' => false, 'error' => 'No encontrado.'], 404); return; }
        header('Content-Type: application/octet-stream'); header('Cache-Control: no-store'); header('X-Content-Type-Options: nosniff'); header('Content-Length: ' . strlen($bytes));
        echo $bytes; return;
    }
    if (!function_exists('mldsaOriginAllowed') || !mldsaOriginAllowed()) { craftJson(['ok' => false, 'error' => 'Se requiere una solicitud del mismo origen.'], 403); return; }
    $limit = securityRateAllowSliding('craft_write', 240, 60);
    if (empty($limit['allowed'])) { craftJson(['ok' => false, 'error' => 'Demasiados guardados seguidos. Espera un momento.'], 429); return; }

    $ctype = strtolower((string)($_SERVER['CONTENT_TYPE'] ?? ''));
    if (strpos($ctype, 'application/json') === 0) { craftJsonAction($key); return; }
    if (strpos($ctype, 'multipart/form-data') !== 0) { craftJson(['ok' => false, 'error' => 'Formato no válido.'], 415); return; }
    // A save: multipart with the file, or without it (view state / flag only).
    if (empty($_POST) && empty($_FILES) && (int)($_SERVER['CONTENT_LENGTH'] ?? 0) > 0) { craftJson(['ok' => false, 'error' => 'El documento es demasiado grande para guardarlo en la nube (máximo 25 MB).'], 413); return; }
    $id = $_POST['id'] ?? null; $state = $_POST['state'] ?? ''; $autosave = $_POST['autosave'] ?? '';
    if (!craftValidId($id)) { craftJson(['ok' => false, 'error' => 'Documento no válido.'], 422); return; }
    if (!is_string($state) || strlen($state) > CRAFT_MAX_STATE || ($state !== '' && json_decode($state, true) === null)) { craftJson(['ok' => false, 'error' => 'Estado no válido.'], 422); return; }
    if ($autosave !== '1' && $autosave !== '0') { craftJson(['ok' => false, 'error' => 'Datos no válidos.'], 422); return; }
    $idx = craftIndex($key);
    $file = $_FILES['doc'] ?? null;
    if ($file === null) {
        if (!isset($idx['docs'][$id])) { craftJson(['ok' => false, 'error' => 'No hay documento guardado.'], 409); return; }
        $idx['docs'][$id]['state'] = $state; $idx['docs'][$id]['autosave'] = $autosave === '1'; $idx['docs'][$id]['updatedAt'] = time();
        craftIndexSave($key, $idx); craftJson(['ok' => true]); return;
    }
    if (!is_array($file) || ($file['error'] ?? UPLOAD_ERR_NO_FILE) !== UPLOAD_ERR_OK || !is_uploaded_file((string)$file['tmp_name'])) { craftJson(['ok' => false, 'error' => 'El documento es demasiado grande para guardarlo en la nube (máximo 25 MB).'], 413); return; }
    $size = (int)$file['size'];
    if ($size < 4 || $size > CRAFT_MAX_DOC) { craftJson(['ok' => false, 'error' => 'El documento es demasiado grande para guardarlo en la nube (máximo 25 MB).'], 413); return; }
    $bytes = (string)file_get_contents((string)$file['tmp_name']);
    if (substr($bytes, 0, 2) !== 'PK') { craftJson(['ok' => false, 'error' => 'El archivo no es un documento válido.'], 422); return; }
    $others = $idx; unset($others['docs'][$id]);
    if (craftUsed($others) + $size > CRAFT_MAX_TOTAL) { craftJson(['ok' => false, 'error' => 'Tu espacio en la nube (100 MB) está lleno: borra algún documento en Archivo › Abrir.'], 413); return; }
    if (!isset($idx['docs'][$id]) && count($idx['docs']) >= CRAFT_MAX_DOCS) { craftJson(['ok' => false, 'error' => 'Ya tienes 25 documentos en la nube: borra alguno en Archivo › Abrir.'], 413); return; }
    craftBlobPut($key, $id, $bytes);
    $idx['docs'][$id] = ['name' => craftCleanName($_POST['name'] ?? ''), 'size' => $size, 'updatedAt' => time(), 'autosave' => $autosave === '1', 'state' => $state];
    craftIndexSave($key, $idx);
    craftJson(['ok' => true, 'size' => $size]);
}

function craftJsonAction(string $key): void {
    $raw = (string)file_get_contents('php://input', false, null, 0, 8193);
    $body = strlen($raw) > 8192 ? null : json_decode($raw, true);
    if (!is_array($body)) { craftJson(['ok' => false, 'error' => 'JSON no válido.'], 400); return; }
    $action = (string)($body['action'] ?? '');
    if ($action === 'delete') {
        $id = $body['id'] ?? null;
        if (!craftValidId($id)) { craftJson(['ok' => false, 'error' => 'Documento no válido.'], 422); return; }
        $idx = craftIndex($key);
        if (isset($idx['docs'][$id])) { unset($idx['docs'][$id]); craftIndexSave($key, $idx); }
        craftBlobDelete($key, $id);
        craftJson(['ok' => true] + craftDocs($key)); return;
    }
    if ($action === 'clear') {
        foreach (array_keys(craftIndex($key)['docs']) as $id) craftBlobDelete($key, (string)$id);
        craftIndexSave($key, ['docs' => []]);
        craftJson(['ok' => true] + craftDocs($key)); return;
    }
    if ($action === 'recovery.create') {
        $alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; $code = '';
        for ($i = 0; $i < 20; $i++) $code .= $alphabet[random_int(0, 31)];
        $stored = json_encode(['key' => $key, 'created' => time()]);
        if (sharedKvEnabled()) sharedKvPut('hashcod-craft', 'code:' . hash('sha256', $code), (string)$stored);
        else craftAtomicWrite(craftDir('_codes') . '/' . hash('sha256', $code) . '.json', (string)$stored);
        craftJson(['ok' => true, 'code' => implode('-', str_split($code, 5))]); return;
    }
    if ($action === 'recovery.use') {
        $limit = securityRateAllowSliding('craft_recovery', 10, 600);
        if (empty($limit['allowed'])) { craftJson(['ok' => false, 'error' => 'Demasiados intentos. Espera unos minutos.'], 429); return; }
        $code = strtoupper(preg_replace('/[^A-Za-z0-9]/', '', (string)($body['code'] ?? '')) ?? '');
        if (strlen($code) !== 20) { craftJson(['ok' => false, 'error' => 'Código no válido.'], 422); return; }
        $h = hash('sha256', $code);
        $raw = sharedKvEnabled() ? sharedKvGet('hashcod-craft', 'code:' . $h) : (is_file($f = craftDir('_codes') . '/' . $h . '.json') ? (string)file_get_contents($f) : null);
        $info = $raw === null ? null : json_decode($raw, true);
        if (!is_array($info) || !is_string($info['key'] ?? null) || !preg_match('/^[a-f0-9]{40}$/', $info['key'])) { craftJson(['ok' => false, 'error' => 'Código no válido o caducado.'], 404); return; }
        $src = craftIndex($info['key']); $dst = craftIndex($key); $copied = 0;
        foreach ($src['docs'] as $id => $d) {
            if (isset($dst['docs'][$id]) || count($dst['docs']) >= CRAFT_MAX_DOCS || craftUsed($dst) + (int)$d['size'] > CRAFT_MAX_TOTAL) continue;
            $bytes = craftBlobGet($info['key'], (string)$id);
            if ($bytes === null) continue;
            craftBlobPut($key, (string)$id, $bytes); $dst['docs'][$id] = $d; $copied++;
        }
        craftIndexSave($key, $dst);
        craftJson(['ok' => true, 'copied' => $copied] + craftDocs($key)); return;
    }
    craftJson(['ok' => false, 'error' => 'Acción no válida.'], 400);
}
