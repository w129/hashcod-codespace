<?php
/** Hosted per-user workspace: real bubblewrap sandboxes. Runs itself as an unprivileged user (the sandbox refuses root, like production). */
$root = dirname(__DIR__, 2);
if (function_exists('posix_geteuid') && posix_geteuid() === 0) {
    if (!is_executable('/usr/bin/setpriv')) { echo "SKIP: setpriv missing\n"; exit(0); }
    $dir = sys_get_temp_dir() . '/hw_test_' . getmypid(); mkdir($dir, 0777); chmod($dir, 0777);
    putenv('HASHCOD_WORKSPACE_DIR=' . $dir . '/ws'); putenv('HW_TEST_ROOT=' . $dir);
    passthru('setpriv --reuid=65534 --regid=65534 --clear-groups ' . escapeshellarg(PHP_BINARY) . ' ' . escapeshellarg(__FILE__), $code);
    shell_exec('rm -rf ' . escapeshellarg($dir));
    exit($code);
}
error_reporting(E_ALL & ~E_WARNING & ~E_NOTICE & ~E_DEPRECATED);
$n = 0; $skipped = 0;
function check($ok, string $name): void { global $n; if (!$ok) throw new RuntimeException('FAIL: ' . $name); $n++; }
require $root . '/hosted-workspace.php';
$base = getenv('HASHCOD_WORKSPACE_DIR') ?: sys_get_temp_dir() . '/hw_local_' . getmypid();
putenv('HASHCOD_WORKSPACE_DIR=' . $base); @mkdir($base, 0700, true);

// --- pure functions (no sandbox needed)
$a = hwAccountDir('acct-A'); $b = hwAccountDir('acct-B'); $evil = hwAccountDir('../../etc');
check($a !== $b && str_starts_with(realpath($a), realpath($base) . '/') && str_starts_with(realpath($evil), realpath($base) . '/'), 'each account gets its own directory, and no id can escape the base directory');
check(!hwEnabled(), 'disabled by default (L8_HOSTED_WORKSPACE is not set)');
check(hwRun('', 'echo hi')['error'] === 'unauthenticated' && hwRun('x', '')['error'] === 'bad_command' && hwRun('x', str_repeat('a', 5000))['error'] === 'bad_command' && hwRun('x', "a\0b")['error'] === 'bad_command', 'rejects anonymous callers and invalid commands');
$sec = tempnam(sys_get_temp_dir(), 'sentinel'); $outside = sys_get_temp_dir() . '/hw_outside_' . getmypid(); mkdir($outside); file_put_contents("$outside/keep.txt", 'precious');
$wsLink = hwAccountDir('acct-link'); symlink($outside, "$wsLink/escape"); symlink('/etc/hostname', "$wsLink/file-link"); file_put_contents("$wsLink/real.txt", str_repeat('x', 1000));
$u = hwDiskUsage($wsLink); check($u['bytes'] === 1000, 'disk usage does not follow symlinks (counts 1000 bytes, not the link targets)');
hwWipe($wsLink);
check(is_file("$outside/keep.txt") && !file_exists("$wsLink/escape") && !is_link("$wsLink/escape") && !file_exists("$wsLink/real.txt"), 'wipe removes symlinks without touching what they point to');

$avail = hwAvailable();
if (!$avail['ok']) {
    echo "  [SKIP] real sandbox checks: bubblewrap unavailable here (" . $avail['reason'] . ")\n";
    echo "hosted workspace: $n checks OK (sandbox checks skipped)\n"; exit(0);
}
$sh = fn(string $acct, string $cmd, array $lim = []) => hwRun($acct, $cmd, $lim);

// --- basics
$r = $sh('A', 'echo hello-$((6*7)); echo oops >&2; exit 3');
check($r['exit_code'] === 3 && trim($r['stdout']) === 'hello-42' && trim($r['stderr']) === 'oops' && $r['ok'] === false, 'runs a real shell: stdout, stderr and exit code');
$r = $sh('A', 'echo persisted > note.txt; mkdir -p src && echo "print(1)" > src/a.py; ls'); check($r['ok'] && str_contains($r['stdout'], 'note.txt'), 'writes inside the workspace');
check(trim($sh('A', 'cat note.txt')['stdout']) === 'persisted', 'the workspace persists between commands');
check(trim($sh('B', 'ls -A | wc -l')['stdout']) === '0' && trim($sh('B', 'cat note.txt 2>&1 || true')['stdout']) !== 'persisted', 'another account sees an empty workspace (cannot read A\'s files)');

