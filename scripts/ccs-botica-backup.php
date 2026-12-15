<?php
// Copia cifrada de la base de datos y exports de CCS Capsule laboratory (/CCS), para no perder las cápsulas en cada
// despliegue de Railway aunque el servicio no tenga Volume. Destino: el almacén PostgreSQL compartido de la plataforma
// (shared-kv.php, HASHCOD_STATE_DATABASE_URL / HASHCOD_SEAL_DATABASE_URL) o, si no está, Supabase Storage.
//
//   php scripts/ccs-botica-backup.php pull <data_dir>   al arrancar: restaura la copia si aún no hay base SQLite
//   php scripts/ccs-botica-backup.php push <data_dir>   periódicamente: sube una copia nueva si algo cambió
//
// La copia es un tar.gz cifrado con AES-256-GCM. La clave se deriva de secretsDataKey() (fija en producción).
// La base SQLite se copia con VACUUM INTO para obtener una instantánea coherente aunque Go y Python la usen en WAL.

declare(strict_types=1);

if (PHP_SAPI !== 'cli') { http_response_code(404); exit; }

require_once __DIR__ . '/../secrets.php';
require_once __DIR__ . '/../supabase.php';
require_once __DIR__ . '/../shared-kv.php';

const CCSB_OBJECT = 'ccs-botica/workspace.ccsb';
const CCSB_MAGIC = "CCSB1\n";
const CCSB_KV_NS = 'ccs_botica';
const CCSB_KV_KEY = 'workspace-backup';
const CCSB_EXCLUDE = ['.ccs-backup-state', '.ccs-backup-stat', '.ccs-backup-tmp', 'ccs_botica_vault.json'];
const CCSB_MAX = 95 * 1024 * 1024;

function ccsbLog(string $m): void { fwrite(STDERR, '[ccs-botica-backup] ' . $m . "\n"); }

function ccsbKey(): string { return hash_hmac('sha256', 'ccs-botica-backup|v1', secretsDataKey(), true); }

function ccsbEncrypt(string $plain): string {
    $iv = random_bytes(12);
    $tag = '';
    $ct = openssl_encrypt($plain, 'aes-256-gcm', ccsbKey(), OPENSSL_RAW_DATA, $iv, $tag, CCSB_MAGIC, 16);
    if ($ct === false) throw new RuntimeException('no se pudo cifrar');
    return CCSB_MAGIC . $iv . $tag . $ct;
}

function ccsbDecrypt(string $blob): string {
    $m = strlen(CCSB_MAGIC);
    if (strlen($blob) < $m + 28 || substr($blob, 0, $m) !== CCSB_MAGIC) throw new RuntimeException('formato de copia desconocido');
    $plain = openssl_decrypt(substr($blob, $m + 28), 'aes-256-gcm', ccsbKey(), OPENSSL_RAW_DATA, substr($blob, $m, 12), substr($blob, $m + 12, 16), CCSB_MAGIC);
    if ($plain === false) throw new RuntimeException('la copia no se pudo descifrar');
    return $plain;
}

/** 'kv' (almacén PostgreSQL compartido), 'supabase' o '' (ninguno). */
function ccsbBackend(): string {
    if (sharedKvEnabled()) return 'kv';
    return empty(supabaseConfig()['configured']) ? '' : 'supabase';
}

function ccsbStore(string $blob): ?string {
    if (ccsbBackend() === 'kv') {
        try { sharedKvPut(CCSB_KV_NS, CCSB_KV_KEY, base64_encode($blob)); return null; }
        catch (Throwable $e) { return $e->getMessage(); }
    }
    $res = supabaseStorageUpload(CCSB_OBJECT, $blob, 'application/octet-stream');
    return empty($res['ok']) ? (string)($res['error'] ?? ('HTTP ' . ($res['status'] ?? '?'))) : null;
}

function ccsbFetch(): ?string {
    if (ccsbBackend() === 'kv') {
        $v = sharedKvGet(CCSB_KV_NS, CCSB_KV_KEY);
        $raw = $v === null ? false : base64_decode($v, true);
        return $raw === false ? null : $raw;
    }
    $res = supabaseStorageDownload(CCSB_OBJECT);
    return empty($res['ok']) ? null : (string)$res['data'];
}

