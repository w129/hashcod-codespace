<?php
// Copia cifrada del espacio de trabajo de OpencriptG (admin) en Supabase Storage, para no perderlo en cada despliegue
// de Railway aunque el servicio no tenga Volume (docs/OPENCRIPTG_ADMIN.md).
//
//   php scripts/opencriptg-backup.php pull <workspace>   al arrancar: restaura la copia si el espacio está vacío
//   php scripts/opencriptg-backup.php push <workspace>   periódicamente: sube una copia nueva si algo cambió
//
// La copia es un tar.gz cifrado con AES-256-GCM. La clave se deriva de la clave de datos de la plataforma
// (secretsDataKey(): L8_DATA_ENCRYPTION_KEY o L8_VAULT_MASTER_KEY, fija en producción), así que en Supabase solo hay datos
// ilegibles. La base SQLite se copia con VACUUM INTO (copia coherente aunque OpencriptG la esté usando).

declare(strict_types=1);

if (PHP_SAPI !== 'cli') { http_response_code(404); exit; }

require_once __DIR__ . '/../secrets.php';
require_once __DIR__ . '/../supabase.php';

const OCGB_OBJECT = 'opencriptg/workspace.ocgb';
const OCGB_MAGIC = "OCGB1\n";
const OCGB_EXCLUDE = ['descargas', '.ocg-convert', '.ocg-runtime', '.ocg-backup-state', '.ocg-backup-tmp'];
const OCGB_MAX = 95 * 1024 * 1024; // el bucket admite 100 MB por objeto; copias mayores no se suben

function ocgbLog(string $m): void { fwrite(STDERR, '[opencriptg-backup] ' . $m . "\n"); }

function ocgbKey(): string { return hash_hmac('sha256', 'opencriptg-backup|v1', secretsDataKey(), true); }

function ocgbEncrypt(string $plain): string {
    $iv = random_bytes(12);
    $tag = '';
    $ct = openssl_encrypt($plain, 'aes-256-gcm', ocgbKey(), OPENSSL_RAW_DATA, $iv, $tag, OCGB_MAGIC, 16);
    if ($ct === false) throw new RuntimeException('no se pudo cifrar');
    return OCGB_MAGIC . $iv . $tag . $ct;
}

function ocgbDecrypt(string $blob): string {
    $m = strlen(OCGB_MAGIC);
    if (strlen($blob) < $m + 28 || substr($blob, 0, $m) !== OCGB_MAGIC) throw new RuntimeException('formato de copia desconocido');
    $plain = openssl_decrypt(substr($blob, $m + 28), 'aes-256-gcm', ocgbKey(), OPENSSL_RAW_DATA, substr($blob, $m, 12), substr($blob, $m + 12, 16), OCGB_MAGIC);
    if ($plain === false) throw new RuntimeException('la copia no se pudo descifrar (¿cambió la clave de datos de la plataforma?)');
    return $plain;
}

function ocgbRun(array $cmd): void {
    $p = proc_open($cmd, [1 => ['pipe', 'w'], 2 => ['pipe', 'w']], $pipes);
    if (!is_resource($p)) throw new RuntimeException('no se pudo ejecutar ' . $cmd[0]);
    $err = stream_get_contents($pipes[2]);
    stream_get_contents($pipes[1]);
    fclose($pipes[1]); fclose($pipes[2]);
    if (proc_close($p) !== 0) throw new RuntimeException($cmd[0] . ' falló: ' . trim((string)$err));
}

function ocgbRm(string $dir): void {
    if (!is_dir($dir)) return;
    $it = new RecursiveIteratorIterator(new RecursiveDirectoryIterator($dir, FilesystemIterator::SKIP_DOTS), RecursiveIteratorIterator::CHILD_FIRST);
    foreach ($it as $f) { $f->isDir() && !$f->isLink() ? @rmdir($f->getPathname()) : @unlink($f->getPathname()); }
    @rmdir($dir);
}

// Huella del estado: rutas, tamaños y fechas de los archivos (sin la base) + huella de la copia coherente de la base.
function ocgbSnapshot(string $ws): array {
    $tmp = $ws . '/.ocg-backup-tmp';
    ocgbRm($tmp);
    mkdir($tmp, 0700, true);
    $parts = [];
    $root = strlen($ws) + 1;
    $it = new RecursiveIteratorIterator(new RecursiveDirectoryIterator($ws, FilesystemIterator::SKIP_DOTS));
    foreach ($it as $f) {
        $rel = substr($f->getPathname(), $root);
        $top = explode('/', $rel)[0];
        if (in_array($top, OCGB_EXCLUDE, true) || $f->isDir() || $f->isLink()) continue;
        if (preg_match('~^\.ocg-keys/ocg-data\.db(-wal|-shm|-journal)?$~', $rel)) continue;
        $parts[] = $rel . '|' . $f->getSize() . '|' . $f->getMTime();
    }
    sort($parts);
    $db = $ws . '/.ocg-keys/ocg-data.db';
    $dbCopy = '';
    if (is_file($db)) {
        $dbCopy = $tmp . '/ocg-data.db';
        $pdo = new PDO('sqlite:' . $db, null, null, [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION, PDO::ATTR_TIMEOUT => 20]);
        $pdo->exec('VACUUM INTO ' . $pdo->quote($dbCopy));
        $pdo = null;
        $parts[] = 'db|' . hash_file('sha256', $dbCopy);
    }
    return ['hash' => hash('sha256', implode("\n", $parts)), 'db' => $dbCopy, 'tmp' => $tmp, 'empty' => count($parts) === 0];
}

