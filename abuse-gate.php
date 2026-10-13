<?php
/**
 * Entry gate: decides, for every visitor, "leave the IP in" or "take the IP out" (and a middle "verify") from how that IP has behaved.
 *
 * The platform has no accounts at the entry: a visitor is only their IP. So the gate keeps a short-term history per IP (counters in the
 * shared cache: Redis when configured, so every instance sees the same history), applies the rules in config/abuse-gate-rules.json
 * (each rule adds or subtracts points) and turns the total into an action:  allow < challenge < block  (thresholds in that file).
 *
 *   L8_ABUSE_GATE = observe (default) | enforce | off
 *     observe : decisions are computed and logged ("what I would have done"), nothing changes for the visitor
 *     enforce : block -> the IP is banned for a time that grows with the score; challenge -> a tighter rate limit with a verification response
 *
 * Privacy: history and decision logs hold a keyed hash of the IP (HMAC), never the address. The only raw-IP record is the temporary ban
 * the platform already keeps. Decision logs are purged after retention_days. Loopback / private addresses are never judged (they include the
 * platform's own proxy). A failure inside the gate never blocks a visitor (fail-open).
 */
require_once __DIR__ . '/cache.php';

const GATE_RULES_FILE = __DIR__ . '/config/abuse-gate-rules.json';

function gateMode(): string {
    $m = strtolower((string)getenv('L8_ABUSE_GATE'));
    return in_array($m, ['off', 'observe', 'enforce'], true) ? $m : 'observe';
}

/** Built-in rules: used if the file is missing or invalid (never an empty rule set). */
function gateDefaultRules(): array {
    return ['version' => 0, 'thresholds' => ['challenge' => 40, 'block' => 85], 'ban_seconds' => [['min' => 85, 'seconds' => 900], ['min' => 120, 'seconds' => 7200], ['min' => 180, 'seconds' => 86400]], 'retention_days' => 30,
        'rules' => [['id' => 'honeypot', 'type' => 'count', 'label' => 'Tocó una trampa', 'kind' => 'honeypot', 'window' => 86400, 'tiers' => [['min' => 1, 'points' => 100]]],
            ['id' => 'local_heuristic', 'type' => 'heuristic', 'label' => 'Firma de herramienta de ataque', 'min_score' => 40, 'factor' => 0.8]]];
}

function gateValidRules($r): bool {
    if (!is_array($r) || !isset($r['thresholds']['challenge'], $r['thresholds']['block'], $r['rules']) || !is_array($r['rules'])) return false;
    if (!is_numeric($r['thresholds']['challenge']) || !is_numeric($r['thresholds']['block']) || $r['thresholds']['challenge'] >= $r['thresholds']['block']) return false;
    foreach ($r['rules'] as $rule) {
        if (!is_array($rule) || !preg_match('/^[a-z0-9_]{1,40}$/', (string)($rule['id'] ?? '')) || !in_array($rule['type'] ?? '', ['count', 'ratio', 'distinct_paths', 'heuristic', 'verified_human', 'clean_history', 'shared_network', 'neural'], true)) return false;
        if ($rule['type'] === 'neural' && (!isset($rule['model'], $rule['min_prob'], $rule['max_points']) || !is_string($rule['model']) || !preg_match('#^config/[A-Za-z0-9_.-]+\.json$#', $rule['model'])
            || !is_numeric($rule['min_prob']) || $rule['min_prob'] <= 0 || $rule['min_prob'] >= 1 || !is_int($rule['max_points']) || $rule['max_points'] < 0
            || $rule['max_points'] >= $r['thresholds']['block'])) return false;   // the net can never reach the block threshold on its own
        foreach ($rule['cobit'] ?? [] as $c) if (!is_string($c) || !preg_match('/^(PO|AI|DS|ME)\d{1,2}$/', $c)) return false;
        foreach ($rule['tiers'] ?? [] as $t) if (!isset($t['min'], $t['points']) || !is_numeric($t['min']) || !is_numeric($t['points'])) return false;
    }
    return true;
}

function gateRules(?string $file = null): array {
    static $cache = []; $file = $file ?? GATE_RULES_FILE;
    $mtime = (int)@filemtime($file);
    if (isset($cache[$file]) && $cache[$file][0] === $mtime && time() - $cache[$file][2] < 60) return $cache[$file][1];
    $rules = null;
    if ($mtime > 0) {
        $decoded = json_decode((string)@file_get_contents($file), true);
        if (gateValidRules($decoded)) $rules = $decoded; else error_log('abuse gate: invalid rules file, using the built-in rules');
    }
    $rules = $rules ?? gateDefaultRules();
    $cache[$file] = [$mtime, $rules, time()];
    return $rules;
}

