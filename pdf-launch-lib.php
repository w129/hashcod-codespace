<?php
declare(strict_types=1);

const PDF_LAUNCH_HOST = 'docs.p.hashcodcodespace.dev';
const PDF_LAUNCH_MAX_BYTES = 25 * 1024 * 1024;
const PDF_LAUNCH_OWNER_BYTES = 100 * 1024 * 1024;
const PDF_LAUNCH_OWNER_COUNT = 10;
const PDF_LAUNCH_TOTAL_BYTES = 2 * 1024 * 1024 * 1024;
const PDF_LAUNCH_CHUNK_BYTES = 1024 * 1024;
const PDF_LAUNCH_SCHEMA_LOCK = 727018;
const PDF_LAUNCH_QUOTA_LOCK = 727019;

final class PdfLaunchError extends RuntimeException {}

function pdfLaunchFail(int $status, string $message): never {
    throw new PdfLaunchError($message, $status);
}

function pdfLaunchHostMatches(string $host): bool {
    return preg_match('/^docs\.p\.hashcodcodespace\.dev(?::(?:80|443))?$/iD', $host) === 1;
}

function pdfLaunchValidSlug(string $slug): bool {
    return preg_match('/^[a-z0-9][a-z0-9-]{1,62}[a-z0-9]$/D', $slug) === 1
        && !str_contains($slug, '--');
}

function pdfLaunchValidId(string $id): bool {
    return preg_match('/^[a-f0-9]{32}$/D', $id) === 1;
}

function pdfLaunchField(array $values, string $key): string {
    $value = $values[$key] ?? '';
    return is_string($value) || is_int($value) ? (string)$value : '';
}

function pdfLaunchValidPassword(string $password): bool {
    return strlen($password) >= 8 && strlen($password) <= 128
        && preg_match('//u', $password) === 1
        && preg_match('/[\x00-\x1f\x7f]/', $password) === 0;
}

function pdfLaunchPasswordMatches(string $password, string $hash): bool {
    return pdfLaunchValidPassword($password) && password_verify(hash('sha256', $password), $hash);
}

function pdfLaunchOptions(array $values): array {
    $slug = pdfLaunchField($values, 'slug');
    if (!pdfLaunchValidSlug($slug)) pdfLaunchFail(400, 'Usa de 3 a 64 letras minúsculas, números o guiones para la dirección.');
    $visibility = pdfLaunchField($values, 'visibility');
    if (!in_array($visibility, ['link', 'password'], true)) pdfLaunchFail(400, 'Elige la visibilidad antes de publicar.');
    $expires = pdfLaunchField($values, 'expiresIn');
    if (!in_array($expires, ['24', '168', '720'], true)) pdfLaunchFail(400, 'Elige un vencimiento válido.');
    $download = $values['download'] ?? null;
    if (!in_array($download, [0, 1, '0', '1', false, true], true)) pdfLaunchFail(400, 'Elige el permiso de descarga.');
    $passwordHash = null;
    if ($visibility === 'password') {
        $password = pdfLaunchField($values, 'password');
        if (!pdfLaunchValidPassword($password)) pdfLaunchFail(400, 'La contraseña debe tener entre 8 y 128 bytes.');
        // A fixed-length prehash keeps all password bytes significant even with bcrypt.
        $passwordHash = password_hash(hash('sha256', $password), PASSWORD_DEFAULT);
        if (!is_string($passwordHash)) throw new RuntimeException('pdf_launch_password_hash_failed');
    }
    return ['slug' => $slug, 'visibility' => $visibility, 'expires_in' => (int)$expires,
        'download' => (int)(bool)$download, 'password_hash' => $passwordHash];
}

function pdfLaunchFilename(string $filename, string $slug): string {
    $name = trim(basename(str_replace('\\', '/', $filename)));
    if (strlen($name) > 180 || preg_match('//u', $name) !== 1
        || preg_match('/[\x00-\x1f\x7f]/', $name) !== 0
        || !preg_match('/\.pdf$/iD', $name) || strlen($name) <= 4) return $slug . '.pdf';
    return $name;
}

