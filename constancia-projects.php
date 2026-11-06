<?php
declare(strict_types=1);
/**
 * Tokenized projects hosted by the platform (mode A, docs/PROYECTOS-TOKENIZADOS-ALOJADOS.md).
 *
 * The owner of a vigente constancia uploads the project's files; a file is accepted ONLY when its SHA-512 is the one
 * the constancia commits to (the digest of a single-file constancia, or the leaf for that exact path in a batch's
 * Merkle manifest), so what is published is exactly what was tokenized. Files are stored once by SHA-512 (dedupe,
 * never overwritten) under the persistent data directory; the project is later served from an isolated origin
 * https://<slug>.p.<domain> (step 3). Limits are configurable by environment.
 */
require_once __DIR__ . '/constancia-lib.php';

const CONSTANCIA_PROJECT_RESERVED = ['www', 'api', 'admin', 'app', 'apps', 'mail', 'static', 'cdn', 'p', 'verify', 'hashcod', 'constancias', 'status', 'docs'];

function constanciaProjectLimits(): array {
    $int = fn(string $name, int $default) => max(1, (int)(constanciaEnv($name) ?: $default));
    return ['files' => $int('HASHCOD_PROJECT_MAX_FILES', 200), 'fileBytes' => $int('HASHCOD_PROJECT_MAX_FILE_BYTES', 25 * 1048576),
        'projectBytes' => $int('HASHCOD_PROJECT_MAX_BYTES', 100 * 1048576), 'perAccount' => $int('HASHCOD_PROJECT_MAX_PER_ACCOUNT', 3)];
}

/** Host under which projects are served: p.<constancia domain> unless HASHCOD_PROJECTS_DOMAIN says otherwise. */
function constanciaProjectsDomain(): string {
    $d = strtolower(trim(constanciaEnv('HASHCOD_PROJECTS_DOMAIN')));
    return preg_match('/^[a-z0-9.-]+\.[a-z]{2,}$/', $d) ? $d : 'p.' . constanciaDomain();
}

function constanciaProjectUrl(string $slug): string { return 'https://' . $slug . '.' . constanciaProjectsDomain(); }

function constanciaProjectSchema(PDO $pdo): void {
    static $done = [];
    if (isset($done[spl_object_id($pdo)])) return;
    $pdo->exec('CREATE TABLE IF NOT EXISTS projects (number TEXT PRIMARY KEY, owner_uid TEXT NOT NULL, slug TEXT NOT NULL UNIQUE,
        status TEXT NOT NULL DEFAULT \'draft\', created_at BIGINT NOT NULL, updated_at BIGINT NOT NULL)');
    $pdo->exec('CREATE TABLE IF NOT EXISTS project_files (number TEXT NOT NULL, path TEXT NOT NULL, sha512 TEXT NOT NULL, size BIGINT NOT NULL,
        added_at BIGINT NOT NULL, PRIMARY KEY (number, path))');
    // monthly traffic of each project, shared by every replica (one row per project and month)
    $pdo->exec('CREATE TABLE IF NOT EXISTS project_usage (number TEXT NOT NULL, month TEXT NOT NULL, bytes BIGINT NOT NULL DEFAULT 0, hits BIGINT NOT NULL DEFAULT 0, PRIMARY KEY (number, month))');
    // added later (step «denunciar y retirar»): why and when the administrator took a project down
    foreach (['takedown_reason TEXT', 'taken_down_at BIGINT'] as $column) {
        try { $pdo->exec('ALTER TABLE projects ADD COLUMN ' . $column); } catch (Throwable $e) { /* already there */ }
    }
    $done[spl_object_id($pdo)] = true;
}