function gateKey(): string {
    static $key = null;
    if ($key !== null) return $key;
    foreach (['L8_ABUSE_GATE_KEY', 'L8_VAULT_MASTER_KEY'] as $name) {
        $v = function_exists('secretGet') ? (string)secretGet($name, '') : (string)getenv($name);
        if ($v !== '') return $key = hash('sha256', 'abuse-gate|' . $v, true);
    }
    // Several replicas share history only if they hash IPs with the same key: derive it from the shared-state credential (secret, identical on every replica)
    // instead of a per-instance generated file.
    if (function_exists('sharedStateConfigured') && sharedStateConfigured()) return $key = hash('sha256', 'abuse-gate-shared|' . sharedStateUrl(), true);
    $dir = __DIR__ . '/data_storage/security'; if (!is_dir($dir)) @mkdir($dir, 0700, true);
    $file = $dir . '/gate.key';
    if (!is_file($file)) @file_put_contents($file, bin2hex(random_bytes(32)), LOCK_EX);
    @chmod($file, 0600);
    return $key = hash('sha256', 'abuse-gate|' . (string)@file_get_contents($file), true);
}

/** Keyed hash of an IP: stable (so history works) but not reversible without the key. */
/** Visitor identity: the address, except IPv6 where the whole /64 is one visitor (a host owns the whole /64, so rotating inside it must not reset its history). */
function gateIdentity(string $ip): string {
    $ip = strtolower(trim($ip));
    if (strpos($ip, ':') === false || !filter_var($ip, FILTER_VALIDATE_IP, FILTER_FLAG_IPV6)) return $ip;
    $bin = @inet_pton($ip);
    if ($bin === false) return $ip;
    if (strncmp($bin, "\0\0\0\0\0\0\0\0\0\0\xff\xff", 12) === 0) return inet_ntop(substr($bin, 12));   // IPv4-mapped
    return bin2hex(substr($bin, 0, 8)) . '/64';
}
function gateHash(string $ip): string { return substr(hash_hmac('sha256', gateIdentity($ip), gateKey()), 0, 24); }

function gateIsPrivateIp(string $ip): bool {
    $ip = trim($ip);
    return $ip === '' || !filter_var($ip, FILTER_VALIDATE_IP) || !filter_var($ip, FILTER_VALIDATE_IP, FILTER_FLAG_NO_PRIV_RANGE | FILTER_FLAG_NO_RES_RANGE);
}

/* ------------------------------------------------------------ history (counters) ------------------------------------------------------------ */

/** kind => [windows] actually used by the active rules, so each event only bumps what the rules read. */
function gateWindowsByKind(array $rules): array {
    $map = [];
    foreach ($rules['rules'] as $r) {
        if ($r['type'] === 'count') $map[$r['kind']][] = (int)$r['window'];
        if ($r['type'] === 'ratio') { $map[$r['numerator']][] = (int)$r['window']; $map[$r['denominator']][] = (int)$r['window']; }
    }
    foreach ($map as $k => $w) $map[$k] = array_values(array_unique($w));
    return $map;
}

function gateBump(string $kind, string $hash, ?array $rules = null): void {
    $rules = $rules ?? gateRules();
    foreach ((gateWindowsByKind($rules)[$kind] ?? []) as $w) l8CacheInc("g:$kind:$hash:$w:" . intdiv(time(), $w), 1, $w * 2 + 5);
}

/** Events in the last $w seconds (current bucket + the previous one weighted by how much of it still counts). */
function gateCount(string $kind, string $hash, int $w): float {
    $now = time(); $b = intdiv($now, $w);
    $cur = (int)(l8CacheGet("g:$kind:$hash:$w:$b") ?? 0);
    $prev = (int)(l8CacheGet("g:$kind:$hash:$w:" . ($b - 1)) ?? 0);
    return $cur + $prev * (1 - (($now % $w) / $w));
}

