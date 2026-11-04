<?php
/**
 * Hosted per-user workspace: a real shell for an authenticated account, isolated from the platform and from every other user.
 *
 * Isolation is built from Linux namespaces (bubblewrap), not from a virtual machine: each command runs in fresh pid / net / ipc / uts /
 * user / cgroup / mount namespaces with no capabilities, a read-only system, a private tmpfs /tmp, an empty environment and NO network, and
 * sees exactly one writable directory: that account's own workspace. It cannot see the platform code, secrets, data_storage, other users'
 * workspaces or any server process. Time, CPU, memory, processes, file size, output and disk space are bounded. It is weaker than a
 * per-user VM (all sandboxes share the host kernel), so it is OFF unless L8_HOSTED_WORKSPACE=1 and is designed for authenticated users.
 *
 *   GET  /api/hashcod-workspace/status      availability, limits, usage
 *   POST /api/hashcod-workspace/run         {command}   -> {ok, exit_code, stdout, stderr, ms, usage}
 *   POST /api/hashcod-workspace/reset       wipes the workspace
 *
 * State lives in data_storage/user_workspaces/ of THIS instance (needs a persistent volume, and is not shared between instances).
 * Linux only; on Windows or where unprivileged user namespaces are blocked it reports "unavailable" instead of running anything.
 */
require_once __DIR__ . '/security.php';

const HW_MAX_COMMAND = 4096;
const HW_DEFAULT_TIMEOUT = 15;
const HW_MAX_TIMEOUT = 30;
const HW_MAX_OUTPUT = 131072;
const HW_MAX_BODY = 16384;
const HW_SLOTS = 4;                        // concurrent sandboxes per instance
const HW_DISK_BYTES = 67108864;            // 64 MiB per account
const HW_DISK_FILES = 2000;

function hwEnabled(): bool { return getenv('L8_HOSTED_WORKSPACE') === '1'; }

function hwBaseDir(): string {
    $dir = getenv('HASHCOD_WORKSPACE_DIR') ?: __DIR__ . '/data_storage/user_workspaces';
    if (!is_dir($dir)) @mkdir($dir, 0700, true);
    return $dir;
}

/** Workspace of an account: derived from a hash, so no account id can point outside the base directory. */
function hwAccountDir(string $accountId): string {
    $dir = hwBaseDir() . '/' . substr(hash('sha256', 'hashcod-workspace|' . $accountId), 0, 40);
    if (!is_dir($dir)) @mkdir($dir, 0700, true);
    return $dir;
}

function hwLimits(array $override = []): array {
    return array_merge(['timeout' => HW_DEFAULT_TIMEOUT, 'memory' => 1073741824, 'processes' => 64, 'fsize' => 16777216, 'nofile' => 256,
        'disk_bytes' => HW_DISK_BYTES, 'disk_files' => HW_DISK_FILES, 'output' => HW_MAX_OUTPUT], $override);
}

/** Bytes and file count of a workspace WITHOUT following symlinks. Stops counting soon after $capFiles. */
function hwDiskUsage(string $dir, int $capFiles = HW_DISK_FILES + 1): array {
    $bytes = 0; $files = 0;
    if (!is_dir($dir)) return ['bytes' => 0, 'files' => 0];
    $it = new RecursiveIteratorIterator(new RecursiveDirectoryIterator($dir, FilesystemIterator::SKIP_DOTS), RecursiveIteratorIterator::SELF_FIRST);
    foreach ($it as $f) {
        $files++;
        if ($f->isLink()) continue;
        if ($f->isFile()) $bytes += $f->getSize();
        if ($files > $capFiles) break;
    }
    return ['bytes' => $bytes, 'files' => $files];
}

function hwOverQuota(array $usage, array $limits): bool { return $usage['bytes'] > $limits['disk_bytes'] || $usage['files'] > $limits['disk_files']; }

/**
 * Brings a workspace back under its quota by deleting the largest files first (never following symlinks). The quota is enforced while a
 * command runs by polling (a burst of writes can overshoot for a few tens of milliseconds); this makes the overshoot transient, never stored.
 */