/* ---------- shared object store (Cloudflare R2 or any S3-compatible store, HTTPS only) ----------
 * The platform runs several replicas, each with its own disk: a file uploaded through one must be servable by all.
 * With HASHCOD_PROJECT_S3_* set, every accepted file is also written to the shared store (key projects/<sha512>), and a
 * replica that lacks a file fetches it, checks its SHA-512 and keeps it in its local cache. Without it, local disk only
 * (one replica). The keys live only in the environment (Railway variables), never in the code or the database. */

/** ['endpoint','host','bucket','key','secret','region'] or null when not configured (or not https). */
function constanciaProjectStore(): ?array {
    $endpoint = rtrim(trim(constanciaEnv('HASHCOD_PROJECT_S3_ENDPOINT')), '/');
    $bucket = trim(constanciaEnv('HASHCOD_PROJECT_S3_BUCKET'));
    $key = trim(constanciaEnv('HASHCOD_PROJECT_S3_KEY_ID')); $secret = trim(constanciaEnv('HASHCOD_PROJECT_S3_SECRET'));
    if (!preg_match('#^https://([a-z0-9.-]+)(:\d{1,5})?$#i', $endpoint, $m) || !preg_match('/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/', $bucket) || $key === '' || $secret === '') return null;
    return ['endpoint' => $endpoint, 'host' => strtolower($m[1]) . ($m[2] ?? ''), 'bucket' => $bucket, 'key' => $key, 'secret' => $secret,
        'region' => trim(constanciaEnv('HASHCOD_PROJECT_S3_REGION')) ?: 'auto'];
}

/** AWS Signature Version 4 Authorization header. $headers: lowercase name => value (must include host and x-amz-date). */
function constanciaS3Authorization(string $method, string $path, string $query, array $headers, string $payloadHash, string $key, string $secret, string $region, string $service, string $amzDate): string {
    ksort($headers);
    $canonicalHeaders = '';
    foreach ($headers as $name => $value) $canonicalHeaders .= strtolower($name) . ':' . trim(preg_replace('/\s+/', ' ', (string)$value)) . "\n";
    $signed = implode(';', array_map('strtolower', array_keys($headers)));
    $canonical = $method . "\n" . $path . "\n" . $query . "\n" . $canonicalHeaders . "\n" . $signed . "\n" . $payloadHash;
    $date = substr($amzDate, 0, 8);
    $scope = "$date/$region/$service/aws4_request";
    $toSign = "AWS4-HMAC-SHA256\n$amzDate\n$scope\n" . hash('sha256', $canonical);
    $k = hash_hmac('sha256', $date, 'AWS4' . $secret, true);
    foreach ([$region, $service, 'aws4_request'] as $part) $k = hash_hmac('sha256', $part, $k, true);
    return "AWS4-HMAC-SHA256 Credential=$key/$scope, SignedHeaders=$signed, Signature=" . hash_hmac('sha256', $toSign, $k);
}

/** One signed request to the store. Returns [status, body]; status 0 on a network error. GET bodies are capped at $max bytes. */
function constanciaS3Request(array $store, string $method, string $objectKey, string $body = '', int $max = 0): array {
    $path = '/' . $store['bucket'] . '/' . implode('/', array_map('rawurlencode', explode('/', $objectKey)));
    $amzDate = gmdate('Ymd\THis\Z');
    $payloadHash = hash('sha256', $body);
    $headers = ['host' => $store['host'], 'x-amz-content-sha256' => $payloadHash, 'x-amz-date' => $amzDate];
    if ($method === 'PUT') $headers['content-type'] = 'application/octet-stream';
    $auth = constanciaS3Authorization($method, $path, '', $headers, $payloadHash, $store['key'], $store['secret'], $store['region'], 's3', $amzDate);
    $out = ''; $tooBig = false;
    $ch = curl_init($store['endpoint'] . $path);
    $send = ['Authorization: ' . $auth];
    foreach ($headers as $name => $value) if ($name !== 'host') $send[] = $name . ': ' . $value;
    curl_setopt_array($ch, [CURLOPT_CUSTOMREQUEST => $method, CURLOPT_HTTPHEADER => $send, CURLOPT_PROTOCOLS => CURLPROTO_HTTPS, CURLOPT_REDIR_PROTOCOLS => CURLPROTO_HTTPS,
        CURLOPT_FOLLOWLOCATION => false, CURLOPT_CONNECTTIMEOUT => 5, CURLOPT_TIMEOUT => 60,
        CURLOPT_WRITEFUNCTION => function ($c, $chunk) use (&$out, &$tooBig, $max) { $out .= $chunk; if ($max > 0 && strlen($out) > $max) { $tooBig = true; return 0; } return strlen($chunk); }]);
    if ($method === 'PUT') { curl_setopt($ch, CURLOPT_POSTFIELDS, $body); }
    curl_exec($ch);
    $status = curl_errno($ch) && !$tooBig ? 0 : (int)curl_getinfo($ch, CURLINFO_RESPONSE_CODE);
    curl_close($ch);
    return [$tooBig ? 413 : $status, $out];
}

