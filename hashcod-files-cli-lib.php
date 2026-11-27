<?php
declare(strict_types=1);
/**
 * Comando de terminal de Files (docs/FILES_CLI.md): `npx -y https://<dominio>/npm/hashcod-files.tgz ls`.
 *
 * - Vínculos: la lista de la nube de Files es común a todas las cuentas (cada archivo lo protege su propio código), así que la
 *   plataforma anota de quién es cada archivo que se sube: al preparar la subida (files.prepare) se vincula el id del archivo a
 *   la cuenta con sesión y al período del navegador. Un archivo anterior se vincula demostrando su código (hfcliLinkByCode).
 *   El comando solo ve los archivos vinculados a su cuenta: nunca los de otra.
 * - Tokens: «hcf_…» (192 bits). Se guarda solo su SHA-256; el período del navegador que lo creó va cifrado (secretsEncrypt)
 *   para que el comando pueda descargar con las mismas reglas que la web. Hasta 5 por cuenta, revocables.
 * Almacén: PostgreSQL compartido (shared-kv.php) si está configurado; si no, archivos locales con bloqueo.
 */
require_once __DIR__ . '/shared-kv.php';
if (!function_exists('secretsEncrypt')) require_once __DIR__ . '/secrets.php';

const HFCLI_NS = 'files-cli';
const HFCLI_MAX_TOKENS = 5;
const HFCLI_MAX_LINKS = 5000;
const HFCLI_PACKAGE = 'hashcod-files';
const HFCLI_VERSION = '1.0.0';

/* ---------- almacén ---------- */

function hfcliFile(string $key): string {
    $dir = __DIR__ . '/data_storage/files-cli';
    if (!is_dir($dir)) @mkdir($dir, 0700, true);
    return $dir . '/' . hash('sha256', $key) . '.json';
}
function hfcliGet(string $key): ?array {
    if (sharedKvEnabled()) { $raw = sharedKvGet(HFCLI_NS, $key); }
    else { $raw = is_file(hfcliFile($key)) ? (string)file_get_contents(hfcliFile($key)) : null; }
    $data = $raw === null ? null : json_decode($raw, true);
    return is_array($data) ? $data : null;
}
/** Lee, transforma y guarda atómicamente; $fn recibe el valor actual (o null) y devuelve el nuevo (null = borrar). */
function hfcliUpdate(string $key, callable $fn): ?array {
    $result = null;
    if (sharedKvEnabled()) {
        sharedKvUpdate(HFCLI_NS, $key, function (?string $raw) use ($fn, &$result) {
            $current = $raw === null ? null : json_decode($raw, true);
            $result = $fn(is_array($current) ? $current : null);
            return $result === null ? ['delete'] : ['write', (string)json_encode($result, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE)];
        }, true);
        return $result;
    }
    $path = hfcliFile($key);
    $h = fopen($path, 'c+');
    if ($h === false) throw new RuntimeException('files_cli_store');
    try {
        flock($h, LOCK_EX);
        $current = json_decode((string)stream_get_contents($h), true);
        $result = $fn(is_array($current) ? $current : null);
        ftruncate($h, 0); rewind($h);
        if ($result !== null) fwrite($h, (string)json_encode($result, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE));
        fflush($h);
    } finally { flock($h, LOCK_UN); fclose($h); }
    if ($result === null) @unlink($path);
    return $result;
}

/* ---------- vínculos archivo ↔ cuenta ---------- */

function hfcliValidFileId(string $id): bool { return preg_match('/^[A-Za-z0-9_-]{8,80}$/D', $id) === 1; }
function hfcliPeriodId(string $periodToken): ?string {
    $id = explode('.', $periodToken, 2)[0];
    return preg_match('/^[a-f0-9-]{36}$/D', $id) === 1 ? $id : null;
}
function hfcliAddLink(string $ownerKey, string $fileId): void {
    hfcliUpdate($ownerKey, function (?array $data) use ($fileId) {
        $ids = array_values(array_filter((array)($data['ids'] ?? []), 'is_string'));
        if (!in_array($fileId, $ids, true)) $ids[] = $fileId;
        return ['ids' => array_slice($ids, -HFCLI_MAX_LINKS)];
    });
}
/** Al preparar una subida: el archivo queda vinculado a la cuenta con sesión (si la hay) y al período del navegador. */
function hfcliRecordUpload(?string $uid, string $periodToken, string $fileId): void {
    if (!hfcliValidFileId($fileId)) return;
    if ($uid !== null && $uid !== '') hfcliAddLink('owner:u:' . $uid, $fileId);
    if (($period = hfcliPeriodId($periodToken)) !== null) hfcliAddLink('owner:p:' . $period, $fileId);
}
/** Ids de archivo de una cuenta: los subidos con su sesión y los del período del navegador que creó el token. */
function hfcliOwnedIds(string $uid, ?string $periodToken = null): array {
    $ids = (array)(hfcliGet('owner:u:' . $uid)['ids'] ?? []);
    if ($periodToken !== null && ($period = hfcliPeriodId($periodToken)) !== null) $ids = array_merge($ids, (array)(hfcliGet('owner:p:' . $period)['ids'] ?? []));
    return array_values(array_unique(array_filter($ids, 'is_string')));
}
function hfcliLink(string $uid, string $fileId): void { if (hfcliValidFileId($fileId)) hfcliAddLink('owner:u:' . $uid, $fileId); }

/* ---------- tokens ---------- */