function hwTrim(string $dir, array $limits): void {
    $files = [];
    $it = new RecursiveIteratorIterator(new RecursiveDirectoryIterator($dir, FilesystemIterator::SKIP_DOTS), RecursiveIteratorIterator::SELF_FIRST);
    $count = 0;
    foreach ($it as $f) { if (++$count > 100000) break; if ($f->isFile() && !$f->isLink()) $files[] = [$f->getSize(), $f->getPathname()]; }
    usort($files, fn($a, $b) => $b[0] <=> $a[0]);
    foreach ($files as [$size, $path]) {
        if (!hwOverQuota(hwDiskUsage($dir, PHP_INT_MAX), $limits)) break;
        @unlink($path);
    }
}

/** Removes everything inside a workspace (never follows a symlink). */
function hwWipe(string $dir): void {
    if (!is_dir($dir)) return;
    $it = new RecursiveIteratorIterator(new RecursiveDirectoryIterator($dir, FilesystemIterator::SKIP_DOTS), RecursiveIteratorIterator::CHILD_FIRST);
    foreach ($it as $f) {
        if ($f->isLink() || $f->isFile()) @unlink($f->getPathname());
        else @rmdir($f->getPathname());
    }
}

function hwBinaries(): array { return ['/usr/bin/bwrap', '/usr/bin/prlimit', '/usr/bin/timeout', '/bin/bash']; }

/** Can this host sandbox? Probes once per process with a real, trivial sandbox. @return array{ok:bool,reason:string} */
function hwAvailable(): array {
    static $cached = null;
    if ($cached !== null) return $cached;
    if (PHP_OS_FAMILY !== 'Linux' || !function_exists('proc_open')) return $cached = ['ok' => false, 'reason' => 'unsupported_platform'];
    if (function_exists('posix_geteuid') && posix_geteuid() === 0) return $cached = ['ok' => false, 'reason' => 'running_as_root'];
    foreach (hwBinaries() as $bin) if (!is_executable($bin) || (fileperms($bin) & 06000)) return $cached = ['ok' => false, 'reason' => 'missing_' . basename($bin)];
    if (function_exists('l8CacheGet') && ($hit = l8CacheGet('hw_available')) !== null && is_array($hit)) return $cached = $hit;   // the probe spawns a process: remember it for a minute
    $probeDir = hwBaseDir() . '/.probe'; if (!is_dir($probeDir)) @mkdir($probeDir, 0700, true);
    if (!is_dir($probeDir) || !is_writable($probeDir)) { error_log('hosted workspace: ' . hwBaseDir() . ' is not writable by this user'); return $cached = ['ok' => false, 'reason' => 'workspace_dir_not_writable']; }
    $probe = hwRunProcess(hwSandboxArgv($probeDir, 'true', hwLimits(['timeout' => 5])), 5, 4096);
    if ($probe['exit'] !== 0) error_log('hosted workspace: sandbox probe failed: ' . substr(trim($probe['err']), 0, 300));
    $cached = $probe['exit'] === 0 ? ['ok' => true, 'reason' => 'ok'] : ['ok' => false, 'reason' => 'sandbox_probe_failed'];
    if (function_exists('l8CacheSet')) l8CacheSet('hw_available', $cached, 60);
    return $cached;
}

/**
 * Tasks (processes and threads) this user already runs. RLIMIT_NPROC counts every task of the real user, not only the
 * sandbox's, so the limit given to prlimit is "already running + the sandbox's own allowance". A fixed value either
 * blocked the sandbox from starting at all (bwrap: "Creating new namespace failed") when the server's own threads
 * were above it, or let the sandbox use whatever the server left unused.
 */
function hwUserTasks(): int {
    $uid = function_exists('posix_getuid') ? posix_getuid() : -1;
    $tasks = 0;
    foreach (glob('/proc/[0-9]*/status', GLOB_NOSORT) ?: [] as $file) {
        $status = @file_get_contents($file);
        if ($status === false || !preg_match('/^Uid:\s+(\d+)/m', $status, $u) || (int)$u[1] !== $uid) continue;
        $tasks += preg_match('/^Threads:\s+(\d+)/m', $status, $t) ? max(1, (int)$t[1]) : 1;
    }
    return $tasks;
}

