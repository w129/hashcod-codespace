<?php
/**
 * Backend runtime primitives, adopted from Farm.js (https://github.com/farming-labs/farm.js, MIT) and re-implemented for this PHP backend:
 *
 *   1. after()   post-response work: run short, non-critical work once the client has its response   (Farm: @farm.js/core/after)
 *   2. health    /health/live, /health/ready, /health/startup with dependency checks                   (Farm: @farm.js/health)
 *   3. cron      /_cron/{task} scheduled maintenance, protected by a bearer secret, plus a CLI       (Farm: cron → ordinary GET routes)
 *
 * Nothing here weakens an existing control: the probes expose only ok/degraded/unavailable per check name, cron is closed unless
 * HASHCOD_CRON_SECRET is set, and post-response callbacks can only be registered by server code.
 */

/* ------------------------------------------------------------------ 1. after() */

/** @var callable[] $GLOBALS['HASHCOD_AFTER'] */
function hashcodAfter(callable $work): void {
    static $registered = false;
    $GLOBALS['HASHCOD_AFTER'][] = $work;
    if (!$registered) { $registered = true; register_shutdown_function('hashcodAfterRun'); }
}

/**
 * Sends the response now. Call it right after the last echo of an endpoint that scheduled after() work. With php-fpm the connection is
 * closed by fastcgi_finish_request(); with the built-in server the response must carry Content-Length (see hashcodJsonResponse), because
 * that is what lets the client stop waiting while the callbacks still run.
 */
function hashcodFinishResponse(): void {
    if (function_exists('fastcgi_finish_request')) { @fastcgi_finish_request(); return; }
    while (ob_get_level() > 0) @ob_end_flush();
    @flush();
}

function hashcodAfterRun(): void {
    $queue = $GLOBALS['HASHCOD_AFTER'] ?? [];
    $GLOBALS['HASHCOD_AFTER'] = [];
    if (!$queue) return;
    hashcodFinishResponse();
    ignore_user_abort(true);
    @set_time_limit(60);
    foreach ($queue as $work) {
        try { $work(); } catch (Throwable $e) { error_log('after(): ' . $e->getMessage()); }   // never lets follow-up work break a finished response
    }
}