function pdfLaunchInspectFile(string $path): array {
    clearstatcache(true, $path);
    $size = @filesize($path);
    if ($size === false || $size < 12) pdfLaunchFail(400, 'El PDF está vacío o no es válido.');
    if ($size > PDF_LAUNCH_MAX_BYTES) pdfLaunchFail(413, 'El PDF supera el límite de 25 MiB.');
    $fh = @fopen($path, 'rb');
    if ($fh === false) throw new RuntimeException('pdf_launch_read_failed');
    try {
        $magic = fread($fh, 8);
        if (!is_string($magic) || preg_match('/^%PDF-[12]\.[0-9]$/D', $magic) !== 1) {
            pdfLaunchFail(400, 'Selecciona un archivo PDF válido.');
        }
        $tailSize = min($size, 4096);
        if (fseek($fh, -$tailSize, SEEK_END) !== 0 || !str_contains((string)fread($fh, $tailSize), '%%EOF')) {
            pdfLaunchFail(400, 'El PDF está incompleto.');
        }
        if (fseek($fh, 0) !== 0) throw new RuntimeException('pdf_launch_read_failed');
        $hash = hash_init('sha256');
        if (hash_update_stream($hash, $fh) !== $size) throw new RuntimeException('pdf_launch_read_failed');
        return ['size' => $size, 'sha256' => hash_final($hash)];
    } finally {
        fclose($fh);
    }
}

/** Durable storage uses the platform's shared account database, never an instance-local fallback. */
function pdfLaunchDb(): PDO {
    require_once __DIR__ . '/shared-kv.php';
    $pdo = sharedKvPdo();
    pdfLaunchEnsureSchema($pdo);
    return $pdo;
}

function pdfLaunchEnsureSchema(PDO $pdo): void {
    $statement = "SELECT v FROM schema_meta WHERE k = 'pdf-launch'";
    if ($pdo->query($statement)->fetchColumn() === '1') return;
    $pdo->query('SELECT pg_advisory_lock(' . PDF_LAUNCH_SCHEMA_LOCK . ')')->closeCursor();
    try {
        if ($pdo->query($statement)->fetchColumn() === '1') return;
        $pdo->exec("CREATE TABLE IF NOT EXISTS hc_pdf_launch (
            id TEXT PRIMARY KEY,
            owner_uid TEXT NOT NULL,
            slug TEXT NOT NULL,
            name TEXT NOT NULL,
            sha256 TEXT NOT NULL,
            byte_size INTEGER NOT NULL CHECK (byte_size > 0 AND byte_size <= 26214400),
            visibility TEXT NOT NULL CHECK (visibility IN ('link','password')),
            password_hash TEXT,
            download SMALLINT NOT NULL CHECK (download IN (0,1)),
            created_at BIGINT NOT NULL,
            expires_at BIGINT NOT NULL,
            revoked_at BIGINT,
            CHECK ((visibility = 'link' AND password_hash IS NULL) OR
                   (visibility = 'password' AND password_hash IS NOT NULL))
        );
        CREATE INDEX IF NOT EXISTS hc_pdf_launch_owner_idx ON hc_pdf_launch (owner_uid, created_at DESC);
        CREATE INDEX IF NOT EXISTS hc_pdf_launch_expiry_idx ON hc_pdf_launch (expires_at);
        CREATE TABLE IF NOT EXISTS hc_pdf_launch_part (
            id TEXT NOT NULL REFERENCES hc_pdf_launch(id) ON DELETE CASCADE,
            part INTEGER NOT NULL CHECK (part >= 0 AND part < 25),
            bytes BYTEA NOT NULL CHECK (octet_length(bytes) > 0 AND octet_length(bytes) <= 1048576),
            PRIMARY KEY (id, part)
        );
        CREATE TABLE IF NOT EXISTS hc_pdf_launch_rate (
            k TEXT PRIMARY KEY,
            window_start BIGINT NOT NULL,
            requests INTEGER NOT NULL CHECK (requests >= 1)
        );
        CREATE INDEX IF NOT EXISTS hc_pdf_launch_rate_expiry_idx ON hc_pdf_launch_rate (window_start);
        INSERT INTO schema_meta (k,v) VALUES ('pdf-launch','1')
            ON CONFLICT (k) DO UPDATE SET v = excluded.v");
    } finally {
        $pdo->query('SELECT pg_advisory_unlock(' . PDF_LAUNCH_SCHEMA_LOCK . ')')->closeCursor();
    }
}

function pdfLaunchView(array $row): array {
    $id = (string)$row['id'];
    $slug = (string)$row['slug'];
    return [
        'id' => $id,
        'slug' => $slug,
        'url' => 'https://' . PDF_LAUNCH_HOST . '/d/' . $id . '/' . $slug . '.pdf',
        'name' => (string)$row['name'],
        'sha256' => (string)$row['sha256'],
        'expiresAt' => (int)$row['expires_at'],
        'visibility' => (string)$row['visibility'],
        'download' => (int)$row['download'] === 1,
        'status' => $row['revoked_at'] !== null ? 'revoked' : 'active',
    ];
}

