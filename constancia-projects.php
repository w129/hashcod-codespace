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
    $done[spl_object_id($pdo)] = true;
}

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
    if ($action === 'publish') {
        if ($row['status'] !== 'vigente') throw new InvalidArgumentException('La constancia está revocada: el proyecto no se puede publicar.');
        if (!constanciaProjectFiles($pdo, (string)$project['number'])) throw new InvalidArgumentException('Sube al menos un archivo antes de publicar.');
        $pdo->prepare("UPDATE projects SET status = 'published', updated_at = ? WHERE number = ?")->execute([$now, $project['number']]);
    } elseif ($action === 'unpublish') {
        $pdo->prepare("UPDATE projects SET status = 'draft', updated_at = ? WHERE number = ?")->execute([$now, $project['number']]);
    } elseif ($action === 'delete') {   // the stored blobs are content-addressed and may be shared: only the project's records go
        $pdo->prepare('DELETE FROM project_files WHERE number = ?')->execute([$project['number']]);
        $pdo->prepare('DELETE FROM projects WHERE number = ?')->execute([$project['number']]);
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