function hfcliB64(string $raw): string { return rtrim(strtr(base64_encode($raw), '+/', '-_'), '='); }
function hfcliTokenHash(string $token): string { return hash('sha256', 'hashcod-files-cli|' . $token); }

/** Crea un token; el valor solo se devuelve aquí, una vez. */
function hfcliCreateToken(string $uid, string $dni, string $periodToken, string $label): array {
    $token = 'hcf_' . hfcliB64(random_bytes(24));
    $hash = hfcliTokenHash($token);
    $id = substr($hash, 0, 12);
    $record = ['uid' => $uid, 'dni' => $dni, 'period' => $periodToken !== '' ? secretsEncrypt($periodToken) : '', 'label' => $label,
        'created' => time(), 'lastUsed' => 0, 'last4' => substr($token, -4), 'id' => $id];
    $added = false;
    hfcliUpdate('tokens:' . $uid, function (?array $data) use ($record, &$added) {
        $list = array_values(array_filter((array)($data['list'] ?? []), 'is_array'));
        if (count($list) >= HFCLI_MAX_TOKENS) return $data;
        $list[] = ['id' => $record['id'], 'label' => $record['label'], 'created' => $record['created'], 'last4' => $record['last4']];
        $added = true;
        return ['list' => $list];
    });
    if (!$added) throw new LengthException('Tienes ' . HFCLI_MAX_TOKENS . ' tokens: revoca uno antes de crear otro.');
    hfcliUpdate('token:' . $hash, fn() => $record);
    return ['token' => $token, 'id' => $id];
}
function hfcliTokens(string $uid): array {
    $out = [];
    foreach ((array)(hfcliGet('tokens:' . $uid)['list'] ?? []) as $item) {
        if (!is_array($item)) continue;
        $out[] = ['id' => (string)$item['id'], 'label' => (string)($item['label'] ?? ''), 'created' => (int)($item['created'] ?? 0), 'last4' => (string)($item['last4'] ?? '')];
    }
    return $out;
}
function hfcliRevoke(string $uid, string $id): bool {
    $found = false;
    hfcliUpdate('tokens:' . $uid, function (?array $data) use ($id, &$found) {
        $list = [];
        foreach ((array)($data['list'] ?? []) as $item) {
            if (!is_array($item)) continue;
            if (($item['id'] ?? '') === $id) { $found = true; continue; }
            $list[] = $item;
        }
        return ['list' => $list];
    });
    if ($found) hfcliUpdate('revoked:' . $id, fn() => ['at' => time()]);
    return $found;
}
/** Token del comando → registro (uid, dni, período descifrado) o null si no existe, está mal formado o fue revocado. */
function hfcliAuth(string $token): ?array {
    if (preg_match('/^hcf_[A-Za-z0-9_-]{32}$/D', $token) !== 1) return null;
    $hash = hfcliTokenHash($token);
    $record = hfcliGet('token:' . $hash);
    if ($record === null || !is_string($record['uid'] ?? null) || hfcliGet('revoked:' . (string)($record['id'] ?? '')) !== null) return null;
    $record['periodToken'] = ($record['period'] ?? '') !== '' ? (string)secretsDecrypt((string)$record['period']) : '';
    if (time() - (int)($record['lastUsed'] ?? 0) > 300) hfcliUpdate('token:' . $hash, function (?array $data) { if ($data === null) return null; $data['lastUsed'] = time(); return $data; });
    return $record;
}

/* ---------- paquete npm (servido por la propia plataforma) ---------- */

const HFCLI_FILES = ['package.json', 'bin/hashcod-files.js', 'README.md', 'LICENSE'];
/** Origen https de la plataforma, el que el paquete usa por defecto. */
function hfcliOrigin(): string {
    $origin = rtrim(trim((string)getenv('HASHCOD_PUBLIC_ORIGIN')), '/');
    if (preg_match('#^https://[a-z0-9.-]{1,120}(:\d{1,5})?$#i', $origin)) return $origin;
    $host = strtolower((string)($_SERVER['HTTP_HOST'] ?? ''));
    if (!preg_match('/^[a-z0-9.-]{1,120}(:\d{1,5})?$/', $host)) $host = 'hashcodcodespace.dev';
    return 'https://' . $host;
}
function hfcliTarball(string $origin): string {
    require_once __DIR__ . '/constancia-sdk.php';
    $files = [];
    foreach (HFCLI_FILES as $f) $files[$f] = (string)file_get_contents(__DIR__ . '/cli/hashcod-files/' . $f);
    $files['origin.json'] = json_encode(['origin' => $origin], JSON_UNESCAPED_SLASHES) . "\n";   // el comando sabe a qué plataforma hablar
    $tar = '';
    foreach ($files as $name => $data) {
        $tar .= constanciaSdkTarHeader('package/' . $name, strlen($data), str_starts_with($name, 'bin/') ? 0755 : 0644) . $data . str_repeat("\0", (512 - strlen($data) % 512) % 512);
    }
    return gzencode($tar . str_repeat("\0", 1024), 9);
}
function hfcliServeTarball(): void {
    $body = hfcliTarball(hfcliOrigin());
    header('Content-Type: application/gzip');
    header('Content-Disposition: attachment; filename="' . HFCLI_PACKAGE . '-' . HFCLI_VERSION . '.tgz"');
    header('Cache-Control: public, max-age=600');
    header('X-Content-Type-Options: nosniff');
    header('Content-Length: ' . strlen($body));
    echo $body;
    exit;
}