/** Daily operational counters (evaluations, actions, overrides, internal errors): the gate's own monitoring. */
function gateMetric(string $name, int $step = 1): void {
    try { l8CacheInc('g:m:' . $name . ':' . gmdate('Ymd'), $step, 40 * 86400); } catch (Throwable $e) { /* monitoring never affects a request */ }
}
function gateMetrics(int $days = 7): array {
    $out = [];
    foreach (['evaluated', 'allow', 'challenge', 'block', 'override_allow', 'override_unban', 'errors'] as $m)
        for ($i = 0; $i < $days; $i++) $out[gmdate('Ymd', time() - $i * 86400)][$m] = (int)(l8CacheGet('g:m:' . $m . ':' . gmdate('Ymd', time() - $i * 86400)) ?? 0);
    return $out;
}

/** Distinct User-Agents seen from one visitor in the window (a shared network, like NAT, shows many; one attack tool shows few). */
function gateNoteUa(string $hash, ?string $ua, int $w = 600): void {
    if ($ua === null || $ua === '') return;
    $key = "g:ua:$hash:$w:" . intdiv(time(), $w);
    $list = l8CacheGet($key); $list = is_array($list) ? $list : [];
    $p = substr(hash('crc32b', $ua), 0, 8);
    if (!in_array($p, $list, true) && count($list) < 30) { $list[] = $p; l8CacheSet($key, $list, $w * 2 + 5); }
}
function gateDistinctUas(string $hash, int $w = 600): int {
    $b = intdiv(time(), $w); $all = [];
    foreach ([$b, $b - 1] as $bucket) { $l = l8CacheGet("g:ua:$hash:$w:$bucket"); if (is_array($l)) foreach ($l as $p) $all[$p] = true; }
    return count($all);
}

function gateNotePath(string $hash, string $path, int $w = 600): void {
    $key = "g:paths:$hash:$w:" . intdiv(time(), $w);
    $list = l8CacheGet($key); $list = is_array($list) ? $list : [];
    $p = substr(hash('crc32b', $path), 0, 8);
    if (!in_array($p, $list, true) && count($list) < 60) { $list[] = $p; l8CacheSet($key, $list, $w * 2 + 5); }
}

function gateDistinctPaths(string $hash, int $w): int {
    $b = intdiv(time(), $w); $all = [];
    foreach ([$b, $b - 1] as $bucket) { $l = l8CacheGet("g:paths:$hash:$w:$bucket"); if (is_array($l)) foreach ($l as $p) $all[$p] = true; }
    return count($all);
}

/** Records one event for an IP. Kinds used by the rules: hit, api, page, notfound, rate_limited, entry_fail, honeypot. Never throws. */
function gateRecord(string $kind, ?string $ip = null, ?string $detail = null): void {
    try {
        if (gateMode() === 'off') return;
        $ip = $ip ?? (function_exists('securityClientIp') ? securityClientIp() : '');
        if (gateIsPrivateIp($ip)) return;
        $h = gateHash($ip);
        gateBump($kind, $h);
        if ($kind === 'honeypot') l8CacheDel("g:dec:$h");   // a hard signal is judged on the very next request, not after the 10 s decision cache
        if ($kind === 'notfound' && $detail !== null) gateNotePath($h, $detail);
        if (in_array($kind, ['notfound', 'rate_limited', 'entry_fail', 'honeypot'], true)) l8CacheSet("g:bad:$h", 1, 7 * 86400);   // an incident breaks the "clean history" streak
    } catch (Throwable $e) { error_log('abuse gate record: ' . $e->getMessage()); }
}

function gateTouchDay(string $hash): void {
    $key = 'g:day:' . $hash . ':' . gmdate('Ymd');
    if (l8CacheGet($key) === null) l8CacheSet($key, 1, 40 * 86400);
}
function gateCleanDays(string $hash): int {
    $n = 0; for ($i = 1; $i <= 7; $i++) if (l8CacheGet('g:day:' . $hash . ':' . gmdate('Ymd', time() - $i * 86400)) !== null) $n++;
    return $n;
}

/* --------------------------------------------------------------- the law --------------------------------------------------------------- */

function gateTierPoints(array $tiers, float $value): int {
    $points = 0; $best = -1;
    foreach ($tiers as $t) if ($value >= $t['min'] && $t['min'] > $best) { $best = $t['min']; $points = (int)$t['points']; }
    return $points;
}