function ccsbRun(array $cmd): void {
    $p = proc_open($cmd, [1 => ['pipe', 'w'], 2 => ['pipe', 'w']], $pipes);
    if (!is_resource($p)) throw new RuntimeException('no se pudo ejecutar ' . $cmd[0]);
    $err = stream_get_contents($pipes[2]);
    stream_get_contents($pipes[1]);
    fclose($pipes[1]); fclose($pipes[2]);
    if (proc_close($p) !== 0) throw new RuntimeException($cmd[0] . ' falló: ' . trim((string)$err));
}

function ccsbRm(string $dir): void {
    if (!is_dir($dir)) return;
    $it = new RecursiveIteratorIterator(new RecursiveDirectoryIterator($dir, FilesystemIterator::SKIP_DOTS), RecursiveIteratorIterator::CHILD_FIRST);
    foreach ($it as $f) { $f->isDir() && !$f->isLink() ? @rmdir($f->getPathname()) : @unlink($f->getPathname()); }
    @rmdir($dir);
}

/** Firma rápida de metadatos (tamaño + mtime) para evitar VACUUM INTO si nada cambió. */
function ccsbQuickStat(string $ws): string {
    $parts = [];
    foreach (['ccs_botica.db', 'ccs_botica.db-wal', 'ccs_botica.db-shm'] as $f) {
        $p = $ws . '/' . $f;
        if (is_file($p)) $parts[] = $f . '|' . filesize($p) . '|' . filemtime($p);
    }
    $root = strlen($ws) + 1;
    $exp = $ws . '/exports';
    if (is_dir($exp)) {
        $it = new RecursiveIteratorIterator(new RecursiveDirectoryIterator($exp, FilesystemIterator::SKIP_DOTS));
        foreach ($it as $f) {
            if ($f->isDir() || $f->isLink()) continue;
            $rel = substr($f->getPathname(), $root);
            $parts[] = $rel . '|' . $f->getSize() . '|' . $f->getMTime();
        }
    }
    sort($parts);
    return hash('sha256', implode("\n", $parts));
}

function ccsbSnapshot(string $ws): array {
    $tmp = $ws . '/.ccs-backup-tmp';
    ccsbRm($tmp);
    mkdir($tmp, 0700, true);
    $parts = [];
    $root = strlen($ws) + 1;
    $it = new RecursiveIteratorIterator(new RecursiveDirectoryIterator($ws, FilesystemIterator::SKIP_DOTS));
    foreach ($it as $f) {
        $rel = substr($f->getPathname(), $root);
        $top = explode('/', $rel)[0];
        if (in_array($top, CCSB_EXCLUDE, true) || $f->isDir() || $f->isLink()) continue;
        if (preg_match('~^ccs_botica\.db(-wal|-shm|-journal)?$~', $rel)) continue;
        $parts[] = $rel . '|' . $f->getSize() . '|' . $f->getMTime();
    }
    sort($parts);
    $db = $ws . '/ccs_botica.db';
    $dbCopy = '';
    if (is_file($db)) {
        $dbCopy = $tmp . '/ccs_botica.db';
        $pdo = new PDO('sqlite:' . $db, null, null, [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION, PDO::ATTR_TIMEOUT => 20]);
        $pdo->exec('VACUUM INTO ' . $pdo->quote($dbCopy));
        $pdo = null;
        $parts[] = 'db|' . hash_file('sha256', $dbCopy);
    }
    return ['hash' => hash('sha256', implode("\n", $parts)), 'db' => $dbCopy, 'tmp' => $tmp, 'empty' => count($parts) === 0];
}