/** Writes a file to the shared store (when configured). Throws InvalidArgumentException with a Spanish message on failure. */
/**
 * Free alternative to R2: the project files in the constancias database itself (table project_blobs), which every replica
 * already shares when it is PostgreSQL (HASHCOD_SEAL_DATABASE_URL). Used when no S3 store is configured; capped in total by
 * HASHCOD_PROJECT_DB_MAX_MB (default 200 MB) so the free database never fills up. HASHCOD_PROJECT_STORE=db forces it
 * (tests), =none disables it.
 */
function constanciaProjectDbStore(): bool {
    $kind = strtolower(trim(constanciaEnv('HASHCOD_PROJECT_STORE')));
    if ($kind === 'db') return true;
    if ($kind === 'none' || $kind === 's3') return false;
    return constanciaProjectStore() === null && constanciaDbUrl() !== '';
}
function constanciaProjectDbMaxBytes(): int { return (int)max(1, (float)(constanciaEnv('HASHCOD_PROJECT_DB_MAX_MB') ?: 200) * 1048576); }
function constanciaProjectBlobSchema(PDO $pdo): void {
    static $done = [];
    if (isset($done[spl_object_id($pdo)])) return;
    $pdo->exec('CREATE TABLE IF NOT EXISTS project_blobs (sha512 TEXT PRIMARY KEY, bytes BYTEA NOT NULL, size BIGINT NOT NULL, created_at BIGINT NOT NULL)');
    $done[spl_object_id($pdo)] = true;
}

function constanciaProjectStorePut(string $sha512, string $bytes, ?PDO $pdo = null): void {
    if (constanciaProjectDbStore()) {
        $pdo ??= constanciaDb();
        constanciaProjectBlobSchema($pdo);
        $st = $pdo->prepare('SELECT 1 FROM project_blobs WHERE sha512 = ?');
        $st->execute([$sha512]);
        if ($st->fetchColumn()) return;   // content-addressed: already stored
        $used = (int)$pdo->query('SELECT COALESCE(SUM(size), 0) FROM project_blobs')->fetchColumn();
        if ($used + strlen($bytes) > constanciaProjectDbMaxBytes()) { error_log('[projects] database store full'); throw new InvalidArgumentException('La plataforma alcanzó el espacio disponible para proyectos. Inténtalo más tarde o escribe al administrador.'); }
        $ins = $pdo->prepare('INSERT INTO project_blobs (sha512, bytes, size, created_at) VALUES (?, ?, ?, ?) ON CONFLICT (sha512) DO NOTHING');
        $ins->bindValue(1, $sha512); $ins->bindValue(2, $bytes, PDO::PARAM_LOB); $ins->bindValue(3, strlen($bytes), PDO::PARAM_INT); $ins->bindValue(4, time(), PDO::PARAM_INT);
        $ins->execute();
        return;
    }
    $store = constanciaProjectStore();
    if (!$store) return;
    [$status] = constanciaS3Request($store, 'PUT', 'projects/' . $sha512, $bytes);
    if ($status < 200 || $status >= 300) { error_log("[projects] store put failed: $status"); throw new InvalidArgumentException('No se pudo guardar el archivo en el almacenamiento. Inténtalo de nuevo en unos minutos.'); }
}