/** @return array{score:int,action:string,reasons:array,ttl:int,at:int} Pure given the history; reads counters, writes nothing. */
function gateEvaluate(string $ip, ?string $ua = null, ?array $rules = null, array $env = []): array {
    $rules = $rules ?? gateRules();
    $h = gateHash($ip);
    $allow = l8CacheGet('g:allow:' . $h);
    if (is_array($allow) && (int)($allow['until'] ?? 0) > time()) return ['score' => 0, 'action' => 'allow', 'ttl' => 0, 'at' => time(), 'reasons' => [['id' => 'allowlist', 'label' => 'IP en la lista de permitidas', 'points' => 0, 'value' => 'allowlist']]];
    $score = 0; $reasons = [];
    $add = function (array $rule, int $points, $value) use (&$score, &$reasons) { if ($points !== 0) { $score += $points; $reasons[] = ['id' => $rule['id'], 'label' => (string)($rule['label'] ?? $rule['id']), 'points' => $points, 'value' => $value, 'cobit' => (array)($rule['cobit'] ?? [])]; } };
    foreach ($rules['rules'] as $rule) {
        switch ($rule['type']) {
            case 'count': $v = gateCount($rule['kind'], $h, (int)$rule['window']); $add($rule, gateTierPoints($rule['tiers'], $v), round($v, 1)); break;
            case 'ratio':
                $num = gateCount($rule['numerator'], $h, (int)$rule['window']); $den = gateCount($rule['denominator'], $h, (int)$rule['window']);
                if ($num >= $rule['min_numerator'] && $den <= $num * $rule['max_ratio_denominator']) $add($rule, (int)$rule['points'], ['api' => round($num), 'pages' => round($den)]);
                break;
            case 'distinct_paths': $v = gateDistinctPaths($h, (int)$rule['window']); $add($rule, gateTierPoints($rule['tiers'], $v), $v); break;
            case 'heuristic':
                if (function_exists('threatIntelLocalHeuristicScore') && !(function_exists('securityIpIsBanned') && securityIpIsBanned($ip))) {
                    $t = threatIntelLocalHeuristicScore($ip, $ua);
                    if (($t['score'] ?? 0) >= ($rule['min_score'] ?? 40)) $add($rule, (int)round($t['score'] * ($rule['factor'] ?? 0.8)), implode(',', array_slice((array)($t['flags'] ?? []), 0, 3)));
                }
                break;
            case 'verified_human':
                $tok = (string)($env['clearance'] ?? ($_COOKIE['cf_clearance'] ?? ($_SERVER['HTTP_X_CF_CLEARANCE_TOKEN'] ?? '')));
                if ($tok !== '' && function_exists('cfValidateClearanceToken') && cfValidateClearanceToken($tok, $ip)) $add($rule, (int)$rule['points'], 'turnstile');
                break;
            case 'shared_network':   // many different browsers behind one IP = NAT/CGNAT/office: lower the score, unless a hard signal exists
                $hard = array_intersect(array_column($reasons, 'id'), (array)($rule['unless'] ?? []));
                if (!$hard && ($u = gateDistinctUas($h)) >= ($rule['min_user_agents'] ?? 4)) $add($rule, (int)$rule['points'], $u . ' user-agents');
                break;
            case 'neural':   // learned signal over the same counters; shadow = computed and logged only. Never subtracts, capped below the block threshold.
                require_once __DIR__ . '/abuse-gate-nn.php';
                $model = nnLoadModel(__DIR__ . '/' . $rule['model']);
                if ($model === null) break;
                $x = nnFeatures(nnCountsFromCache($h)); $pr = nnForward($model, $x);
                $shadow = !array_key_exists('shadow', $rule) || $rule['shadow'] !== false;
                $pts = $shadow ? 0 : nnPoints($pr, (float)$rule['min_prob'], (int)$rule['max_points']);
                $score += $pts;
                $reasons[] = ['id' => $rule['id'], 'label' => (string)($rule['label'] ?? $rule['id']), 'points' => $pts, 'value' => ['p' => round($pr, 4), 'shadow' => $shadow, 'x' => array_map(fn($v) => round($v, 4), $x)], 'cobit' => (array)($rule['cobit'] ?? [])];
                break;
            case 'clean_history':
                if (l8CacheGet("g:bad:$h") === null && ($d = gateCleanDays($h)) >= ($rule['min_days'] ?? 3)) $add($rule, (int)$rule['points'], $d);
                break;
        }
    }
    $score = max(0, $score);
    $action = $score >= $rules['thresholds']['block'] ? 'block' : ($score >= $rules['thresholds']['challenge'] ? 'challenge' : 'allow');
    $ttl = 0;
    if ($action === 'block') { $ttl = 900; foreach ($rules['ban_seconds'] ?? [] as $b) if ($score >= $b['min'] && $b['seconds'] > $ttl) $ttl = (int)$b['seconds']; }
    return ['score' => $score, 'action' => $action, 'ttl' => $ttl, 'at' => time(), 'reasons' => $reasons];
}

