<?php
declare(strict_types=1);
/**
 * Installers for Hashcod servers (docs/SERVERS.md). Public, no session: they only carry the platform address and a
 * one-time pairing code (10 minutes, single use) that the signed-in owner generated in «Mis servidores».
 *   GET /servidor/instalar.cmd?code=…   Windows: double-click file → PowerShell installer
 *   GET /servidor/instalar.ps1?code=…   Windows: irm … | iex
 *   GET /servidor/instalar.sh?code=…    Mac / Linux: curl -fsSL … | sh
 *   GET /servidor/desinstalar.ps1 · /servidor/desinstalar.sh
 *   GET /servidor/agente/<file>         the agent files the installers download (server-only build: no npm needed)
 */
require_once __DIR__ . '/hashcod-nodes-lib.php';

const HNI_AGENT_FILES = ['agent.js', 'node-link.js', 'gateway.js', 'tunnel.js', 'package.json'];

/** The origin the installer talks back to: the host the user downloaded it from (https, loopback http for tests). */
function hniOrigin(): string {
    $host = strtolower((string)($_SERVER['HTTP_HOST'] ?? ''));
    if (!preg_match('/^[a-z0-9.-]+(:\d{1,5})?$/', $host)) $host = 'hashcodcodespace.dev';
    $loopback = (bool)preg_match('/^(127\.0\.0\.1|localhost)(:\d+)?$/', $host);
    $https = function_exists('securityIsHttps') ? securityIsHttps() : (($_SERVER['HTTPS'] ?? '') === 'on');
    return ($https || !$loopback ? 'https://' : 'http://') . $host;
}

function hniSend(string $body, string $type, ?string $download = null): void {
    header('Content-Type: ' . $type);
    header('Cache-Control: no-store');
    header('X-Content-Type-Options: nosniff');
    header('X-Robots-Tag: noindex');
    if ($download !== null) header('Content-Disposition: attachment; filename="' . $download . '"');
    header('Content-Length: ' . strlen($body));
    echo $body;
    exit;
}

function hniTemplate(string $file, string $code): string {
    $body = (string)file_get_contents(__DIR__ . '/local-agent/install/' . $file);
    return strtr($body, ['__PLATFORM__' => hniOrigin(), '__CODE__' => $code]);
}

/** Serves the route and exits, or returns false when $path is not an installer route. */
function hnodesInstallServe(string $path): bool {
    if (!str_starts_with($path, '/servidor/')) return false;
    if (($_SERVER['REQUEST_METHOD'] ?? 'GET') !== 'GET') { http_response_code(405); hniSend("Método no permitido\n", 'text/plain; charset=utf-8'); }
    // A malformed code is dropped (the installer then explains that a code is needed); valid codes keep their form.
    $code = hnodesNormalizeCode((string)($_GET['code'] ?? ''));
    switch ($path) {
        case '/servidor/instalar.ps1': hniSend(hniTemplate('install.ps1', $code), 'text/plain; charset=utf-8');
        case '/servidor/instalar.sh': hniSend(hniTemplate('install.sh', $code), 'text/plain; charset=utf-8');
        case '/servidor/desinstalar.ps1': hniSend(hniTemplate('uninstall.ps1', ''), 'text/plain; charset=utf-8');
        case '/servidor/desinstalar.sh': hniSend(hniTemplate('uninstall.sh', ''), 'text/plain; charset=utf-8');
        case '/servidor/instalar.cmd':
            $url = hniOrigin() . '/servidor/instalar.ps1' . ($code !== '' ? '?code=' . $code : '');
            $cmd = "@echo off\r\nchcp 65001 >nul\r\ntitle Instalador del servidor Hashcod\r\n"
                . "echo Instalando el servidor de Hashcod en este equipo...\r\n"
                . "powershell -NoProfile -ExecutionPolicy Bypass -Command \"irm '" . $url . "' | iex\"\r\n"
                . "echo.\r\npause\r\n";
            hniSend($cmd, 'application/octet-stream', 'Instalar-servidor-Hashcod.cmd');
    }
    if (preg_match('#^/servidor/agente/([a-z.-]+)$#', $path, $m) && in_array($m[1], HNI_AGENT_FILES, true)) {
        hniSend((string)file_get_contents(__DIR__ . '/local-agent/' . $m[1]), str_ends_with($m[1], '.json') ? 'application/json; charset=utf-8' : 'text/javascript; charset=utf-8');
    }
    http_response_code(404);
    hniSend("No encontrado\n", 'text/plain; charset=utf-8');
}
