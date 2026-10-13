<?php
/**
 * Hashcod Bash (bash-vm-build/): Bash + bash-it in a Linux VM that runs inside the user's browser, served at /apps/bash/.
 *
 *   GET /apps/bash/...             the built app (apps/bash/, produced by bash-vm-build/build-image.sh)
 *   GET /apps/bash/source.tar.gz   Corresponding Source of the served build (GPL components of the image): bash-vm-build/ (image recipe,
 *                                guest scripts, UI, vendored BIOS files and NOTICES.txt)
 * The platform only delivers static files (image, emulator, UI); nothing typed in the terminal reaches the server.
 * Same rules as drawDB (drawdb-app.php): any active platform period (free or Pro), own strict CSP, static files.
 */
require_once __DIR__ . '/drawdb-app.php';

const BASH_APP_PREFIX = '/apps/bash/';
// Opt-in local terminal agent (local-agent/): the Bash page may reach a server on the user's OWN loopback, nothing else. The agent itself
// answers only this site's origin and only after the user approves the pairing on their machine.
const BASH_LOCAL_AGENT_PORTS = [47615, 47624];   // inclusive range scanned by the client (bash-vm-build/src/local-agent.js)
function bashLocalAgentConnect(): string {
    $sources = [];
    for ($port = BASH_LOCAL_AGENT_PORTS[0]; $port <= BASH_LOCAL_AGENT_PORTS[1]; $port++) foreach (['http', 'ws'] as $scheme) $sources[] = $scheme . '://127.0.0.1:' . $port;
    return implode(' ', $sources);
}
const BASH_APP_SOURCE = ['bash-vm-build'];

function bashAppSendSource(): bool {
    $root = __DIR__;
    $paths = array_filter(BASH_APP_SOURCE, fn($p) => file_exists($root . '/' . $p));
    if (!$paths) return false;
    $headers = function () {
        header('Content-Type: application/gzip'); header('Content-Disposition: attachment; filename="hashcod-bash-source.tar.gz"');
        header('Cache-Control: private, no-store'); header('X-Content-Type-Options: nosniff');
        while (ob_get_level()) ob_end_clean();
    };
    $tarOk = function_exists('proc_open') && str_contains((string)@shell_exec('tar --version 2>&1'), 'tar');
    if ($tarOk && ($proc = @popen('tar -czf - --exclude=node_modules --exclude=dist -C ' . escapeshellarg($root) . ' ' . implode(' ', array_map('escapeshellarg', $paths)) . ' 2>/dev/null', 'r'))) {
        $headers();
        while (!feof($proc)) { echo fread($proc, 65536); flush(); }
        pclose($proc);
        return true;
    }
    if (!class_exists('PharData')) return false;
    $base = tempnam(sys_get_temp_dir(), 'bashsrc');
    try {
        @unlink($base);
        $tar = new PharData($base . '.tar');
        foreach ($paths as $p) {
            if (is_dir($root . '/' . $p)) $tar->buildFromDirectory($root, '~^' . preg_quote($root . '/' . $p, '~') . '(?!.*[\\\\/](node_modules|dist)[\\\\/]).*$~');
            else $tar->addFile($root . '/' . $p, $p);
        }
        $tar->compress(Phar::GZ);
        $headers();
        header('Content-Length: ' . filesize($base . '.tar.gz'));
        readfile($base . '.tar.gz');
        return true;
    } catch (Throwable $e) { error_log('bash source: ' . $e->getMessage()); return false; }
    finally { @unlink($base . '.tar'); @unlink($base . '.tar.gz'); }
}

/** Returns true when the request was answered. */
function bashAppServe(string $uri): bool {
    if ($uri !== rtrim(BASH_APP_PREFIX, '/') && strpos($uri, BASH_APP_PREFIX) !== 0) return false;
    if (!in_array($_SERVER['REQUEST_METHOD'] ?? 'GET', ['GET', 'HEAD'], true)) { http_response_code(405); header('Allow: GET, HEAD'); return true; }
    require_once __DIR__ . '/platform-period-lib.php';
    platformPeriodGuard(false);
    if ($uri === rtrim(BASH_APP_PREFIX, '/')) { header('Location: ' . BASH_APP_PREFIX, true, 302); return true; }
    $rel = substr($uri, strlen(BASH_APP_PREFIX));
    if ($rel === 'source.tar.gz') {
        if (!bashAppSendSource()) { http_response_code(501); header('Content-Type: text/plain; charset=utf-8'); echo "El código fuente está en bash-vm-build/ del repositorio de la plataforma.\n"; }
        return true;
    }
    $root = realpath(__DIR__ . '/apps/bash');
    if ($root === false || !is_file($root . '/index.html')) {
        http_response_code(503); header('Content-Type: text/plain; charset=utf-8'); header('Cache-Control: no-store');
        echo "La terminal Bash no está compilada en este servidor (bash-vm-build/build-image.sh).\n";
        return true;
    }
    $file = $rel === '' ? realpath($root . '/index.html') : realpath($root . '/' . $rel);
    if ($file !== false && is_file($file) && strpos($file, $root . DIRECTORY_SEPARATOR) === 0) { drawdbSendFile($file, BASH_APP_PREFIX . ($rel === '' ? 'index.html' : $rel), "'self' data: blob:", '', '', bashLocalAgentConnect()); return true; }
    http_response_code(404); header('Content-Type: text/plain; charset=utf-8'); echo "No encontrado\n";
    return true;
}