function ocgbPush(string $ws): int {
    if (!is_dir($ws . '/.ocg-keys')) { ocgbLog('sin datos todavía'); return 0; }
    $snap = ocgbSnapshot($ws);
    try {
        $stateFile = $ws . '/.ocg-backup-state';
        $last = is_file($stateFile) ? trim((string)file_get_contents($stateFile)) : '';
        if ($snap['empty'] || hash_equals($last, $snap['hash'])) return 0;
        $tar = $snap['tmp'] . '/ws.tar.gz';
        $cmd = ['tar', '-C', $ws, '-czf', $tar];
        foreach (OCGB_EXCLUDE as $x) { $cmd[] = '--exclude=./' . $x; }
        foreach (['ocg-data.db', 'ocg-data.db-wal', 'ocg-data.db-shm', 'ocg-data.db-journal'] as $x) { $cmd[] = '--exclude=./.ocg-keys/' . $x; }
        $cmd[] = '.';
        ocgbRun($cmd);
        if ($snap['db'] !== '') { // la base va aparte, ya coherente
            ocgbRun(['tar', '-C', $snap['tmp'], '-czf', $snap['tmp'] . '/db.tar.gz', 'ocg-data.db']);
        }
        $payload = json_encode([
            'v' => 1, 'created' => gmdate('c'),
            'ws' => base64_encode((string)file_get_contents($tar)),
            'db' => $snap['db'] !== '' ? base64_encode((string)file_get_contents($snap['tmp'] . '/db.tar.gz')) : '',
        ]);
        $blob = ocgbEncrypt((string)$payload);
        if (strlen($blob) > OCGB_MAX) { ocgbLog('copia demasiado grande (' . strlen($blob) . ' bytes); no se sube'); return 1; }
        $res = supabaseStorageUpload(OCGB_OBJECT, $blob, 'application/octet-stream');
        if (empty($res['ok'])) { ocgbLog('no se pudo subir: ' . ($res['error'] ?? ('HTTP ' . ($res['status'] ?? '?')))); return 1; }
        file_put_contents($stateFile, $snap['hash']);
        ocgbLog('copia subida (' . strlen((string)$payload) . ' bytes antes de cifrar)');
        return 0;
    } finally {
        ocgbRm($snap['tmp']);
    }
}

function ocgbPull(string $ws): int {
    if (is_file($ws . '/.ocg-keys/access.json')) { ocgbLog('ya hay datos: no se restaura'); return 0; }
    $res = supabaseStorageDownload(OCGB_OBJECT);
    if (empty($res['ok'])) { ocgbLog('no hay copia que restaurar (' . ($res['status'] ?? '?') . ')'); return 0; }
    $data = json_decode(ocgbDecrypt((string)$res['data']), true);
    if (!is_array($data) || ($data['v'] ?? 0) !== 1) throw new RuntimeException('copia no válida');
    if (!is_dir($ws)) mkdir($ws, 0700, true);
    $tmp = $ws . '/.ocg-backup-tmp';
    ocgbRm($tmp);
    mkdir($tmp, 0700, true);
    try {
        file_put_contents($tmp . '/ws.tar.gz', base64_decode((string)$data['ws'], true));
        ocgbRun(['tar', '-C', $ws, '--no-same-owner', '--no-overwrite-dir', '-xzf', $tmp . '/ws.tar.gz']);
        if (($data['db'] ?? '') !== '') {
            file_put_contents($tmp . '/db.tar.gz', base64_decode((string)$data['db'], true));
            if (!is_dir($ws . '/.ocg-keys')) mkdir($ws . '/.ocg-keys', 0700, true);
            ocgbRun(['tar', '-C', $ws . '/.ocg-keys', '--no-same-owner', '-xzf', $tmp . '/db.tar.gz']);
        }
    } finally {
        ocgbRm($tmp);
    }
    ocgbLog('copia del ' . ($data['created'] ?? '?') . ' restaurada');
    return 0;
}

$mode = $argv[1] ?? '';
$ws = rtrim((string)($argv[2] ?? ''), '/');
if (!in_array($mode, ['pull', 'push'], true) || $ws === '' || $ws[0] !== '/') {
    fwrite(STDERR, "uso: php scripts/opencriptg-backup.php pull|push /ruta/al/workspace\n");
    exit(2);
}
if (empty(supabaseConfig()['configured'])) { ocgbLog('Supabase no está configurado: sin copia de seguridad'); exit(0); }
try {
    exit($mode === 'pull' ? ocgbPull($ws) : ocgbPush($ws));
} catch (Throwable $e) {
    ocgbLog('error: ' . $e->getMessage());
    exit(1);
}
