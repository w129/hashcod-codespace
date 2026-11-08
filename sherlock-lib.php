<?php
declare(strict_types=1);
/**
 * Sherlock (github.com/sherlock-project/sherlock, MIT) inside the platform: «¿en qué redes existe este nombre de usuario?».
 * The ORIGINAL Sherlock CLI (pip package sherlock-project, pinned in the Dockerfile, venv /opt/sherlock-py) runs unchanged with
 * its bundled site list (--local) in a detached background job (sherlock-run.php), because a search takes ~30-60 s and the
 * platform's PHP server must not be held that long. Progress and results live in the constancias database (shared by every
 * replica), so the page can poll any replica. Limits: signed-in accounts, 6 searches an hour, one at a time per account,
 * SHERLOCK_MAX_RUNNING across the platform, 4 minutes per search.
 */
require_once __DIR__ . '/constancia-lib.php';

const SHERLOCK_MAX_RUNNING = 4;
const SHERLOCK_TIME_LIMIT = 240;      // seconds a search may run
const SHERLOCK_STALE = 90;            // a running job not updated for this long is reported as interrupted

function sherlockBin(): string { return (string)(getenv('SHERLOCK_BIN') ?: '/opt/sherlock-py/bin/sherlock'); }
function sherlockAvailable(): bool { return is_file(sherlockBin()) && is_executable(sherlockBin()); }

/** A username Sherlock can check: 1-40 of letters, digits, dot, underscore, hyphen (no {?} expansion, nothing that looks like an option). */
function sherlockCheckUsername(string $u) {
    $u = trim($u);
    if (!preg_match('/^[A-Za-z0-9_.][A-Za-z0-9_.-]{0,39}$/', $u)) return 'Escribe un nombre de usuario de 1 a 40 letras, números, punto, guion o guion bajo.';
    return $u;
}

function sherlockSchema(PDO $pdo): void {
    static $done = [];
    if (isset($done[spl_object_id($pdo)])) return;
    $pdo->exec('CREATE TABLE IF NOT EXISTS sherlock_jobs (id TEXT PRIMARY KEY, uid TEXT NOT NULL, username TEXT NOT NULL, status TEXT NOT NULL,
        checked INTEGER NOT NULL DEFAULT 0, total INTEGER NOT NULL DEFAULT 0, found TEXT NOT NULL DEFAULT \'[]\', error TEXT, created_at BIGINT NOT NULL, updated_at BIGINT NOT NULL)');
    try { $pdo->exec('CREATE INDEX IF NOT EXISTS sherlock_jobs_uid ON sherlock_jobs (uid, created_at)'); } catch (Throwable $e) { /* exists */ }
    $done[spl_object_id($pdo)] = true;
}

function sherlockJobGet(PDO $pdo, string $id): ?array {
    sherlockSchema($pdo);
    $st = $pdo->prepare('SELECT * FROM sherlock_jobs WHERE id = ?');
    $st->execute([$id]);
    $row = $st->fetch(PDO::FETCH_ASSOC);
    return $row ?: null;
}
function sherlockLastJob(PDO $pdo, string $uid): ?array {
    sherlockSchema($pdo);
    $st = $pdo->prepare('SELECT * FROM sherlock_jobs WHERE uid = ? ORDER BY created_at DESC LIMIT 1');
    $st->execute([$uid]);
    $row = $st->fetch(PDO::FETCH_ASSOC);
    return $row ?: null;
}
function sherlockRunningCount(PDO $pdo, ?string $uid = null): int {
    sherlockSchema($pdo);
    $sql = 'SELECT COUNT(*) FROM sherlock_jobs WHERE status = \'running\' AND updated_at >= ?' . ($uid !== null ? ' AND uid = ?' : '');
    $st = $pdo->prepare($sql);
    $st->execute($uid !== null ? [time() - SHERLOCK_STALE, $uid] : [time() - SHERLOCK_STALE]);
    return (int)$st->fetchColumn();
}
function sherlockJobUpdate(PDO $pdo, string $id, array $fields): void {
    $fields['updated_at'] = time();
    $sets = implode(', ', array_map(fn($k) => "$k = ?", array_keys($fields)));
    $pdo->prepare("UPDATE sherlock_jobs SET $sets WHERE id = ?")->execute([...array_values($fields), $id]);
}

/** What the browser gets: never the uid; an abandoned «running» job is reported as interrupted. */
function sherlockJobPublic(array $job): array {
    $status = (string)$job['status'];
    if ($status === 'running' && (int)$job['updated_at'] < time() - SHERLOCK_STALE) $status = 'interrupted';
    return ['id' => $job['id'], 'username' => $job['username'], 'status' => $status, 'checked' => (int)$job['checked'], 'total' => (int)$job['total'],
        'found' => json_decode((string)$job['found'], true) ?: [], 'error' => $job['error'] ?: null, 'createdAt' => (int)$job['created_at']];
}

/** Starts the detached runner (its own session, so it outlives this request). */
function sherlockSpawn(string $id): bool {
    $php = PHP_BINARY && !str_contains(basename(PHP_BINARY), 'cgi') ? PHP_BINARY : 'php';
    $cmd = [$php, __DIR__ . '/sherlock-run.php', $id];
    if (is_executable('/usr/bin/setsid')) array_unshift($cmd, '/usr/bin/setsid');
    $proc = @proc_open($cmd, [['file', '/dev/null', 'r'], ['file', '/dev/null', 'w'], ['file', '/dev/null', 'w']], $pipes, __DIR__);
    return is_resource($proc);   // not closed on purpose: proc_close would wait for the search
}

/**
 * The environment Sherlock runs with: the system's network settings (proxy, CA bundle, PATH) but none of the platform's secrets
 * (keys, tokens, passwords, database URLs, the platform's own L8_/HASHCOD_ settings).
 */
function sherlockChildEnv(string $home): array {
    $env = [];
    foreach (getenv() as $k => $v) {
        if (!is_string($v) || preg_match('/(KEY|TOKEN|SECRET|PASS|PEPPER|COOKIE|SESSION|CREDENTIAL|PRIVATE|DATABASE|DSN|_URL$)/i', $k) || preg_match('/^(L8_|HASHCOD_|RAILWAY_|CLOUDFLARE_|STRIPE_|AWS_|MAILFLARE_)/i', $k)) continue;
        $env[$k] = $v;
    }
    return ['HOME' => $home, 'PYTHONIOENCODING' => 'utf-8', 'LANG' => 'C.UTF-8', 'PATH' => $env['PATH'] ?? '/usr/local/bin:/usr/bin:/bin'] + $env;
}

/** One line of Sherlock's output → ['site', 'url'] for an account found, 'checked' for any other site line, null otherwise. */
function sherlockParseLine(string $line) {
    $line = rtrim($line, "\r\n");
    if (preg_match('/^\[\+\] ([^:]{1,80}): (https?:\/\/\S{1,500})$/', $line, $m)) return ['site' => trim($m[1]), 'url' => $m[2]];
    if (preg_match('/^\[-\] [^:]{1,80}: /', $line)) return 'checked';
    return null;
}
