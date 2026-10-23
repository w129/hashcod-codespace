<?php
/**
 * OpenCode (Toolbook slot 3-4, "circle 12") served at /apps/opencode/: a faithful recreation of
 * anomalyco/opencode's chat design (dark monospace theme, agent color coding, tool-call lines) wired to a
 * REAL agent loop. Design and UI are original work for this platform, built from opencode's public design
 * tokens and screenshot (MIT-style project, no code copied) — see opencode-build/README.md.
 *
 *   GET /apps/opencode/...             the built app (apps/opencode/, produced by opencode-build/build.mjs)
 *   GET /apps/opencode/source.tar.gz   Corresponding Source of the served build: opencode-build/ (UI + agent loop)
 *
 * Architecture (both explicitly chosen by the platform owner over the alternatives):
 *   - The agent's shell/file tools execute INSIDE the browser, in the same v86 Linux VM that powers Hashcod Bash
 *     (bash-vm-build/): this app fetches the SAME already-built boot image from /apps/bash/assets/ (discovered
 *     via /apps/bash/manifest.json) instead of shipping its own copy. Nothing the agent runs reaches this server.
 *   - The LLM relay is /api/pi-agent/chat (pi-agent.php), the exact same provider-agnostic, tool-calling,
 *     one-turn-at-a-time relay used by Espacio de agentes: the user's own BYOK key, no new server code.
 * Same rules as drawDB (drawdb-app.php): any active platform period (free or Pro), own strict CSP, static files.
 */
require_once __DIR__ . '/drawdb-app.php';

const OPENCODE_APP_PREFIX = '/apps/opencode/';
const OPENCODE_APP_SOURCE = ['opencode-build', 'bash-vm-build/src/vm.js'];
// The one deliberate exception to this app's same-origin-only network policy: the free default model
// (Hermes 3 Llama 3.2 3B via @mlc-ai/web-llm, opencode-build/src/webllm.js) runs entirely in the browser but
// its weight shards come from Hugging Face and its compiled WebGPU kernel from web-llm's own GitHub release
// — both read-only public model downloads, never served by this platform. Everything else (BYOK chat relay,
// the VM's own tool execution) stays same-origin as before.
const OPENCODE_WEBLLM_CONNECT = 'https://huggingface.co https://*.huggingface.co https://*.hf.co https://raw.githubusercontent.com';

function opencodeAppSendSource(): bool {
    $root = __DIR__;
    $paths = array_filter(OPENCODE_APP_SOURCE, fn($p) => file_exists($root . '/' . $p));
    if (!$paths) return false;
    $headers = function () {
        header('Content-Type: application/gzip'); header('Content-Disposition: attachment; filename="opencode-source.tar.gz"');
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
    $base = tempnam(sys_get_temp_dir(), 'ocsrc');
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
    } catch (Throwable $e) { error_log('opencode source: ' . $e->getMessage()); return false; }
    finally { @unlink($base . '.tar'); @unlink($base . '.tar.gz'); }
}

/** Returns true when the request was answered. */
function opencodeAppServe(string $uri): bool {
    if ($uri !== rtrim(OPENCODE_APP_PREFIX, '/') && strpos($uri, OPENCODE_APP_PREFIX) !== 0) return false;
    if (!in_array($_SERVER['REQUEST_METHOD'] ?? 'GET', ['GET', 'HEAD'], true)) { http_response_code(405); header('Allow: GET, HEAD'); return true; }
    require_once __DIR__ . '/platform-period-lib.php';
    platformPeriodGuard(false);
    if ($uri === rtrim(OPENCODE_APP_PREFIX, '/')) { header('Location: ' . OPENCODE_APP_PREFIX, true, 302); return true; }
    $rel = substr($uri, strlen(OPENCODE_APP_PREFIX));
    if ($rel === 'source.tar.gz') {
        if (!opencodeAppSendSource()) { http_response_code(501); header('Content-Type: text/plain; charset=utf-8'); echo "El código fuente está en opencode-build/ del repositorio de la plataforma.\n"; }
        return true;
    }
    $root = realpath(__DIR__ . '/apps/opencode');
    if ($root === false || !is_file($root . '/index.html')) {
        http_response_code(503); header('Content-Type: text/plain; charset=utf-8'); header('Cache-Control: no-store');
        echo "OpenCode no está compilado en este servidor (opencode-build/build.mjs).\n";
        return true;
    }
    $file = $rel === '' ? realpath($root . '/index.html') : realpath($root . '/' . $rel);
    if ($file !== false && is_file($file) && strpos($file, $root . DIRECTORY_SEPARATOR) === 0) { drawdbSendFile($file, OPENCODE_APP_PREFIX . ($rel === '' ? 'index.html' : $rel), "'self' data: blob:", '', '', OPENCODE_WEBLLM_CONNECT); return true; }
    http_response_code(404); header('Content-Type: text/plain; charset=utf-8'); echo "No encontrado\n";
    return true;
}