/** JSON response with an exact Content-Length so the client can finish before after() callbacks run. */
function hashcodJsonResponse(array $payload, int $status = 200): void {
    $body = (string)json_encode($payload, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    http_response_code($status);
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store');
    header('Content-Length: ' . strlen($body));
    header('Connection: close');
    echo $body;
    if (!empty($GLOBALS['HASHCOD_AFTER'])) hashcodFinishResponse();
}

/* ------------------------------------------------------------------ 2. health */

/** Registered checks: name => ['check' => callable returning bool|string, 'required' => bool]. A string result is a short detail. */
function hashcodHealthChecks(): array {
    $dataDir = __DIR__ . '/data_storage';
    return [
        'storage' => ['required' => true, 'check' => function () use ($dataDir) {
            if (!is_dir($dataDir) && !@mkdir($dataDir, 0700, true)) return false;
            $probe = $dataDir . '/.health-' . getmypid();
            $ok = @file_put_contents($probe, '1') === 1; @unlink($probe);
            return $ok;
        }],
        'disk' => ['required' => true, 'check' => function () use ($dataDir) {
            $free = @disk_free_space(is_dir($dataDir) ? $dataDir : __DIR__);
            return $free === false || $free > 50 * 1024 * 1024;           // under 50 MB free: stop taking traffic before writes start failing
        }],
        'constancia-db' => ['required' => false, 'check' => function () {
            if (!extension_loaded('pdo_sqlite') || !function_exists('constanciaDb')) return true;
            return (int)constanciaDb()->query('SELECT 1')->fetchColumn() === 1;
        }],
        'crypto' => ['required' => true, 'check' => fn() => function_exists('sodium_crypto_sign_detached') && function_exists('openssl_encrypt')],
        'supabase' => ['required' => false, 'check' => function () {
            if (!function_exists('supabaseCircuitIsOpen')) return true;
            return !supabaseCircuitIsOpen();                                 // reads the circuit breaker: no network call from a probe
        }],
    ];
}

/** Runs the checks. Returns [status, results]: status is ok | degraded | unavailable. */
function hashcodHealthRun(array $checks): array {
    $results = []; $status = 'ok';
    foreach ($checks as $name => $def) {
        $t = microtime(true);
        try { $pass = ($def['check'])() !== false; } catch (Throwable $e) { $pass = false; error_log('health ' . $name . ': ' . $e->getMessage()); }
        $results[$name] = ['status' => $pass ? 'ok' : ($def['required'] ? 'unavailable' : 'degraded'), 'ms' => (int)round((microtime(true) - $t) * 1000)];
        if (!$pass) $status = $def['required'] ? 'unavailable' : ($status === 'unavailable' ? $status : 'degraded');
    }
    return [$status, $results];
}

/** GET|HEAD /health/live | /health/ready | /health/startup. Returns true when the request was answered. */
function hashcodHealthServe(string $uri): bool {
    if (!preg_match('#^/health/(live|ready|startup)$#', $uri, $m)) return false;
    $method = $_SERVER['REQUEST_METHOD'] ?? 'GET';
    header('Cache-Control: no-store');
    header('X-Content-Type-Options: nosniff');
    if ($method !== 'GET' && $method !== 'HEAD') { http_response_code(405); header('Allow: GET, HEAD'); return true; }
    $probe = $m[1];
    if ($probe === 'live') { [$status, $results] = ['ok', []]; }                // the process answers HTTP: no dependency is touched
    else {
        [$status, $results] = hashcodHealthRun(hashcodHealthChecks());
        if ($probe === 'startup') {                                              // startup latches: once it passed in this process it stays ok
            static $started = false;
            if ($status !== 'unavailable') $started = true;
            if ($started) $status = $status === 'unavailable' ? 'ok' : $status;
        }
    }
    $code = $status === 'unavailable' ? 503 : 200;
    http_response_code($code);
    header('Content-Type: application/json; charset=utf-8');
    if ($method === 'GET') echo json_encode(['status' => $status, 'probe' => $probe, 'checks' => $results], JSON_UNESCAPED_SLASHES);
    return true;
}

/* ------------------------------------------------------------------ 3. cron */

/** name => callable returning a short result array. Tasks must be idempotent and finish well under a minute. */
function hashcodCronTasks(): array {
    return [
        'constancia-mirror' => function () {                                     // flush queued off-container copies of certificates
            require_once __DIR__ . '/constancia-lib.php';
            $pdo = constanciaDb();
            $pending = constanciaPendingList();
            if (!$pending) return ['pending' => 0];
            $ok = constanciaMirrorCertificate($pdo, $pending[0]);
            return ['pending' => count(constanciaPendingList()), 'flushed' => $ok];
        },
        'diagram-cleanup' => function () {                                       // expired previews and finished generation jobs
            require_once __DIR__ . '/diagram-design.php';
            ddCleanup();
            return ['done' => true];
        },
    ];
}

function hashcodCronSecret(): string {
    $v = function_exists('secretGet') ? (string)secretGet('HASHCOD_CRON_SECRET', '') : '';
    if ($v === '') { $e = getenv('HASHCOD_CRON_SECRET'); $v = is_string($e) ? $e : ''; }
    return trim($v);
}

/** GET|POST /_cron/{task} with `Authorization: Bearer <HASHCOD_CRON_SECRET>`. Closed (404) when no secret is configured. */
function hashcodCronServe(string $uri): bool {
    if (strpos($uri, '/_cron/') !== 0) return false;
    $secret = hashcodCronSecret();
    $task = substr($uri, 7);
    $given = (string)preg_replace('/^Bearer\s+/i', '', (string)($_SERVER['HTTP_AUTHORIZATION'] ?? ''));
    $tasks = hashcodCronTasks();
    if (strlen($secret) < 24 || !preg_match('/^[a-z0-9-]{1,40}$/', $task)) { hashcodJsonResponse(['ok' => false, 'error' => 'Not found'], 404); return true; }
    if ($given === '' || !hash_equals($secret, $given)) { hashcodJsonResponse(['ok' => false, 'error' => 'Unauthorized'], 401); return true; }
    $method = $_SERVER['REQUEST_METHOD'] ?? 'GET';
    if ($method !== 'GET' && $method !== 'POST') { header('Allow: GET, POST'); hashcodJsonResponse(['ok' => false, 'error' => 'Method not allowed'], 405); return true; }
    if (!isset($tasks[$task])) { hashcodJsonResponse(['ok' => false, 'error' => 'Unknown task', 'tasks' => array_keys($tasks)], 404); return true; }
    try { $result = $tasks[$task](); }
    catch (Throwable $e) { error_log('cron ' . $task . ': ' . $e->getMessage()); hashcodJsonResponse(['ok' => false, 'task' => $task, 'error' => 'Task failed'], 500); return true; }
    hashcodJsonResponse(['ok' => true, 'task' => $task, 'result' => $result]);
    return true;
}