function hwSandboxArgv(string $workspace, string $command, array $limits): array {
    $argv = ['/usr/bin/timeout', '--signal=TERM', '--kill-after=2s', (string)(int)$limits['timeout'] . 's',
        '/usr/bin/prlimit', '--as=' . (int)$limits['memory'], '--cpu=' . (int)$limits['timeout'], '--nproc=' . (hwUserTasks() + (int)$limits['processes']),
        '--fsize=' . (int)$limits['fsize'], '--nofile=' . (int)$limits['nofile'], '--core=0', '--',
        '/usr/bin/bwrap', '--unshare-all', '--die-with-parent', '--new-session', '--cap-drop', 'ALL',
        '--clearenv', '--setenv', 'PATH', '/usr/local/bin:/usr/bin:/bin', '--setenv', 'HOME', '/workspace', '--setenv', 'LANG', 'C.UTF-8',
        '--setenv', 'TERM', 'xterm-256color', '--setenv', 'USER', 'user', '--tmpfs', '/tmp', '--proc', '/proc', '--dev', '/dev'];
    foreach (['/usr', '/bin', '/lib', '/lib64', '/sbin'] as $path) if (is_dir($path)) array_push($argv, '--ro-bind', $path, $path);
    foreach (['/etc/ld.so.cache', '/etc/alternatives', '/etc/ssl/certs'] as $path) if (file_exists($path)) array_push($argv, '--ro-bind', $path, $path);
    array_push($argv, '--bind', $workspace, '/workspace', '--chdir', '/workspace', '--', '/bin/bash', '--noprofile', '--norc', '-c', $command);
    return $argv;
}

/**
 * Runs argv with bounded wall time and output. $watch (optional) is called every ~250 ms with the elapsed seconds and may return a reason
 * string to stop the process. @return array{exit:int,out:string,err:string,limit:?string,ms:int}
 */
function hwRunProcess(array $argv, int $wallSeconds, int $maxOutput, ?callable $watch = null, float $watchEvery = 0.25): array {
    $started = microtime(true);
    $p = @proc_open($argv, [0 => ['file', '/dev/null', 'r'], 1 => ['pipe', 'w'], 2 => ['pipe', 'w']], $pipes, sys_get_temp_dir(),
        ['PATH' => '/usr/bin:/bin', 'LANG' => 'C'], ['bypass_shell' => true]);
    if (!is_resource($p)) return ['exit' => -1, 'out' => '', 'err' => '', 'limit' => 'spawn_failed', 'ms' => 0];
    stream_set_blocking($pipes[1], false); stream_set_blocking($pipes[2], false);
    $out = ''; $err = ''; $exit = -1; $limit = null; $lastWatch = 0.0;
    while (true) {
        $out .= (string)fread($pipes[1], 8192); $err .= (string)fread($pipes[2], 8192);
        $st = proc_get_status($p);
        if (!$st['running']) { $exit = $st['exitcode']; break; }
        $now = microtime(true);
        if (strlen($out) + strlen($err) > $maxOutput) { $limit = 'output'; }
        elseif ($now - $started > $wallSeconds + 3) { $limit = 'time'; }
        elseif ($watch && $now - $lastWatch >= $watchEvery) { $lastWatch = $now; $limit = $watch($now - $started); }
        if ($limit !== null) {
            proc_terminate($p, 15);
            $deadline = microtime(true) + 1.0;
            while (microtime(true) < $deadline && proc_get_status($p)['running']) usleep(20000);
            if (proc_get_status($p)['running']) proc_terminate($p, 9);
            break;
        }
        usleep(10000);
    }
    $out .= (string)stream_get_contents($pipes[1], max(0, $maxOutput - strlen($out)));
    $err .= (string)stream_get_contents($pipes[2], max(0, $maxOutput - strlen($err)));
    fclose($pipes[1]); fclose($pipes[2]);
    $closed = proc_close($p);
    if ($exit < 0) $exit = $closed;
    if ($limit === null && in_array($exit, [124, 137], true)) $limit = 'time';
    return ['exit' => $exit, 'out' => substr($out, 0, $maxOutput), 'err' => substr($err, 0, $maxOutput), 'limit' => $limit, 'ms' => (int)round((microtime(true) - $started) * 1000)];
}

/** One run per account at a time and at most HW_SLOTS in total on this instance. @return resource[]|null locks to hold, null = busy */
function hwAcquire(string $accountDir) {
    $account = @fopen($accountDir . '.lock', 'c');
    if (!$account || !flock($account, LOCK_EX | LOCK_NB)) { if ($account) fclose($account); return null; }
    for ($i = 0; $i < HW_SLOTS; $i++) {
        $slot = @fopen(hwBaseDir() . '/slot-' . $i . '.lock', 'c');
        if ($slot && flock($slot, LOCK_EX | LOCK_NB)) return [$account, $slot];
        if ($slot) fclose($slot);
    }
    flock($account, LOCK_UN); fclose($account);
    return null;
}
function hwRelease($locks): void { foreach ((array)$locks as $l) if (is_resource($l)) { flock($l, LOCK_UN); fclose($l); } }

