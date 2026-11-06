<?php
/**
 * Hashcod · Ubuntu (center-empty-state-build/ubuntu-app/): a console for a REAL Ubuntu Server 24.04 LTS virtual machine that Multipass
 * (canonical/multipass) runs on the user's OWN computer, reached through the opt-in Hashcod local terminal agent (local-agent/), which
 * answers only this site and only after the user approves the pairing on their machine. Served at /apps/ubuntu/.
 *
 *   GET /apps/ubuntu/...   the built app (apps/ubuntu/, produced by center-empty-state-build/build-ubuntu.cjs)
 *
 * The platform only delivers static files; nothing typed in the console reaches the server. Same rules as Hashcod Bash (bash-app.php):
 * any active platform period, own strict CSP, connect-src limited to the agent's loopback ports.
 */
require_once __DIR__ . '/bash-app.php';

const UBUNTU_APP_PREFIX = '/apps/ubuntu/';

/** Returns true when the request was answered. */
function ubuntuAppServe(string $uri): bool {
    if ($uri !== rtrim(UBUNTU_APP_PREFIX, '/') && strpos($uri, UBUNTU_APP_PREFIX) !== 0) return false;
    if (!in_array($_SERVER['REQUEST_METHOD'] ?? 'GET', ['GET', 'HEAD'], true)) { http_response_code(405); header('Allow: GET, HEAD'); return true; }
    require_once __DIR__ . '/platform-period-lib.php';
    platformPeriodGuard(false);
    if ($uri === rtrim(UBUNTU_APP_PREFIX, '/')) { header('Location: ' . UBUNTU_APP_PREFIX, true, 302); return true; }
    $rel = substr($uri, strlen(UBUNTU_APP_PREFIX));
    $root = realpath(__DIR__ . '/apps/ubuntu');
    if ($root === false || !is_file($root . '/index.html')) {
        http_response_code(503); header('Content-Type: text/plain; charset=utf-8'); header('Cache-Control: no-store');
        echo "Ubuntu no está compilado en este servidor (center-empty-state-build/build-ubuntu.cjs).\n";
        return true;
    }
    $file = $rel === '' ? realpath($root . '/index.html') : realpath($root . '/' . $rel);
    if ($file !== false && is_file($file) && strpos($file, $root . DIRECTORY_SEPARATOR) === 0) { drawdbSendFile($file, UBUNTU_APP_PREFIX . ($rel === '' ? 'index.html' : $rel), "'self' data: blob:", '', '', bashLocalAgentConnect()); return true; }
    http_response_code(404); header('Content-Type: text/plain; charset=utf-8'); echo "No encontrado\n";
    return true;
}