/** True when the file is on this replica's disk, fetching it from the shared store (and checking its SHA-512) if needed. */
function constanciaProjectBlobEnsure(string $sha512, ?PDO $pdo = null): bool {
    $blob = constanciaProjectBlobPath($sha512);
    if (is_file($blob)) return true;
    if (constanciaProjectDbStore()) {
        $pdo ??= constanciaDb();
        constanciaProjectBlobSchema($pdo);
        $st = $pdo->prepare('SELECT bytes FROM project_blobs WHERE sha512 = ?');
        $st->execute([$sha512]);
        $value = $st->fetchColumn();
        $bytes = is_resource($value) ? (string)stream_get_contents($value) : (string)$value;   // PostgreSQL bytea comes as a stream
        $status = $value === false ? 404 : 200;
    } else {
        $store = constanciaProjectStore();
        if (!$store) return false;
        [$status, $bytes] = constanciaS3Request($store, 'GET', 'projects/' . $sha512, '', constanciaProjectLimits()['fileBytes']);
    }
    if ($status !== 200 || !hash_equals($sha512, hash('sha512', $bytes))) { error_log("[projects] store get refused: $status"); return false; }   // never other bytes
    $tmp = $blob . '.' . bin2hex(random_bytes(6)) . '.tmp';
    if (file_put_contents($tmp, $bytes) !== strlen($bytes) || !rename($tmp, $blob)) { @unlink($tmp); return false; }
    return true;
}

/**
 * Whether projects can be published on this deployment. With several replicas (Railway) a file uploaded through one is
 * only servable by all of them through the shared store, so there it is required: until HASHCOD_PROJECT_S3_* is set,
 * creating, uploading and publishing answer «se está activando» instead of half-working. HASHCOD_PROJECT_REQUIRE_STORE
 * forces it on (1) or off (0, a single-replica deployment); by default it is on under Railway.
 */
function constanciaProjectsReady(): bool {
    $flag = trim(constanciaEnv('HASHCOD_PROJECT_REQUIRE_STORE'));
    $required = $flag !== '' ? $flag === '1' : trim((string)getenv('RAILWAY_ENVIRONMENT_ID')) !== '';
    return !$required || constanciaProjectStore() !== null || constanciaProjectDbStore();
}
const CONSTANCIA_PROJECTS_NOT_READY = 'La publicación de proyectos se está activando en la plataforma. Vuelve a intentarlo pronto: tus constancias no cambian.';

function constanciaProjectBlobPath(string $sha512): string {
    $dir = constanciaDataDir() . '/projects/blobs/' . substr($sha512, 0, 2);
    if (!is_dir($dir)) @mkdir($dir, 0700, true);
    return $dir . '/' . $sha512;
}

/** Slug rules: 3–40 chars, lowercase letters, digits and inner hyphens; not reserved; not s<digits> (servers). */
function constanciaProjectSlugError(string $slug): ?string {
    if (!preg_match('/^[a-z0-9](?:[a-z0-9-]{1,38}[a-z0-9])$/', $slug) || str_contains($slug, '--')) return 'Usa de 3 a 40 letras minúsculas, números o guiones (sin empezar ni terminar en guion).';
    if (in_array($slug, CONSTANCIA_PROJECT_RESERVED, true) || preg_match('/^s\d+$/', $slug) || preg_match('/^xn--/', $slug)) return 'Ese nombre está reservado.';
    return null;
}