function ccsbPush(string $ws): int {
    if (!is_file($ws . '/ccs_botica.db')) return 0;
    $statFile = $ws . '/.ccs-backup-stat';
    $quick = ccsbQuickStat($ws);
    $lastStat = is_file($statFile) ? trim((string)file_get_contents($statFile)) : '';
    if ($lastStat !== '' && hash_equals($lastStat, $quick)) return 0;

    $snap = ccsbSnapshot($ws);
    try {
        $stateFile = $ws . '/.ccs-backup-state';
        $last = is_file($stateFile) ? trim((string)file_get_contents($stateFile)) : '';
        if ($snap['empty'] || ($last !== '' && hash_equals($last, $snap['hash']))) {
            file_put_contents($statFile, $quick);
            return 0;
        }
        $tar = $snap['tmp'] . '/ws.tar.gz';
        $cmd = ['tar', '-C', $ws, '-czf', $tar];
        foreach (CCSB_EXCLUDE as $x) { $cmd[] = '--exclude=./' . $x; }
        foreach (['ccs_botica.db', 'ccs_botica.db-wal', 'ccs_botica.db-shm', 'ccs_botica.db-journal'] as $x) { $cmd[] = '--exclude=./' . $x; }
        $cmd[] = '.';
        ccsbRun($cmd);
        if ($snap['db'] !== '') {
            ccsbRun(['tar', '-C', $snap['tmp'], '-czf', $snap['tmp'] . '/db.tar.gz', 'ccs_botica.db']);
        }
        $payload = json_encode([
            'v' => 1, 'created' => gmdate('c'),
            'ws' => base64_encode((string)file_get_contents($tar)),
            'db' => $snap['db'] !== '' ? base64_encode((string)file_get_contents($snap['tmp'] . '/db.tar.gz')) : '',
        ]);
        $blob = ccsbEncrypt((string)$payload);
        if (strlen($blob) > CCSB_MAX) {
            ccsbLog('copia demasiado grande (' . strlen($blob) . ' bytes); no se sube');
            return 1;
        }
        $err = ccsbStore($blob);
        if ($err !== null) {
            ccsbLog('no se pudo guardar la copia (' . ccsbBackend() . '): ' . $err);
            return 1;
        }
        file_put_contents($stateFile, $snap['hash']);
        file_put_contents($statFile, $quick);
        ccsbLog('copia guardada en ' . ccsbBackend() . ' (' . strlen($blob) . ' bytes cifrados)');
        return 0;
    } finally {
        ccsbRm($snap['tmp']);
    }
}

function ccsbPull(string $ws): int {
    if (is_file($ws . '/ccs_botica.db')) { ccsbLog('ya existe ccs_botica.db: no se restaura'); return 0; }
    $blob = ccsbFetch();
    if ($blob === null) { ccsbLog('no hay copia que restaurar (' . ccsbBackend() . ')'); return 0; }
    $data = json_decode(ccsbDecrypt($blob), true);
    if (!is_array($data) || ($data['v'] ?? 0) !== 1) throw new RuntimeException('copia no válida');
    if (!is_dir($ws)) mkdir($ws, 0700, true);
    $tmp = $ws . '/.ccs-backup-tmp';
    ccsbRm($tmp);
    mkdir($tmp, 0700, true);
    try {
        if (($data['ws'] ?? '') !== '') {
            file_put_contents($tmp . '/ws.tar.gz', base64_decode((string)$data['ws'], true));
            ccsbRun(['tar', '-C', $ws, '--no-same-owner', '--no-overwrite-dir', '-xzf', $tmp . '/ws.tar.gz']);
        }
        if (($data['db'] ?? '') !== '') {
            file_put_contents($tmp . '/db.tar.gz', base64_decode((string)$data['db'], true));
            ccsbRun(['tar', '-C', $ws, '--no-same-owner', '-xzf', $tmp . '/db.tar.gz']);
        }
    } finally {
        ccsbRm($tmp);
    }
    ccsbLog('copia del ' . ($data['created'] ?? '?') . ' restaurada desde ' . ccsbBackend());
    return 0;
}

$mode = $argv[1] ?? '';
$ws = rtrim((string)($argv[2] ?? ''), '/');
if (!in_array($mode, ['pull', 'push'], true) || $ws === '' || $ws[0] !== '/') {
    fwrite(STDERR, "uso: php scripts/ccs-botica-backup.php pull|push /ruta/a/ccs-botica\n");
    exit(2);
}
if (ccsbBackend() === '') { ccsbLog('ni almacén PostgreSQL compartido ni Supabase configurados: sin copia de seguridad'); exit(0); }
try {
    exit($mode === 'pull' ? ccsbPull($ws) : ccsbPush($ws));
} catch (Throwable $e) {
    ccsbLog('error: ' . $e->getMessage());
    exit(1);
}