// --- isolation from the host
putenv('HASHCOD_SECRET_TEST=must-not-leak'); putenv('L8_VAULT_MASTER_KEY=must-not-leak');
$r = $sh('A', 'env; echo; id -u');
check(!str_contains($r['stdout'], 'must-not-leak') && !str_contains($r['stdout'], 'HASHCOD') && !str_contains($r['stdout'], 'L8_'), 'the sandbox environment contains no platform variables');
// Defense in depth: even if a caller handed the sandbox the FULL environment (secrets included), bwrap --clearenv removes it.
$leak = proc_open(hwSandboxArgv(hwAccountDir('A'), 'env', hwLimits()), [1 => ['pipe', 'w'], 2 => ['pipe', 'w']], $lp, null, null, ['bypass_shell' => true]);
$leakOut = stream_get_contents($lp[1]); proc_close($leak);
check($leakOut !== '' && !str_contains($leakOut, 'must-not-leak') && !str_contains($leakOut, 'HASHCOD_'), '--clearenv strips secrets even when the parent environment is inherited');
$r = $sh('A', 'ls ' . escapeshellarg($root) . ' 2>&1; ls /home 2>&1; ls ' . escapeshellarg($base) . ' 2>&1; cat /etc/shadow 2>&1; cat /proc/1/environ 2>&1 | head -c 100');
check(!str_contains($r['stdout'], 'hosted-workspace.php') && !str_contains($r['stdout'], 'data_storage') && !str_contains($r['stdout'], 'must-not-leak'), 'platform code, data_storage, other workspaces and host secrets are invisible');
check(trim($sh('A', 'ls /workspace/.. | head')['stdout']) !== '' && !str_contains($sh('A', 'ls -la / ')['stdout'], 'hw_test'), 'the base directory of all workspaces is not mounted');
$r = $sh('A', 'touch /usr/x /etc/x /bin/x 2>&1; echo done; ls /tmp; echo t > /tmp/file; ls /tmp');
check(str_contains($r['stdout'], 'done') && substr_count($r['stdout'], 'Read-only') + substr_count($r['stdout'], 'No such') + substr_count($r['stdout'], 'Permission denied') >= 2, 'the system is read-only');
check(trim($sh('A', 'ls /tmp | wc -l')['stdout']) === '0', '/tmp is private and does not persist');
check(str_contains($sh('A', 'ps aux 2>&1 | wc -l')['stdout'], '') && (int)trim($sh('A', 'ls /proc | grep -E "^[0-9]+$" | wc -l')['stdout']) <= 6, 'only the sandbox\'s own processes are visible');

// --- no network
$srv = stream_socket_server('tcp://127.0.0.1:0', $en, $es); $port = (int)explode(':', stream_socket_get_name($srv, false))[1];
$r = $sh('A', 'exec 3<>/dev/tcp/127.0.0.1/' . $port . ' 2>&1 && echo CONNECTED || echo BLOCKED');
check(str_contains($r['stdout'], 'BLOCKED') && !str_contains($r['stdout'], 'CONNECTED'), 'cannot reach a service listening on the host\'s loopback');
$r = $sh('A', 'timeout 3 bash -c "exec 3<>/dev/tcp/1.1.1.1/80" 2>&1 && echo CONNECTED || echo BLOCKED');
check(str_contains($r['stdout'], 'BLOCKED') && !str_contains($r['stdout'], 'CONNECTED') && str_contains($sh('A', 'cat /proc/net/dev')['stdout'], 'lo:') && !str_contains($sh('A', 'cat /proc/net/dev')['stdout'], 'eth'), 'cannot reach the internet (the only network interface is an empty loopback)');
fclose($srv);

// --- resource limits
$t = microtime(true); $r = $sh('A', 'while :; do :; done', ['timeout' => 2]);
check($r['ok'] === false && ($r['error'] ?? '') === 'limit_time' && microtime(true) - $t < 8, 'an infinite loop is stopped at the time limit');
$r = $sh('A', 'yes | head -c 5000000', ['output' => 20000]);
check(($r['error'] ?? '') === 'limit_output' && strlen($r['stdout']) <= 20000, 'a flood of output is cut');
$r = $sh('A', 'python3 -c "x = bytearray(2*1024*1024*1024)" 2>&1 || perl -e \'$x = "a" x (2*1024*1024*1024)\' 2>&1; echo status=$?', ['memory' => 268435456]);
check(!str_contains($r['stdout'], 'status=0'), 'a 2 GB allocation fails under the memory limit');
$r = $sh('A', 'n=0; for i in $(seq 1 300); do sleep 30 & n=$((n+1)); done 2>/dev/null; sleep 1; echo started=$(jobs -p | wc -l)', ['timeout' => 4, 'processes' => 40]);
// RLIMIT_NPROC counts every process of the same user, not only the sandbox's: when it fails, show what came back
// and how many processes this user already had, so a CI failure explains itself.
$userProcs = (int)trim((string)shell_exec('ps -u ' . (int)posix_geteuid() . ' -o pid= 2>/dev/null | wc -l'));
check($r['ok'] || ($r['error'] ?? '') === 'limit_time', 'a fork storm does not hang the host — got ' . json_encode(['ok' => $r['ok'] ?? null, 'error' => $r['error'] ?? null, 'exit' => $r['exit_code'] ?? null, 'stdout' => substr((string)($r['stdout'] ?? ''), 0, 200), 'stderr' => substr((string)($r['stderr'] ?? ''), 0, 300), 'userProcesses' => $userProcs]));
usleep(1500000); check((int)trim((string)shell_exec('pgrep -c -u 65534 sleep')) === 0, 'no process survives the sandbox (nothing left running after the run)');
$r = $sh('A', 'dd if=/dev/zero of=big bs=1M count=100 2>&1; echo rc=$?');
check(str_contains($r['stdout'], 'File size limit') || str_contains($r['stdout'], 'rc=1') || !is_file(hwAccountDir('A') . '/big') || filesize(hwAccountDir('A') . '/big') <= 16777216 + 1048576, 'a single file cannot exceed the file size limit');
hwReset('A');