function hwResult(string $code, string $message, array $extra = []): array { return ['ok' => false, 'error' => $code, 'message' => $message] + $extra; }

/** @return array<string,mixed> */
function hwRun(string $accountId, string $command, array $limitsOverride = []): array {
    if ($accountId === '') return hwResult('unauthenticated', 'Inicia sesión para usar tu espacio de trabajo.');
    if ($command === '' || strlen($command) > HW_MAX_COMMAND || str_contains($command, "\0")) return hwResult('bad_command', 'Comando vacío, demasiado largo o no válido.');
    $limits = hwLimits($limitsOverride);
    $limits['timeout'] = max(1, min(HW_MAX_TIMEOUT, (int)$limits['timeout']));
    $avail = hwAvailable();
    if (!$avail['ok']) return hwResult('unavailable', 'El espacio de trabajo aislado no está disponible en este servidor.', ['reason' => $avail['reason']]);
    $dir = hwAccountDir($accountId);
    $real = realpath($dir);
    if ($real === false || !str_starts_with($real . '/', realpath(hwBaseDir()) . '/')) return hwResult('workspace_denied', 'Espacio de trabajo no válido.');
    $usage = hwDiskUsage($real);
    if (hwOverQuota($usage, $limits)) return hwResult('quota_exceeded', 'Tu espacio de trabajo superó su cuota. Borra archivos o restablécelo.', ['usage' => $usage]);
    $locks = hwAcquire($real);
    if ($locks === null) return hwResult('busy', 'Ya hay un comando en ejecución. Espera a que termine.');
    try {
        $r = hwRunProcess(hwSandboxArgv($real, $command, $limits), $limits['timeout'], $limits['output'], function () use ($real, $limits) {
            return hwOverQuota(hwDiskUsage($real), $limits) ? 'quota' : null;
        }, 0.05);
        $trimmed = false;
        if (hwOverQuota(hwDiskUsage($real, PHP_INT_MAX), $limits)) { hwTrim($real, $limits); $trimmed = true; }
    } finally { hwRelease($locks); }
    if (!empty($trimmed) && $r['limit'] === null) $r['limit'] = 'quota';   // finished before the watcher noticed, but the stored data had to be trimmed
    if ($r['limit'] === 'spawn_failed') return hwResult('unavailable', 'No se pudo iniciar el espacio de trabajo.');
    $after = hwDiskUsage($real);
    $out = ['ok' => $r['exit'] === 0 && $r['limit'] === null, 'exit_code' => $r['exit'], 'stdout' => $r['out'], 'stderr' => $r['err'], 'ms' => $r['ms'],
        'usage' => ['bytes' => $after['bytes'], 'files' => $after['files'], 'max_bytes' => $limits['disk_bytes'], 'max_files' => $limits['disk_files']]];
    if ($r['limit'] !== null) $out += ['error' => 'limit_' . $r['limit'], 'message' => ['time' => 'El comando superó el tiempo máximo.', 'output' => 'El comando superó el máximo de salida.', 'quota' => 'El comando superó la cuota de disco: se detuvo y se borraron los archivos más grandes hasta volver a la cuota.'][$r['limit']] ?? 'Límite alcanzado.'];
    return $out;
}

function hwReset(string $accountId): array {
    if ($accountId === '') return hwResult('unauthenticated', 'Inicia sesión.');
    $dir = realpath(hwAccountDir($accountId));
    if ($dir === false) return ['ok' => true];
    $locks = hwAcquire($dir);
    if ($locks === null) return hwResult('busy', 'Hay un comando en ejecución.');
    try { hwWipe($dir); } finally { hwRelease($locks); }
    return ['ok' => true];
}