/** A project path: relative, '/'-separated, no empty, '.' or '..' segments, no control characters, at most 300 bytes. */
function constanciaProjectPathOk(string $path): bool {
    if ($path === '' || strlen($path) > 300 || $path[0] === '/' || preg_match('/[\x00-\x1f\x7f\\\\]/', $path)) return false;
    foreach (explode('/', $path) as $segment) if ($segment === '' || $segment === '.' || $segment === '..') return false;
    return true;
}

/** What the constancia commits to: [path => sha512] for a batch, or [null => digest] for a single file. */
function constanciaProjectCommitted(array $row): array {
    if (!empty($row['manifest_json'])) {
        $out = [];
        foreach ((array)json_decode((string)$row['manifest_json'], true) as $f) if (isset($f['path'], $f['sha512'])) $out[(string)$f['path']] = strtolower((string)$f['sha512']);
        return $out;
    }
    return ['' => strtolower((string)$row['digest'])];
}

function constanciaProjectGet(PDO $pdo, string $number): ?array {
    constanciaProjectSchema($pdo);
    $st = $pdo->prepare('SELECT * FROM projects WHERE number = ?');
    $st->execute([$number]);
    return $st->fetch(PDO::FETCH_ASSOC) ?: null;
}

function constanciaProjectFiles(PDO $pdo, string $number): array {
    constanciaProjectSchema($pdo);
    $st = $pdo->prepare('SELECT path, sha512, size FROM project_files WHERE number = ? ORDER BY path');
    $st->execute([$number]);
    return $st->fetchAll(PDO::FETCH_ASSOC);
}

/** Account view of a project: files present, the committed files still missing, totals, URL and state. */
function constanciaProjectOut(PDO $pdo, array $project, array $row): array {
    $files = constanciaProjectFiles($pdo, (string)$project['number']);
    $committed = constanciaProjectCommitted($row);
    $have = array_column($files, 'path');
    $missing = isset($committed['']) ? ($files ? [] : ['(el archivo de la constancia)']) : array_values(array_diff(array_keys($committed), $have));
    return ['number' => $project['number'], 'slug' => $project['slug'], 'url' => constanciaProjectUrl((string)$project['slug']), 'status' => $project['status'],
        'constanciaStatus' => $row['status'], 'files' => array_map(fn($f) => ['path' => $f['path'], 'size' => (int)$f['size']], $files),
        'usage' => constanciaProjectUsage($pdo, (string)$project['number']),
        'takedownReason' => $project['status'] === 'taken_down' ? (string)($project['takedown_reason'] ?? '') : null,
        'missing' => $missing, 'bytes' => array_sum(array_map(fn($f) => (int)$f['size'], $files)), 'createdAt' => (int)$project['created_at'], 'updatedAt' => (int)$project['updated_at'],
        // what the constancia registers, so the owner's browser can check each file BEFORE uploading it (path null: a single-file constancia)
        'committed' => array_map(fn($path, $sha) => ['path' => $path === '' ? null : (string)$path, 'sha512' => $sha], array_keys($committed), array_values($committed))];
}

/** Creates the project of a constancia the account owns (vigente). Throws InvalidArgumentException with a Spanish message. */
function constanciaProjectCreate(PDO $pdo, string $uid, array $row, string $slug): array {
    constanciaProjectSchema($pdo);
    $slug = strtolower(trim($slug));
    if ($error = constanciaProjectSlugError($slug)) throw new InvalidArgumentException($error);
    if (constanciaProjectGet($pdo, (string)$row['number'])) throw new InvalidArgumentException('Esta constancia ya tiene un proyecto.');
    $st = $pdo->prepare('SELECT COUNT(*) FROM projects WHERE owner_uid = ?');
    $st->execute([$uid]);
    $limit = constanciaProjectLimits()['perAccount'];
    if ((int)$st->fetchColumn() >= $limit) throw new InvalidArgumentException("Puedes tener hasta $limit proyectos. Elimina uno para crear otro.");
    $st = $pdo->prepare('SELECT 1 FROM projects WHERE slug = ?');
    $st->execute([$slug]);
    if ($st->fetchColumn()) throw new InvalidArgumentException('Ese nombre ya está en uso. Elige otro.');
    $now = time();
    $pdo->prepare("INSERT INTO projects (number, owner_uid, slug, status, created_at, updated_at) VALUES (?, ?, ?, 'draft', ?, ?)")->execute([$row['number'], $uid, $slug, $now, $now]);
    return constanciaProjectGet($pdo, (string)$row['number']);
}

