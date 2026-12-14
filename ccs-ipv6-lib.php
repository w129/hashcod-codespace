<?php
declare(strict_types=1);
/**
 * Terminal CCS en el admin y páginas IPv6 en el dominio (docs/CCS_IPV6_ADMIN.md).
 * El programa es tools/ccs/#!prcom.py. En el admin no abre un socket: publica la página en /ipv6/{dirección}.
 */

function ccsRoot(): string {
    $env = getenv('CCS_IPV6_ROOT');
    $dir = (is_string($env) && str_starts_with($env, '/') && !str_contains($env, '..'))
        ? $env
        : __DIR__ . '/data_storage/ccs-ipv6';
    if (!is_dir($dir) && !mkdir($dir, 0700, true) && !is_dir($dir)) {
        throw new RuntimeException('No se pudo crear el almacén de CCS.');
    }
    return $dir;
}

function ccsPublicBase(): string {
    $host = strtolower((string)($_SERVER['HTTP_HOST'] ?? 'hashcodcodespace.dev'));
    $host = preg_replace('/:\d+$/', '', $host) ?? '';
    if (preg_match('/^[a-z0-9.-]+$/', $host) !== 1) $host = 'hashcodcodespace.dev';
    $https = (($_SERVER['HTTP_X_FORWARDED_PROTO'] ?? '') === 'https')
        || (!empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off')
        || $host === 'hashcodcodespace.dev'
        || $host === 'www.hashcodcodespace.dev';
    return ($https ? 'https' : 'http') . '://' . $host . '/ipv6';
}

function ccsNormalizeIpv6(string $addr): ?string {
    $addr = strtolower(trim($addr));
    if (filter_var($addr, FILTER_VALIDATE_IP, FILTER_FLAG_IPV6) === false) return null;
    $bin = @inet_pton($addr);
    if ($bin === false) return null;
    $text = @inet_ntop($bin);
    return is_string($text) && $text !== '' ? strtolower($text) : null;
}

/** @return list<array<string,mixed>> */
function ccsIndex(): array {
    $file = ccsRoot() . '/pages/index.json';
    if (!is_file($file)) return [];
    $data = json_decode((string)file_get_contents($file), true);
    if (!is_array($data)) return [];
    $out = [];
    foreach ($data as $row) {
        if (is_array($row) && is_string($row['ipv6'] ?? null) && is_string($row['dir'] ?? null)) $out[] = $row;
    }
    return $out;
}

/** @return array<string,mixed>|null */
function ccsFind(string $addr): ?array {
    $want = ccsNormalizeIpv6($addr);
    if ($want === null) return null;
    foreach (ccsIndex() as $row) {
        $have = ccsNormalizeIpv6((string)$row['ipv6']);
        if ($have !== null && $have === $want) return $row;
    }
    return null;
}

function ccsPageDir(array $row): ?string {
    $dir = (string)($row['dir'] ?? '');
    if (preg_match('/^[0-9a-f_]+$/', $dir) !== 1) return null;
    $path = ccsRoot() . '/pages/' . $dir;
    return is_dir($path) ? $path : null;
}

function ccsStripAnsi(string $text): string {
    $clean = preg_replace('/\x1b\[[0-9;]*[A-Za-z]/', '', $text);
    return str_replace("\r", '', is_string($clean) ? $clean : $text);
}

function ccsPython(): ?string {
    $env = getenv('CCS_PYTHON');
    foreach ([$env, '/usr/bin/python3', '/usr/local/bin/python3', '/opt/l8-py/bin/python'] as $bin) {
        if (is_string($bin) && $bin !== '' && is_executable($bin)) return $bin;
    }
    return null;
}

/** @return array{ok:bool,output?:string,error?:string,servers?:list<array<string,mixed>>} */
function ccsRunCommand(string $line): array {
    $line = str_replace(["\r\n", "\r"], "\n", $line);
    if (str_contains($line, "\n") || strlen($line) > 2000 || preg_match('/[\x00-\x08\x0b\x0c\x0e-\x1f]/', $line) === 1) {
        return ['ok' => false, 'error' => 'El comando debe ser una sola línea de hasta 2000 caracteres.'];
    }
    $python = ccsPython();
    $script = __DIR__ . '/tools/ccs/#!prcom.py';
    if ($python === null || !is_file($script)) {
        return ['ok' => false, 'error' => 'Esta copia no tiene Python 3 para la terminal CCS. Las páginas ya publicadas siguen en /ipv6.'];
    }
    $root = ccsRoot();
    $work = $root . '/work';
    $pages = $root . '/pages';
    if (!is_dir($work) && !mkdir($work, 0700, true) && !is_dir($work)) {
        return ['ok' => false, 'error' => 'No se pudo preparar la carpeta de trabajo.'];
    }
    if (!is_dir($pages) && !mkdir($pages, 0700, true) && !is_dir($pages)) {
        return ['ok' => false, 'error' => 'No se pudo preparar la carpeta de las páginas.'];
    }
    $lock = fopen($root . '/repl.lock', 'c');
    if ($lock === false || !flock($lock, LOCK_EX)) {
        return ['ok' => false, 'error' => 'La terminal está ocupada.'];
    }
    $set = [
        'CCS_ADMIN' => '1',
        'CCS_PLAIN' => '1',
        'CCS_STATE_FILE' => $root . '/repl-state.json',
        'CCS_IPV6_ALIAS' => ccsPublicBase(),
        'CCS_IPV6_DIR' => $pages,
        'HOME' => $work,
        'GIT_TERMINAL_PROMPT' => '0',
    ];
    $saved = [];
    foreach ($set as $key => $value) {
        $saved[$key] = getenv($key);
        putenv($key . '=' . $value);
    }
    $proc = proc_open([$python, $script], [0 => ['pipe', 'r'], 1 => ['pipe', 'w'], 2 => ['pipe', 'w']], $pipes, $work);
    $restore = static function () use ($saved): void {
        foreach ($saved as $key => $value) {
            if ($value === false) putenv($key);
            else putenv($key . '=' . $value);
        }
    };
    if (!is_resource($proc)) {
        $restore();
        flock($lock, LOCK_UN);
        fclose($lock);
        return ['ok' => false, 'error' => 'No se pudo abrir la terminal CCS.'];
    }
    fwrite($pipes[0], $line . "\n");
    fclose($pipes[0]);
    stream_set_blocking($pipes[1], false);
    stream_set_blocking($pipes[2], false);
    $stdout = '';
    $stderr = '';
    $deadline = microtime(true) + 120;
    while (microtime(true) < $deadline) {
        $read = [$pipes[1], $pipes[2]];
        $write = null;
        $except = null;
        $ready = stream_select($read, $write, $except, 1);
        if ($ready === false) break;
        foreach ($read as $pipe) {
            $chunk = fread($pipe, 8192);
            if (!is_string($chunk) || $chunk === '') continue;
            if ($pipe === $pipes[1]) $stdout .= $chunk;
            else $stderr .= $chunk;
        }
        $status = proc_get_status($proc);
        if (!$status['running']) break;
        if (strlen($stdout) + strlen($stderr) > 200000) break;
    }
    $status = proc_get_status($proc);
    if ($status['running']) proc_terminate($proc, 15);
    fclose($pipes[1]);
    fclose($pipes[2]);
    proc_close($proc);
    $restore();
    flock($lock, LOCK_UN);
    fclose($lock);
    $output = ccsStripAnsi($stdout);
    if (trim($output) === '' && trim($stderr) !== '') $output = ccsStripAnsi($stderr);
    if (strlen($output) > 180000) $output = substr($output, 0, 180000) . "\n… (salida recortada)";
    return ['ok' => true, 'output' => $output, 'servers' => ccsPublicRows()];
}

/** @return list<array<string,string>> */
function ccsPublicRows(): array {
    $rows = [];
    foreach (ccsIndex() as $row) {
        $ipv6 = (string)$row['ipv6'];
        if (ccsNormalizeIpv6($ipv6) === null) continue;
        $rows[] = [
            'ipv6' => $ipv6,
            'path' => '/ipv6/' . $ipv6,
            'url' => ccsPublicBase() . '/' . $ipv6,
            'hash' => substr((string)($row['hash'] ?? ''), 0, 40),
            'repo' => substr((string)($row['repo'] ?? ''), 0, 120),
            'subject' => substr((string)($row['subject'] ?? ''), 0, 180),
        ];
    }
    return $rows;
}

function ccsAdminApi(): void {
    $method = $_SERVER['REQUEST_METHOD'] ?? 'GET';
    if ($method === 'GET') {
        adminJson(200, ['ok' => true, 'base' => ccsPublicBase(), 'servers' => ccsPublicRows()]);
    }
    if ($method !== 'POST') adminJson(405, ['ok' => false, 'error' => 'Método no permitido.']);
    $raw = file_get_contents('php://input', false, null, 0, 4097);
    $in = is_string($raw) && strlen($raw) <= 4096 ? json_decode($raw, true) : null;
    if (!is_array($in) || !is_string($in['command'] ?? null)) {
        adminJson(400, ['ok' => false, 'error' => 'Envía {"command":"…"} de hasta 4 KB.']);
    }
    $rate = securityRateAllowSliding('admin_ccs', 20, 60);
    if (empty($rate['allowed'])) {
        header('Retry-After: ' . (int)($rate['retry_after'] ?? 30));
        adminJson(429, ['ok' => false, 'error' => 'Demasiados comandos. Espera un momento.']);
    }
    try {
        $result = ccsRunCommand($in['command']);
    } catch (Throwable $e) {
        adminJson(500, ['ok' => false, 'error' => 'La terminal CCS no pudo ejecutarse.']);
    }
    adminJson($result['ok'] ? 200 : 503, $result);
}

function ccsSendFile(string $file, string $type): void {
    if (!is_file($file)) {
        http_response_code(404);
        header('Content-Type: text/plain; charset=utf-8');
        header('Cache-Control: no-store');
        echo "No encontrado\n";
        exit;
    }
    header('Content-Type: ' . $type);
    header('Content-Length: ' . (string)filesize($file));
    header('Cache-Control: no-store, private');
    header('X-Content-Type-Options: nosniff');
    header('X-Frame-Options: SAMEORIGIN');
    header('Referrer-Policy: no-referrer');
    if (($_SERVER['REQUEST_METHOD'] ?? 'GET') !== 'HEAD') readfile($file);
    exit;
}

function ccsHtmlHeaders(bool $commitPage): void {
    header('Content-Type: text/html; charset=utf-8');
    header('Cache-Control: no-store, private');
    header('X-Content-Type-Options: nosniff');
    header('Referrer-Policy: no-referrer');
    header('X-Frame-Options: SAMEORIGIN');
    header('X-Robots-Tag: noindex');
    $script = $commitPage ? "script-src 'self' 'unsafe-inline' 'unsafe-eval' 'wasm-unsafe-eval'; " : "script-src 'none'; ";
    header("Content-Security-Policy: default-src 'self'; base-uri 'self'; object-src 'none'; frame-ancestors 'self'; form-action 'none'; "
        . $script
        . "style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https://avatars.githubusercontent.com https://api.dicebear.com; "
        . "font-src 'self' data:; connect-src 'self'; worker-src 'self' blob:; frame-src 'self' blob:");
}

function ccsIndexPage(array $rows): void {
    ccsHtmlHeaders(false);
    $e = static fn(string $v): string => htmlspecialchars($v, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8');
    echo '<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'
        . '<meta name="robots" content="noindex"><title>IPv6 · Hashcod Codespace</title>'
        . '<style>body{margin:0;background:#fff;color:#09090b;font:15px/1.5 ui-sans-serif,system-ui,sans-serif}'
        . 'main{max-width:760px;margin:0 auto;padding:32px 20px 64px}h1{font-size:22px;font-weight:650;letter-spacing:-.02em;margin:0 0 8px}'
        . 'p{color:#3f3f46;margin:0 0 20px}ul{list-style:none;padding:0;margin:0;display:flex;flex-direction:column;gap:10px}'
        . 'a.row{display:block;padding:14px 16px;border:1px solid #e4e4e7;border-radius:12px;color:inherit;text-decoration:none}'
        . 'a.row:hover{border-color:#09090b}code{font-family:ui-monospace,monospace;font-size:13px}small{display:block;color:#52525b;margin-top:4px}'
        . 'a.back{color:#09090b}</style></head><body><main><h1>Servidores IPv6</h1>'
        . '<p>Alias de <code>' . $e(ccsPublicBase()) . '</code>. Se publican desde el admin, en CCS.</p>';
    if ($rows === []) {
        echo '<p>Todavía no hay ninguno. En el admin abre CCS, lista un repositorio y ejecuta <code>ipv6 #1</code>.</p>';
    } else {
        echo '<ul>';
        foreach ($rows as $row) {
            echo '<li><a class="row" href="' . $e($row['path']) . '"><code>' . $e($row['ipv6']) . '</code>'
                . '<small>' . $e($row['repo'] !== '' ? $row['repo'] . ' · ' : '') . $e($row['subject']) . '</small></a></li>';
        }
        echo '</ul>';
    }
    echo '<p style="margin-top:24px"><a class="back" href="/hashcod-admin#ccs">Abrir la terminal CCS</a></p></main></body></html>';
    exit;
}

function ccsTransfers(string $dir): void {
    $file = $dir . '/transfers.json';
    $method = $_SERVER['REQUEST_METHOD'] ?? 'GET';
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store, private');
    header('X-Content-Type-Options: nosniff');
    if ($method === 'GET' || $method === 'HEAD') {
        $stored = is_file($file) ? json_decode((string)file_get_contents($file), true) : null;
        $body = ['ok' => true];
        if (is_array($stored) && isset($stored['coffee'], $stored['mcsi'])) $body['transfers'] = $stored;
        if ($method !== 'HEAD') echo json_encode($body, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
        exit;
    }
    if ($method !== 'POST') {
        http_response_code(405);
        echo '{"ok":false,"error":"Método no permitido."}';
        exit;
    }
    $raw = file_get_contents('php://input', false, null, 0, 65537);
    $in = is_string($raw) && strlen($raw) <= 65536 ? json_decode($raw, true) : null;
    $block = is_array($in) ? (string)($in['block_id'] ?? '') : '';
    $card = is_array($in) ? ($in['card'] ?? null) : null;
    if (!in_array($block, ['coffee', 'mcsi'], true) || !is_array($card)) {
        http_response_code(400);
        echo '{"ok":false,"error":"Datos de transferencia inválidos."}';
        exit;
    }
    $stored = is_file($file) ? json_decode((string)file_get_contents($file), true) : [];
    if (!is_array($stored)) $stored = [];
    $stored[$block] = $card;
    $tmp = $file . '.tmp';
    file_put_contents($tmp, json_encode($stored, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES));
    rename($tmp, $file);
    echo json_encode(['ok' => true, 'block_id' => $block, 'card' => $card], JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    exit;
}

function ccsIpv6Serve(string $path): void {
    if (($_SERVER['REQUEST_METHOD'] ?? 'GET') === 'OPTIONS') {
        http_response_code(204);
        exit;
    }
    if (!function_exists('adminCredentialAuthorized')) require_once __DIR__ . '/admin-device.php';
    if (!adminCredentialAuthorized()) {
        $accept = strtolower((string)($_SERVER['HTTP_ACCEPT'] ?? 'text/html'));
        if (str_contains($accept, 'text/html')) {
            header('Location: /hashcod-admin', true, 302);
            header('Cache-Control: no-store');
            exit;
        }
        adminJson(403, ['ok' => false, 'error' => 'Acceso administrativo restringido.']);
    }
    $rest = substr($path, strlen('/ipv6'));
    $rest = trim($rest, '/');
    if ($rest === '') ccsIndexPage(ccsPublicRows());
    $parts = explode('/', $rest, 2);
    $row = ccsFind(rawurldecode($parts[0]));
    $dir = $row !== null ? ccsPageDir($row) : null;
    if ($dir === null) {
        http_response_code(404);
        header('Content-Type: text/plain; charset=utf-8');
        header('Cache-Control: no-store');
        echo "No hay un servidor IPv6 con esa dirección.\n";
        exit;
    }
    $sub = $parts[1] ?? '';
    if ($sub === '' || $sub === 'index.html') {
        $page = $dir . '/page.html';
        if (!is_file($page)) {
            http_response_code(404);
            header('Content-Type: text/plain; charset=utf-8');
            echo "No encontrado\n";
            exit;
        }
        ccsHtmlHeaders(true);
        header('Content-Length: ' . (string)filesize($page));
        if (($_SERVER['REQUEST_METHOD'] ?? 'GET') !== 'HEAD') readfile($page);
        exit;
    }
    $files = [
        'commit.coffee' => ['commit.coffee', 'text/plain; charset=utf-8'],
        'commit.yaml' => ['commit.yaml', 'text/yaml; charset=utf-8'],
        'commit.json' => ['commit.json', 'application/json; charset=utf-8'],
        'api/commit' => ['commit.json', 'application/json; charset=utf-8'],
        'favicon.svg' => ['favicon.svg', 'image/svg+xml; charset=utf-8'],
    ];
    if (isset($files[$sub])) ccsSendFile($dir . '/' . $files[$sub][0], $files[$sub][1]);
    if ($sub === 'api/transfers') ccsTransfers($dir);
    http_response_code(404);
    header('Content-Type: text/plain; charset=utf-8');
    echo "No encontrado\n";
}