function hwStatus(string $accountId): array {
    $avail = hwAvailable();
    $limits = hwLimits();
    return ['ok' => true, 'enabled' => hwEnabled(), 'available' => $avail['ok'], 'reason' => $avail['reason'], 'usage' => $accountId === '' ? null : hwDiskUsage(hwAccountDir($accountId)),
        'limits' => ['timeout' => $limits['timeout'], 'max_timeout' => HW_MAX_TIMEOUT, 'disk_bytes' => $limits['disk_bytes'], 'disk_files' => $limits['disk_files'], 'output' => $limits['output'], 'network' => false]];
}

/* ---------------------------------------------------------------- HTTP ---------------------------------------------------------------- */

function hwJson(array $payload, int $code = 200): void {
    http_response_code($code);
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store');
    echo json_encode($payload, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_INVALID_UTF8_SUBSTITUTE);
}

/** Authenticated account id from the session (Authorization bearer or session cookie ONLY; never from a query string or an "account" header). */
function hwAccountFromRequest(): string {
    if (isset($GLOBALS['HW_ACCOUNT_RESOLVER']) && is_callable($GLOBALS['HW_ACCOUNT_RESOLVER'])) return (string)$GLOBALS['HW_ACCOUNT_RESOLVER']();   // tests
    if (!function_exists('authValidateSession') || !function_exists('authSessionCookieName')) return '';
    $token = '';
    $hdr = $_SERVER['HTTP_AUTHORIZATION'] ?? $_SERVER['REDIRECT_HTTP_AUTHORIZATION'] ?? '';
    if (preg_match('/^Bearer\s+(\S+)$/i', trim((string)$hdr), $m)) $token = $m[1];
    elseif (!empty($_COOKIE[authSessionCookieName()])) $token = (string)$_COOKIE[authSessionCookieName()];
    if ($token === '') return '';
    $v = authValidateSession($token);
    return !empty($v['ok']) && !empty($v['account_id']) ? (string)$v['account_id'] : '';
}

function hwHandleApi($uri): bool {
    $uri = (string)$uri;
    if (strpos($uri, '/api/hashcod-workspace/') !== 0) return false;
    $route = substr($uri, strlen('/api/hashcod-workspace/'));
    $method = $_SERVER['REQUEST_METHOD'] ?? 'GET';
    if (!hwEnabled()) { hwJson(['ok' => false, 'error' => 'disabled', 'message' => 'El espacio de trabajo aislado no está activado en este servidor.'], 404); return true; }
    $account = hwAccountFromRequest();
    if ($account === '') { hwJson(['ok' => false, 'error' => 'unauthenticated', 'message' => 'Inicia sesión para usar tu espacio de trabajo.'], 401); return true; }
    if ($route === 'status' && $method === 'GET') { hwJson(hwStatus($account)); return true; }
    if (($route === 'run' || $route === 'reset') && $method === 'POST') {
        if (!function_exists('mldsaOriginAllowed') || !mldsaOriginAllowed()) { hwJson(['ok' => false, 'error' => 'origin', 'message' => 'Se requiere una solicitud del mismo origen.'], 403); return true; }
        if (!str_starts_with(strtolower((string)($_SERVER['CONTENT_TYPE'] ?? '')), 'application/json')) { hwJson(['ok' => false, 'error' => 'json_required'], 415); return true; }
        $limit = securityRateAllowSliding('hw_' . $route, $route === 'run' ? 30 : 6, 60);
        if (empty($limit['allowed'])) { hwJson(['ok' => false, 'error' => 'rate_limited', 'message' => 'Demasiadas solicitudes. Espera un momento.'], 429); return true; }
        if ($route === 'reset') { $r = hwReset($account); hwJson($r, $r['ok'] ? 200 : 409); return true; }
        $raw = (string)file_get_contents('php://input', false, null, 0, HW_MAX_BODY + 1);
        $body = strlen($raw) <= HW_MAX_BODY ? json_decode($raw, true) : null;
        if (!is_array($body) || !is_string($body['command'] ?? null)) { hwJson(['ok' => false, 'error' => 'bad_request'], 400); return true; }
        $r = hwRun($account, $body['command']);
        $codes = ['bad_command' => 422, 'unavailable' => 503, 'busy' => 409, 'quota_exceeded' => 413, 'workspace_denied' => 403, 'unauthenticated' => 401];
        hwJson($r, $r['ok'] ? 200 : ($codes[$r['error'] ?? ''] ?? 200));
        return true;
    }
    header('Allow: GET, POST'); hwJson(['ok' => false, 'error' => 'not_found'], 404);
    return true;
}