/**
 * Adds one file. $path is where it lives in the project; for a batch it must be a path of the Merkle manifest and the
 * bytes must hash to that leaf; for a single-file constancia any valid path is accepted if the bytes hash to the digest.
 * Returns ['path','sha512','size']. Throws InvalidArgumentException with a Spanish message.
 */
function constanciaProjectAddFile(PDO $pdo, array $project, array $row, string $path, string $bytes): array {
    constanciaProjectSchema($pdo);
    if (!constanciaProjectPathOk($path)) throw new InvalidArgumentException('Ruta de archivo no válida.');
    $limits = constanciaProjectLimits();
    if (strlen($bytes) > $limits['fileBytes']) throw new InvalidArgumentException('El archivo supera el tamaño máximo de ' . round($limits['fileBytes'] / 1048576, 2) . ' MB.');
    $sha = hash('sha512', $bytes);
    $committed = constanciaProjectCommitted($row);
    if (isset($committed[''])) {
        if (!hash_equals($committed[''], $sha)) throw new InvalidArgumentException('Este archivo no es el que registra la constancia (su SHA-512 no coincide).');
        $existing = constanciaProjectFiles($pdo, (string)$project['number']);
        if ($existing && $existing[0]['path'] !== $path) throw new InvalidArgumentException('Esta constancia es de un solo archivo y ya está subido como ' . $existing[0]['path'] . '.');
    } else {
        if (!isset($committed[$path])) throw new InvalidArgumentException('La constancia no incluye un archivo con esta ruta.');
        if (!hash_equals($committed[$path], $sha)) throw new InvalidArgumentException('Este archivo no es el que registra la constancia para esta ruta (su SHA-512 no coincide).');
    }
    $files = constanciaProjectFiles($pdo, (string)$project['number']);
    $other = array_filter($files, fn($f) => $f['path'] !== $path);
    if (count($other) + 1 > $limits['files']) throw new InvalidArgumentException('El proyecto ya tiene el máximo de ' . $limits['files'] . ' archivos.');
    if (array_sum(array_map(fn($f) => (int)$f['size'], $other)) + strlen($bytes) > $limits['projectBytes']) throw new InvalidArgumentException('El proyecto superaría el tamaño máximo de ' . round($limits['projectBytes'] / 1048576, 2) . ' MB.');
    $blob = constanciaProjectBlobPath($sha);
    if (!is_file($blob)) {   // content-addressed: written once, atomically, never overwritten
        $tmp = $blob . '.' . bin2hex(random_bytes(6)) . '.tmp';
        if (file_put_contents($tmp, $bytes) !== strlen($bytes) || !rename($tmp, $blob)) { @unlink($tmp); throw new RuntimeException('storage'); }
    }
    constanciaProjectStorePut($sha, $bytes, $pdo);   // every replica must be able to serve it: shared store before the record
    $now = time();
    $pdo->prepare('DELETE FROM project_files WHERE number = ? AND path = ?')->execute([$project['number'], $path]);
    $pdo->prepare('INSERT INTO project_files (number, path, sha512, size, added_at) VALUES (?, ?, ?, ?, ?)')->execute([$project['number'], $path, $sha, strlen($bytes), $now]);
    $pdo->prepare('UPDATE projects SET updated_at = ? WHERE number = ?')->execute([$now, $project['number']]);
    return ['path' => $path, 'sha512' => $sha, 'size' => strlen($bytes)];
}