/**
 * The entry hook: record this request and return the decision for this IP (re-evaluated at most every 10 s per IP).
 * @return array|null null when the gate is off, the IP is private/loopback, or anything went wrong (fail-open)
 */
function gateEnter(string $ip, string $uri, string $mode = 'web', ?string $ua = null): ?array {
    try {
        $gm = gateMode();
        if ($gm === 'off' || gateIsPrivateIp($ip)) return null;
        $h = gateHash($ip);
        gateBump('hit', $h); gateBump($mode === 'api' ? 'api' : 'page', $h); gateNoteUa($h, $ua);
        $dec = l8CacheGet("g:dec:$h");
        if (!is_array($dec)) {
            gateTouchDay($h);
            $dec = gateEvaluate($ip, $ua);
            gateMetric('evaluated'); gateMetric($dec['action']);
            l8CacheSet("g:dec:$h", $dec, 10);
            if ($dec['action'] === 'allow' && in_array('neural_score', array_column($dec['reasons'], 'id'), true) && random_int(1, 200) === 1) gateLog($h, $dec, $gm, $mode);   // a sample of normal traffic, so retraining has negatives
            if ($dec['action'] !== 'allow') {
                l8CacheSet("g:bad:$h", 1, 7 * 86400);
                if (l8CacheGet("g:logged:$h") !== $dec['action']) { l8CacheSet("g:logged:$h", $dec['action'], 60); gateLog($h, $dec, $gm, $mode); }
            }
        }
        $dec['mode'] = $gm; $dec['enforce'] = $gm === 'enforce';
        return $dec;
    } catch (Throwable $e) { error_log('abuse gate: ' . $e->getMessage()); gateMetric('errors'); return null; }
}

/** Applies a block decision (a ban whose length grows with the score). */
function gateApplyBlock(string $ip, array $dec): void {
    if (function_exists('securityIpBan')) securityIpBan(max(60, (int)$dec['ttl']), 'gate:' . implode('+', array_slice(array_column($dec['reasons'], 'id'), 0, 3)), $ip);
}

/* ------------------------------------------------------- decision log (explainable) ------------------------------------------------------- */

function gateLogFile(): string { $d = __DIR__ . '/data_storage/security/gate'; if (!is_dir($d)) @mkdir($d, 0700, true); return $d . '/decisions.jsonl'; }