// --- disk quota: stopped while it grows, trimmed back under the quota, and refused while over it
$q = ['disk_bytes' => 3 * 1048576, 'fsize' => 2 * 1048576, 'timeout' => 10];
$r = $sh('Q', 'for i in $(seq 1 60); do dd if=/dev/zero of=f$i bs=1M count=2 2>/dev/null; done; echo finished', $q);
check(($r['error'] ?? '') === 'limit_quota' && !str_contains($r['stdout'], 'finished'), 'a command that fills the disk quota is stopped');
$usage = hwDiskUsage(hwAccountDir('Q'), PHP_INT_MAX);
check($usage['bytes'] <= $q['disk_bytes'], 'what is stored never exceeds the quota (' . round($usage['bytes'] / 1048576, 1) . ' of 3 MiB; overshoot is trimmed away)');
check(($sh('Q', 'echo fits', $q)['ok']), 'after the trim the account can keep working');
file_put_contents(hwAccountDir('Q') . '/pushed-from-host.bin', str_repeat('x', 5 * 1048576));
check(($sh('Q', 'echo again', $q)['error'] ?? '') === 'quota_exceeded', 'while over quota new commands are refused');
check(hwReset('Q')['ok'] && ($sh('Q', 'echo again', $q)['ok']), 'reset frees the quota');
$many = $sh('Q', 'for i in $(seq 1 400); do : > e$i; done; echo made', ['disk_files' => 100, 'timeout' => 10]);
check(($many['error'] ?? '') === 'limit_quota' && hwDiskUsage(hwAccountDir('Q'), PHP_INT_MAX)['files'] <= 100 + 5, 'the file-count quota is enforced too');
hwReset('Q');

// --- one run per account at a time
$lockHeld = hwAcquire(realpath(hwAccountDir('L')));
check($lockHeld !== null && ($sh('L', 'echo x')['error'] ?? '') === 'busy' && hwReset('L')['error'] === 'busy', 'a second run (or reset) for the same account is refused while one is running');
hwRelease($lockHeld); check($sh('L', 'echo x')['ok'], 'and works again afterwards');
$slots = []; for ($i = 0; $i < HW_SLOTS; $i++) { $s = fopen($base . "/slot-$i.lock", 'c'); flock($s, LOCK_EX | LOCK_NB); $slots[] = $s; }
check(($sh('M', 'echo x')['error'] ?? '') === 'busy', 'when every sandbox slot of the instance is taken, new runs are refused');
hwRelease($slots);

// --- HTTP surface (handler contract)
$_SERVER['REQUEST_METHOD'] = 'GET';
ob_start(); $handled = hwHandleApi('/api/hashcod-workspace/status'); $body = ob_get_clean();
check($handled && json_decode($body, true)['error'] === 'disabled', 'the HTTP surface answers "disabled" unless L8_HOSTED_WORKSPACE=1');
putenv('L8_HOSTED_WORKSPACE=1');
ob_start(); hwHandleApi('/api/hashcod-workspace/status'); $body = ob_get_clean();
check(json_decode($body, true)['error'] === 'unauthenticated', 'without an authenticated session: 401');
$GLOBALS['HW_ACCOUNT_RESOLVER'] = fn() => 'acct-http';
ob_start(); hwHandleApi('/api/hashcod-workspace/status'); $st = json_decode(ob_get_clean(), true);
check($st['ok'] && $st['available'] === true && $st['limits']['network'] === false && $st['limits']['disk_bytes'] === HW_DISK_BYTES, 'status reports availability and limits');
$_SERVER['REQUEST_METHOD'] = 'POST'; $_SERVER['HTTP_ORIGIN'] = 'https://evil.example'; $_SERVER['CONTENT_TYPE'] = 'application/json';
ob_start(); hwHandleApi('/api/hashcod-workspace/run'); $r = json_decode(ob_get_clean(), true);
check(($r['error'] ?? '') === 'origin', 'a cross-origin POST is refused');
check(hwHandleApi('/api/other') === false, 'other routes are not handled');
echo "hosted workspace: $n checks OK\n";
@shell_exec('rm -rf ' . escapeshellarg($outside));