/** publish | unpublish | delete. Publishing needs at least one file and a vigente constancia. */
function constanciaProjectAction(PDO $pdo, array $project, array $row, string $action): ?array {
    constanciaProjectSchema($pdo);
    $now = time();
    // a project the administrator took down stays down (and cannot be deleted to come back) until the administrator restores it
    if (($project['status'] ?? '') === 'taken_down') throw new InvalidArgumentException('El administrador retiró este proyecto' . (!empty($project['takedown_reason']) ? ': ' . $project['takedown_reason'] : '') . '. Escribe al administrador si crees que es un error.');
    if ($action === 'publish') {
        if ($row['status'] !== 'vigente') throw new InvalidArgumentException('La constancia está revocada: el proyecto no se puede publicar.');
        if (!constanciaProjectFiles($pdo, (string)$project['number'])) throw new InvalidArgumentException('Sube al menos un archivo antes de publicar.');
        $pdo->prepare("UPDATE projects SET status = 'published', updated_at = ? WHERE number = ?")->execute([$now, $project['number']]);
    } elseif ($action === 'unpublish') {
        $pdo->prepare("UPDATE projects SET status = 'draft', updated_at = ? WHERE number = ?")->execute([$now, $project['number']]);
    } elseif ($action === 'delete') {   // the stored blobs are content-addressed and may be shared: only the project's records go
        $hashes = array_column(constanciaProjectFiles($pdo, (string)$project['number']), 'sha512');
        $pdo->prepare('DELETE FROM project_files WHERE number = ?')->execute([$project['number']]);
        $pdo->prepare('DELETE FROM projects WHERE number = ?')->execute([$project['number']]);
        // in the database store, files no other project uses are freed (its space is capped)
        if (constanciaProjectDbStore()) {
            constanciaProjectBlobSchema($pdo);
            $del = $pdo->prepare('DELETE FROM project_blobs WHERE sha512 = ? AND NOT EXISTS (SELECT 1 FROM project_files WHERE project_files.sha512 = project_blobs.sha512)');
            foreach (array_unique($hashes) as $h) $del->execute([$h]);
        }
        return null;
    } else throw new InvalidArgumentException('Acción desconocida.');
    return constanciaProjectGet($pdo, (string)$project['number']);
}

/** For serving (step 3): the published project behind a slug, with its constancia row; null when unknown. */
function constanciaProjectBySlug(PDO $pdo, string $slug): ?array {
    constanciaProjectSchema($pdo);
    $st = $pdo->prepare('SELECT * FROM projects WHERE slug = ?');
    $st->execute([strtolower($slug)]);
    return $st->fetch(PDO::FETCH_ASSOC) ?: null;
}

/**
 * The public face of a constancia's project for its verification page (step 5): only a published project of a vigente
 * constancia, and only its address. Shown whatever the constancia's visibility: publishing a project makes its address
 * public by the owner's own choice; nothing else of a private constancia is revealed through it.
 */
function constanciaProjectPublic(PDO $pdo, string $number, string $status): ?array {
    if ($status !== 'vigente') return null;
    try {
        $project = constanciaProjectGet($pdo, $number);
    } catch (Throwable $e) { return null; }   // no projects table yet, read-only replica…: the verification page never fails for it
    if (!$project || $project['status'] !== 'published') return null;
    return ['url' => constanciaProjectUrl((string)$project['slug']), 'slug' => (string)$project['slug']];
}

/** The project a report names: its address (https://<slug>.p.<domain>/…), its bare slug, or null. Only published or taken-down projects. */
function constanciaProjectFindByReference(PDO $pdo, string $ref): ?array {
    $ref = strtolower(trim($ref));
    $domain = preg_quote(constanciaProjectsDomain(), '#');
    if (preg_match('#^(?:https://)?([a-z0-9-]{1,63})\.' . $domain . '(?:[:/?\#]|$)#', $ref, $m)) $slug = $m[1];
    elseif (preg_match('/^[a-z0-9-]{3,40}$/', $ref)) $slug = $ref;
    else return null;
    $project = constanciaProjectBySlug($pdo, $slug);
    return $project && in_array($project['status'], ['published', 'taken_down'], true) ? $project : null;
}