function gatePdo(): ?PDO {
    if (!function_exists('sharedKvEnabled') || !sharedKvEnabled()) return null;
    $pdo = sharedKvPdo();
    if ($pdo->query("SELECT to_regclass('schema_meta')")->fetchColumn() !== null && $pdo->query("SELECT v FROM schema_meta WHERE k='gate'")->fetchColumn() === '1') return $pdo;
    $pdo->exec('SELECT pg_advisory_lock(727004)');
    try {
        $pdo->exec('CREATE TABLE IF NOT EXISTS schema_meta (k TEXT PRIMARY KEY, v TEXT NOT NULL)');
        if ($pdo->query("SELECT v FROM schema_meta WHERE k='gate'")->fetchColumn() !== '1') {
            $pdo->exec('CREATE TABLE IF NOT EXISTS gate_decisions (id BIGSERIAL PRIMARY KEY, at BIGINT NOT NULL, ip_hash TEXT NOT NULL, action TEXT NOT NULL, score INTEGER NOT NULL, mode TEXT NOT NULL, kind TEXT NOT NULL, reasons TEXT NOT NULL);
                CREATE INDEX IF NOT EXISTS gate_decisions_at ON gate_decisions (at)');
            $pdo->exec("INSERT INTO schema_meta (k, v) VALUES ('gate', '1') ON CONFLICT (k) DO UPDATE SET v = excluded.v");
        }
    } finally { $pdo->exec('SELECT pg_advisory_unlock(727004)'); }
    return $pdo;
}

function gateLog(string $hash, array $dec, string $mode, string $kind): void {
    try {
        $row = ['at' => time(), 'ip_hash' => $hash, 'action' => $dec['action'], 'score' => $dec['score'], 'mode' => $mode, 'kind' => $kind, 'reasons' => $dec['reasons']];
        $pdo = null; try { $pdo = gatePdo(); } catch (Throwable $e) { error_log('abuse gate log (pg): ' . $e->getMessage()); }
        if ($pdo) { $pdo->prepare('INSERT INTO gate_decisions (at, ip_hash, action, score, mode, kind, reasons) VALUES (?,?,?,?,?,?,?)')->execute([$row['at'], $hash, $row['action'], $row['score'], $mode, $kind, json_encode($row['reasons'], JSON_UNESCAPED_UNICODE)]); }
        else {
            $f = gateLogFile();
            if (is_file($f) && filesize($f) > 5 * 1048576) @rename($f, $f . '.1');
            @file_put_contents($f, json_encode($row, JSON_UNESCAPED_UNICODE) . "\n", FILE_APPEND | LOCK_EX); @chmod($f, 0600);
        }
        if (random_int(1, 200) === 1) gatePurge();
    } catch (Throwable $e) { error_log('abuse gate log: ' . $e->getMessage()); }
}

/** Deletes decision logs older than retention_days. @return int rows/lines removed */
function gatePurge(?array $rules = null): int {
    $cut = time() - (int)(($rules ?? gateRules())['retention_days'] ?? 30) * 86400; $n = 0;
    try { if ($pdo = gatePdo()) { $st = $pdo->prepare('DELETE FROM gate_decisions WHERE at < ?'); $st->execute([$cut]); $n += $st->rowCount(); } } catch (Throwable $e) { error_log('abuse gate purge: ' . $e->getMessage()); }
    foreach ([gateLogFile(), gateLogFile() . '.1'] as $f) {
        if (!is_file($f)) continue;
        $keep = []; foreach (file($f, FILE_IGNORE_NEW_LINES | FILE_SKIP_EMPTY_LINES) ?: [] as $line) { $r = json_decode($line, true); if (is_array($r) && ($r['at'] ?? 0) >= $cut) $keep[] = $line; else $n++; }
        @file_put_contents($f, $keep ? implode("\n", $keep) . "\n" : '', LOCK_EX);
    }
    return $n;
}

/** @return array[] newest first */
function gateRecentDecisions(int $limit = 50, int $sinceSeconds = 86400): array {
    $since = time() - $sinceSeconds; $limit = max(1, min(1000, $limit));
    try {
        if ($pdo = gatePdo()) {
            $st = $pdo->prepare('SELECT at, ip_hash, action, score, mode, kind, reasons FROM gate_decisions WHERE at >= ? ORDER BY id DESC LIMIT ' . $limit); $st->execute([$since]);
            return array_map(fn($r) => ['reasons' => json_decode($r['reasons'], true)] + $r, $st->fetchAll());
        }
    } catch (Throwable $e) { error_log('abuse gate report: ' . $e->getMessage()); }
    $rows = [];
    foreach (array_reverse(is_file(gateLogFile()) ? (file(gateLogFile(), FILE_IGNORE_NEW_LINES | FILE_SKIP_EMPTY_LINES) ?: []) : []) as $line) {
        $r = json_decode($line, true); if (is_array($r) && $r['at'] >= $since) $rows[] = $r; if (count($rows) >= $limit) break;
    }
    return $rows;
}

/* ------------------------------------------------------------- admin: leave / take out an IP ------------------------------------------------------------- */

function gateAllow(string $ip, int $seconds = 86400, string $by = 'admin'): void {
    gateMetric('override_allow');
    l8CacheSet('g:allow:' . gateHash($ip), ['until' => time() + max(60, min(30 * 86400, $seconds)), 'by' => substr($by, 0, 40)], max(60, min(30 * 86400, $seconds)));
    l8CacheDel('g:dec:' . gateHash($ip));
}
function gateUnban(string $ip): void {   // "leave the IP": lifts the ban and forgets the recent history that caused it
    $h = gateHash($ip); gateMetric('override_unban');
    if (function_exists('securityIpBanPath')) { @unlink(securityIpBanPath($ip)); }
    if (function_exists('sharedStateConfigured') && sharedStateConfigured()) sharedStateDel('ban', $ip);
    foreach (['g:dec:', 'g:logged:', 'g:bad:'] as $p) l8CacheDel($p . $h);
    foreach (gateWindowsByKind(gateRules()) as $kind => $ws) foreach ($ws as $w) foreach ([0, 1] as $back) l8CacheDel("g:$kind:$h:$w:" . (intdiv(time(), $w) - $back));
    foreach ([600] as $w) foreach ([0, 1] as $back) l8CacheDel("g:paths:$h:$w:" . (intdiv(time(), $w) - $back));
}

/** Distribution of observed decisions + a recommendation on whether the thresholds look safe to enforce. Reads the decision log and the daily counters. */
function gateCalibrate(int $days = 7): array {
    $rows = gateRecentDecisions(1000, $days * 86400); $m = gateMetrics($days);
    $eval = array_sum(array_column($m, 'evaluated')); $by = ['allow' => 0, 'challenge' => 0, 'block' => 0]; $reasons = []; $scores = [];
    foreach ($rows as $r) { $by[$r['action']] = ($by[$r['action']] ?? 0) + 1; $scores[] = (int)$r['score']; foreach ((array)($r['reasons'] ?? []) as $x) $reasons[$x['id']] = ($reasons[$x['id']] ?? 0) + 1; }
    sort($scores); arsort($reasons);
    $overrides = array_sum(array_column($m, 'override_allow')) + array_sum(array_column($m, 'override_unban'));
    $flagged = $by['challenge'] + $by['block']; $rate = $eval > 0 ? $flagged / $eval : 0.0;
    $advice = $eval < 1000 ? 'Pocos datos (' . $eval . ' evaluaciones): seguir en observe.'
        : ($overrides > 0 && $flagged > 0 && $overrides / $flagged > 0.1 ? 'Más del 10% de lo marcado fue revertido a mano: subir umbrales o suavizar reglas antes de enforce.'
        : ($rate > 0.02 ? 'Se marca más del 2% del tráfico evaluado: revisar las reglas dominantes antes de enforce.' : 'Tasa de marcado y reversiones bajas: razonable pasar a enforce y vigilar overrides.'));
    return ['days' => $days, 'evaluated' => $eval, 'flag_rate' => round($rate, 4), 'by_action' => $by, 'overrides' => $overrides, 'top_rules' => array_slice($reasons, 0, 5, true),
        'p50' => $scores ? $scores[intdiv(count($scores), 2)] : 0, 'p95' => $scores ? $scores[(int)floor((count($scores) - 1) * 0.95)] : 0, 'advice' => $advice];
}

/**
 * Is it reasonable to move from observe to enforce? Pure verdict from observed data; it never changes the mode (that stays a human decision).
 * Criteria: >= 7 days with traffic evaluated in the last 14, >= 1000 evaluations, flagged <= 2%, manual reversals <= 10% of flagged, internal errors <= 0.1%.
 */
function gatePromoteCheck(?array $metrics = null, ?array $calibration = null): array {
    $metrics = $metrics ?? gateMetrics(14); $cal = $calibration ?? gateCalibrate(14);
    $daysWithData = count(array_filter($metrics, fn($d) => ($d['evaluated'] ?? 0) > 0));
    $eval = array_sum(array_column($metrics, 'evaluated')); $errors = array_sum(array_column($metrics, 'errors'));
    $flagged = ($cal['by_action']['challenge'] ?? 0) + ($cal['by_action']['block'] ?? 0);
    $checks = [
        'dias_con_trafico>=7' => [$daysWithData >= 7, $daysWithData],
        'evaluaciones>=1000' => [$eval >= 1000, $eval],
        'marcado<=2%' => [$eval > 0 && $cal['flag_rate'] <= 0.02, round($cal['flag_rate'] * 100, 2) . '%'],
        'reversiones<=10%_de_lo_marcado' => [$flagged === 0 || ($cal['overrides'] / $flagged) <= 0.10, $cal['overrides'] . '/' . $flagged],
        'errores_internos<=0.1%' => [$eval > 0 && $errors / $eval <= 0.001, $errors],
    ];
    $ready = !in_array(false, array_column($checks, 0), true);
    return ['ready' => $ready, 'mode' => gateMode(), 'checks' => array_map(fn($c) => ['ok' => $c[0], 'value' => $c[1]], $checks),
        'verdict' => $ready ? 'Cumple los criterios: puedes pasar a enforce (L8_ABUSE_GATE=enforce) y vigilar metrics 48 h.' : 'No cumple todos los criterios: seguir en observe.'];
}