/** Keep expired documents inaccessible and reclaim their bytes under bounded batch deletion. */
function pdfLaunchSweep(PDO $pdo, int $now): void {
    $pdo->prepare('DELETE FROM hc_pdf_launch WHERE id IN
        (SELECT id FROM hc_pdf_launch WHERE expires_at <= ? ORDER BY expires_at LIMIT 64)')->execute([$now]);
    $pdo->prepare('DELETE FROM hc_pdf_launch_rate WHERE k IN
        (SELECT k FROM hc_pdf_launch_rate WHERE window_start < ? LIMIT 512)')->execute([$now - 3600]);
}

/** Per-key fixed-window counters are atomic across all replicas. Keys contain no password or raw visitor IP. */
function pdfLaunchRateAllowed(PDO $pdo, string $bucket, string $subject, int $limit, int $seconds): bool {
    $window = intdiv(time(), $seconds) * $seconds;
    $key = hash('sha256', $bucket . '|' . $subject . '|' . $seconds);
    $st = $pdo->prepare('INSERT INTO hc_pdf_launch_rate(k, window_start, requests) VALUES (?,?,1)
        ON CONFLICT(k) DO UPDATE SET window_start = excluded.window_start,
            requests = CASE WHEN hc_pdf_launch_rate.window_start = excluded.window_start
                THEN LEAST(hc_pdf_launch_rate.requests + 1, ?) ELSE 1 END
        RETURNING requests');
    $st->execute([$key, $window, $limit + 1]);
    $allowed = (int)$st->fetchColumn() <= $limit;
    if (random_int(1, 50) === 1) {
        $pdo->prepare('DELETE FROM hc_pdf_launch_rate WHERE k IN
            (SELECT k FROM hc_pdf_launch_rate WHERE window_start < ? LIMIT 512)')->execute([time() - 3600]);
    }
    return $allowed;
}

function pdfLaunchCreate(PDO $pdo, string $owner, array $options, string $filename, string $path): array {
    $file = pdfLaunchInspectFile($path);
    $fh = @fopen($path, 'rb');
    if ($fh === false) throw new RuntimeException('pdf_launch_read_failed');
    try {
        $pdo->beginTransaction();
        // Serialise quota checks and insertion (including the chunks) across Railway replicas.
        $pdo->query('SELECT pg_advisory_xact_lock(' . PDF_LAUNCH_QUOTA_LOCK . ')')->closeCursor();
        $now = time();
        pdfLaunchSweep($pdo, $now);
        $quota = $pdo->prepare('SELECT COUNT(*) AS n, COALESCE(SUM(byte_size),0) AS bytes
            FROM hc_pdf_launch WHERE owner_uid = ? AND revoked_at IS NULL AND expires_at > ?');
        $quota->execute([$owner, $now]);
        $usage = $quota->fetch();
        if ((int)$usage['n'] >= PDF_LAUNCH_OWNER_COUNT
            || (int)$usage['bytes'] + $file['size'] > PDF_LAUNCH_OWNER_BYTES) {
            pdfLaunchFail(409, 'Alcanzaste el límite de publicaciones activas. Revoca una para continuar.');
        }
        $global = $pdo->query('SELECT COALESCE(SUM(byte_size),0) FROM hc_pdf_launch WHERE revoked_at IS NULL')->fetchColumn();
        if ((int)$global + $file['size'] > PDF_LAUNCH_TOTAL_BYTES) pdfLaunchFail(503, 'El servicio de publicación está lleno por el momento.');
        $id = bin2hex(random_bytes(16));
        $name = pdfLaunchFilename($filename, $options['slug']);
        $expires = $now + $options['expires_in'] * 3600;
        $insert = $pdo->prepare('INSERT INTO hc_pdf_launch
            (id,owner_uid,slug,name,sha256,byte_size,visibility,password_hash,download,created_at,expires_at)
            VALUES (?,?,?,?,?,?,?,?,?,?,?)');
        $insert->execute([$id, $owner, $options['slug'], $name, $file['sha256'], $file['size'],
            $options['visibility'], $options['password_hash'], $options['download'], $now, $expires]);
        $part = $pdo->prepare("INSERT INTO hc_pdf_launch_part (id,part,bytes) VALUES (?,?,decode(?,'base64'))");
        $digest = hash_init('sha256');
        $received = 0;
        $index = 0;
        while ($received < $file['size']) {
            $bytes = fread($fh, min(PDF_LAUNCH_CHUNK_BYTES, $file['size'] - $received));
            if (!is_string($bytes) || $bytes === '') throw new RuntimeException('pdf_launch_read_failed');
            hash_update($digest, $bytes);
            $part->execute([$id, $index++, base64_encode($bytes)]);
            $received += strlen($bytes);
        }
        if (!hash_equals($file['sha256'], hash_final($digest))) throw new RuntimeException('pdf_launch_integrity');
        $pdo->commit();
        return pdfLaunchView(['id'=>$id, 'slug'=>$options['slug'], 'name'=>$name, 'sha256'=>$file['sha256'],
            'expires_at'=>$expires, 'visibility'=>$options['visibility'], 'download'=>$options['download'], 'revoked_at'=>null]);
    } catch (Throwable $error) {
        if ($pdo->inTransaction()) $pdo->rollBack();
        throw $error;
    } finally {
        fclose($fh);
    }
}

function pdfLaunchList(PDO $pdo, string $owner): array {
    $st = $pdo->prepare('SELECT id,slug,name,sha256,expires_at,visibility,download,revoked_at
        FROM hc_pdf_launch WHERE owner_uid = ? AND expires_at > ?
        ORDER BY (revoked_at IS NOT NULL), created_at DESC, id DESC LIMIT 100');
    $st->execute([$owner, time()]);
    return array_map('pdfLaunchView', $st->fetchAll(PDO::FETCH_ASSOC));
}

function pdfLaunchRevoke(PDO $pdo, string $owner, string $id): array {
    if (!pdfLaunchValidId($id)) pdfLaunchFail(404, 'Publicación no encontrada.');
    $pdo->beginTransaction();
    try {
        $st = $pdo->prepare('UPDATE hc_pdf_launch SET revoked_at = COALESCE(revoked_at, ?)
            WHERE id = ? AND owner_uid = ? AND expires_at > ?
            RETURNING id,slug,name,sha256,expires_at,visibility,download,revoked_at');
        $now = time();
        $st->execute([$now, $id, $owner, $now]);
        $row = $st->fetch(PDO::FETCH_ASSOC);
        if (!is_array($row)) pdfLaunchFail(404, 'Publicación no encontrada.');
        $pdo->prepare('DELETE FROM hc_pdf_launch_part WHERE id = ?')->execute([$id]);
        $pdo->commit();
        return pdfLaunchView($row);
    } catch (Throwable $error) {
        if ($pdo->inTransaction()) $pdo->rollBack();
        throw $error;
    }
}

function pdfLaunchFind(PDO $pdo, string $id, string $slug, bool $lock = false): ?array {
    if (!pdfLaunchValidId($id) || !pdfLaunchValidSlug($slug)) return null;
    $statement = 'SELECT id,slug,name,sha256,byte_size,visibility,password_hash,download,expires_at
        FROM hc_pdf_launch WHERE id = ? AND slug = ? AND revoked_at IS NULL AND expires_at > ?';
    $st = $pdo->prepare($statement . ($lock ? ' FOR SHARE' : ''));
    $st->execute([$id, $slug, time()]);
    $row = $st->fetch(PDO::FETCH_ASSOC);
    return is_array($row) ? $row : null;
}

/** Prepare a verified, bounded snapshot before sending any PDF headers or bytes. */
function pdfLaunchRead(PDO $pdo, array $authorizedRow) {
    $stream = fopen('php://temp/maxmemory:2097152', 'w+b');
    if ($stream === false) throw new RuntimeException('pdf_launch_buffer_failed');
    try {
        $pdo->beginTransaction();
        $row = pdfLaunchFind($pdo, $authorizedRow['id'], $authorizedRow['slug'], true);
        if ($row === null) pdfLaunchFail(404, 'El documento no está disponible.');
        $st = $pdo->prepare("SELECT part,encode(bytes,'base64') AS bytes
            FROM hc_pdf_launch_part WHERE id = ? ORDER BY part");
        $st->execute([$row['id']]);
        $size = 0;
        $part = 0;
        $digest = hash_init('sha256');
        while (($chunk = $st->fetch(PDO::FETCH_ASSOC)) !== false) {
            if ((int)$chunk['part'] !== $part++) throw new RuntimeException('pdf_launch_integrity');
            $bytes = base64_decode($chunk['bytes'], true);
            if ($bytes === false || $bytes === '' || strlen($bytes) > PDF_LAUNCH_CHUNK_BYTES) throw new RuntimeException('pdf_launch_integrity');
            $size += strlen($bytes);
            if ($size > PDF_LAUNCH_MAX_BYTES || fwrite($stream, $bytes) !== strlen($bytes)) throw new RuntimeException('pdf_launch_integrity');
            hash_update($digest, $bytes);
        }
        if ($size !== (int)$row['byte_size'] || !hash_equals($row['sha256'], hash_final($digest))) {
            throw new RuntimeException('pdf_launch_integrity');
        }
        $pdo->commit();
        rewind($stream);
        return $stream;
    } catch (Throwable $error) {
        if ($pdo->inTransaction()) $pdo->rollBack();
        fclose($stream);
        throw $error;
    }
}