/** Administrator: take a project down (with the reason the owner sees) or restore it as a draft the owner can publish again. */
function constanciaProjectTakedown(PDO $pdo, string $number, string $reason): bool {
    constanciaProjectSchema($pdo);
    $st = $pdo->prepare("UPDATE projects SET status = 'taken_down', takedown_reason = ?, taken_down_at = ?, updated_at = ? WHERE number = ?");
    $st->execute([mb_substr(trim($reason), 0, 300), time(), time(), $number]);
    return $st->rowCount() > 0;
}
function constanciaProjectRestore(PDO $pdo, string $number): bool {
    constanciaProjectSchema($pdo);
    $st = $pdo->prepare("UPDATE projects SET status = 'draft', takedown_reason = NULL, taken_down_at = NULL, updated_at = ? WHERE number = ? AND status = 'taken_down'");
    $st->execute([time(), $number]);
    return $st->rowCount() > 0;
}

/* ---------- monthly traffic per project (shared by every replica) ----------
 * One upsert per served file into project_usage (the request already does a few indexed reads of the same database, and
 * a per-replica cache like APCu would neither be shared by the replicas nor survive a restart). 304, HEAD and the
 * platform's own pages are not counted. Over HASHCOD_PROJECT_MONTHLY_GB (default 5 GB) a project answers 503 until the
 * next month, so nobody can run up the platform's bandwidth bill through one project. */

function constanciaProjectMonth(?int $now = null): string { return gmdate('Y-m', $now ?? time()); }
function constanciaProjectMonthlyBytes(): int {
    $gb = (float)(constanciaEnv('HASHCOD_PROJECT_MONTHLY_GB') ?: 5);
    return (int)max(1, $gb * 1000000000);
}
/** Seconds until the next month starts (UTC): when an over-limit project serves again. */
function constanciaProjectSecondsToNextMonth(?int $now = null): int {
    $now ??= time();
    return max(1, gmmktime(0, 0, 0, (int)gmdate('n', $now) + 1, 1, (int)gmdate('Y', $now)) - $now);
}

/** ['month','bytes','hits','limit','over'] for this month. */
function constanciaProjectUsage(PDO $pdo, string $number, ?int $now = null): array {
    constanciaProjectSchema($pdo);
    $month = constanciaProjectMonth($now);
    $st = $pdo->prepare('SELECT bytes, hits FROM project_usage WHERE number = ? AND month = ?');
    $st->execute([$number, $month]);
    $row = $st->fetch(PDO::FETCH_ASSOC) ?: ['bytes' => 0, 'hits' => 0];
    $limit = constanciaProjectMonthlyBytes();
    return ['month' => $month, 'bytes' => (int)$row['bytes'], 'hits' => (int)$row['hits'], 'limit' => $limit, 'over' => (int)$row['bytes'] >= $limit];
}

/** Adds one served response: its bytes and, for a page (HTML), one visit. */
function constanciaProjectUsageRecord(PDO $pdo, string $number, int $bytes, bool $visit, ?int $now = null): void {
    if ($bytes <= 0 && !$visit) return;
    constanciaProjectSchema($pdo);
    $pdo->prepare('INSERT INTO project_usage (number, month, bytes, hits) VALUES (?, ?, ?, ?)
        ON CONFLICT (number, month) DO UPDATE SET bytes = project_usage.bytes + excluded.bytes, hits = project_usage.hits + excluded.hits')
        ->execute([$number, constanciaProjectMonth($now), max(0, $bytes), $visit ? 1 : 0]);
}

