<?php
declare(strict_types=1);
/**
 * Installers for Hashcod servers (docs/SERVERS.md). Public, no session: they only carry the platform address and a
 * one-time pairing code (10 minutes, single use) that the signed-in owner generated in «Mis servidores».
 *   GET /servidor/instalar.cmd?code=…   Windows: double-click file → PowerShell installer
 *   GET /servidor/instalar.ps1?code=…   Windows: irm … | iex
 *   GET /servidor/instalar.sh?code=…    Mac / Linux: curl -fsSL … | sh
 *   GET /servidor/desinstalar.ps1 · /servidor/desinstalar.sh
 *   GET /servidor/terminal.ps1 | .sh    the local terminal agent (Ubuntu, Bash › «este equipo»): runs in the user's window
 *   GET /servidor/agente/<file>         the agent files the installers download (server-only build: no npm needed)
 *   GET /denunciar[?s=12]               public abuse-report form for users' servers (posts to /api/nodes/report)
 */
require_once __DIR__ . '/hashcod-nodes-lib.php';

const HNI_AGENT_FILES = ['agent.js', 'node-link.js', 'gateway.js', 'tunnel.js', 'package.json', 'terminal-server.js', 'package-lock.json'];   // the last two: the local terminal (/servidor/terminal.*)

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
    if ($path === '/denunciar') hniReportPage();
    if (!str_starts_with($path, '/servidor/')) return false;
    if (($_SERVER['REQUEST_METHOD'] ?? 'GET') !== 'GET') { http_response_code(405); hniSend("Método no permitido\n", 'text/plain; charset=utf-8'); }
    // A malformed code is dropped (the installer then explains that a code is needed); valid codes keep their form.
    $code = hnodesNormalizeCode((string)($_GET['code'] ?? ''));
    switch ($path) {
        case '/servidor/instalar.ps1': hniSend(hniTemplate('install.ps1', $code), 'text/plain; charset=utf-8');
        case '/servidor/instalar.sh': hniSend(hniTemplate('install.sh', $code), 'text/plain; charset=utf-8');
        case '/servidor/terminal.ps1': hniSend(hniTemplate('terminal.ps1', ''), 'text/plain; charset=utf-8');   // the local terminal (Ubuntu, Bash › este equipo)
        case '/servidor/terminal.sh': hniSend(hniTemplate('terminal.sh', ''), 'text/plain; charset=utf-8');
        case '/servidor/desinstalar.ps1': hniSend(hniTemplate('uninstall.ps1', ''), 'text/plain; charset=utf-8');
        case '/servidor/desinstalar.sh': hniSend(hniTemplate('uninstall.sh', ''), 'text/plain; charset=utf-8');
        case '/servidor/instalar.cmd':
            $url = hniOrigin() . '/servidor/instalar.ps1' . ($code !== '' ? '?code=' . $code : '');
            // ?repair=1: the same installer with no code — on a linked machine it updates the agent and starts it again.
            $repair = ($_GET['repair'] ?? '') === '1' && $code === '';
            $cmd = "@echo off\r\nchcp 65001 >nul\r\ntitle " . ($repair ? 'Reparar' : 'Instalador del') . " servidor Hashcod\r\n"
                . "echo " . ($repair ? 'Reparando' : 'Instalando') . " el servidor de Hashcod en este equipo...\r\n"
                . "powershell -NoProfile -ExecutionPolicy Bypass -Command \"irm '" . $url . "' | iex\"\r\n"
                . "echo.\r\npause\r\n";
            hniSend($cmd, 'application/octet-stream', $repair ? 'Reparar-servidor-Hashcod.cmd' : 'Instalar-servidor-Hashcod.cmd');
    }
    if (preg_match('#^/servidor/agente/([a-z.-]+)$#', $path, $m) && in_array($m[1], HNI_AGENT_FILES, true)) {
        hniSend((string)file_get_contents(__DIR__ . '/local-agent/' . $m[1]), str_ends_with($m[1], '.json') ? 'application/json; charset=utf-8' : 'text/javascript; charset=utf-8');
    }
    http_response_code(404);
    hniSend("No encontrado\n", 'text/plain; charset=utf-8');
}

/** Public abuse-report form (standalone page, own strict CSP). */
function hniReportPage(): void {
    $nonce = base64_encode(random_bytes(16));
    $domain = hncfDomain();
    $number = isset($_GET['s']) && preg_match('/^\d{1,7}$/', (string)$_GET['s']) ? (int)$_GET['s'] : 0;
    // ?p=<slug>: a tokenized project (https://<slug>.p.<domain>), linked from the project origin's own pages
    $projectSlug = isset($_GET['p']) && preg_match('/^[a-z0-9-]{3,40}$/', (string)$_GET['p']) ? (string)$_GET['p'] : '';
    $prefill = $number > 0 ? 's' . $number . '.' . $domain : ($projectSlug !== '' ? $projectSlug . '.p.' . $domain : '');
    $e = static fn(string $v): string => htmlspecialchars($v, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8');
    $options = '';
    foreach (HNODES_REPORT_REASONS as $k => $label) $options .= '<option value="' . $e($k) . '">' . $e($label) . '</option>';
    header('Content-Type: text/html; charset=utf-8');
    header('Cache-Control: no-store');
    header('X-Content-Type-Options: nosniff');
    header('Referrer-Policy: no-referrer');
    header("Content-Security-Policy: default-src 'none'; style-src 'nonce-$nonce'; script-src 'nonce-$nonce'; connect-src 'self'; img-src 'self' data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'");
    echo '<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex">'
        . '<title>Denunciar un servidor o proyecto · Hashcod</title><style nonce="' . $nonce . '">'
        . ':root{color-scheme:light dark;--bg:#f5f5f4;--card:#fff;--ink:#171717;--muted:#6b6b6b;--line:#e7e5e4;--field:#fafafa;--accent:#171717;--accent-ink:#fff;--bad:#b42318;--good:#15803d}'
        . '@media (prefers-color-scheme:dark){:root{--bg:#0c0c0c;--card:#171717;--ink:#f5f5f5;--muted:#a3a3a3;--line:#2a2a2a;--field:#111;--accent:#f5f5f5;--accent-ink:#111;--bad:#f97066;--good:#4ade80}}'
        . '*{box-sizing:border-box}body{margin:0;min-height:100dvh;display:grid;place-items:center;padding:16px;background:var(--bg);color:var(--ink);font:400 15px/1.55 Inter,system-ui,-apple-system,"Segoe UI",sans-serif}'
        . 'main{width:min(560px,100%);padding:28px;border:1px solid var(--line);border-radius:18px;background:var(--card);box-shadow:0 18px 60px #0000000f}'
        . '.eb{display:block;color:var(--muted);font:700 10px/1 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;letter-spacing:.08em;text-transform:uppercase}'
        . 'h1{margin:8px 0 6px;font-size:23px;letter-spacing:-.025em}p{margin:0 0 14px;color:var(--muted)}label{display:block;margin:14px 0 6px;font-size:13px;font-weight:600}'
        . 'label small{font-weight:400;color:var(--muted)}input,select,textarea{width:100%;min-height:44px;padding:10px 12px;border:1px solid var(--line);border-radius:10px;background:var(--field);color:var(--ink);font:inherit}'
        . 'textarea{min-height:120px;resize:vertical}input:focus-visible,select:focus-visible,textarea:focus-visible,button:focus-visible{outline:2px solid var(--accent);outline-offset:2px}'
        . 'button{width:100%;min-height:46px;margin-top:18px;border:0;border-radius:12px;background:var(--accent);color:var(--accent-ink);font:650 14px/1 system-ui,sans-serif;font-family:inherit;cursor:pointer}'
        . 'button[disabled]{opacity:.6;cursor:progress}.msg{min-height:20px;margin:12px 0 0;font-size:13.5px}.msg.bad{color:var(--bad)}.msg.good{color:var(--good)}'
        . '.note{margin-top:16px;padding-top:12px;border-top:1px solid var(--line);font-size:12.5px}.done{display:none}.sent .form{display:none}.sent .done{display:block}'
        . '</style></head><body><main id="box"><span class="eb">Hashcod · Seguridad</span>'
        . '<div class="form"><h1>Denunciar un servidor o proyecto</h1><p>Los servidores <b>s&lt;número&gt;.' . $e($domain) . '</b> y los proyectos <b>&lt;nombre&gt;.p.' . $e($domain) . '</b> son de usuarios de Hashcod. Si uno publica algo dañino, cuéntanos y lo revisamos.</p>'
        . '<form id="f" novalidate><label for="server">Dirección del servidor o proyecto</label><input id="server" name="server" required maxlength="200" placeholder="s12.' . $e($domain) . '" value="' . $e($prefill) . '">'
        . '<label for="reason">Motivo</label><select id="reason" name="reason" required><option value="">Elige un motivo…</option>' . $options . '</select>'
        . '<label for="url">Página concreta <small>(opcional)</small></label><input id="url" name="url" maxlength="500" placeholder="https://s12.' . $e($domain) . '/…">'
        . '<label for="details">¿Qué pasa?</label><textarea id="details" name="details" required minlength="10" maxlength="2000" placeholder="Describe lo que viste: qué pide la página, a quién suplanta, qué descarga…"></textarea>'
        . '<label for="contact">Tu correo <small>(opcional, solo para avisarte)</small></label><input id="contact" name="contact" type="email" maxlength="254" autocomplete="email">'
        . '<button type="submit" id="send">Enviar denuncia</button><p class="msg" id="msg" role="status" aria-live="polite"></p></form>'
        . '<p class="note">El administrador de Hashcod revisa cada denuncia y puede suspender el servidor o retirar el proyecto al instante.</p></div>'
        . '<div class="done" role="status"><h1>Gracias, recibimos tu denuncia</h1><p>El administrador de Hashcod la revisará. Si es grave, el servidor se suspende o el proyecto se retira y deja de responder.</p></div>'
        . '</main><script nonce="' . $nonce . '">(function(){var f=document.getElementById("f"),b=document.getElementById("send"),m=document.getElementById("msg");'
        . 'f.addEventListener("submit",function(ev){ev.preventDefault();m.className="msg";m.textContent="";var d={server:f.server.value.trim(),reason:f.reason.value,url:f.url.value.trim(),details:f.details.value.trim(),contact:f.contact.value.trim()};'
        . 'if(!d.server){m.className="msg bad";m.textContent="Escribe la dirección del servidor o proyecto.";f.server.focus();return;}if(!d.reason){m.className="msg bad";m.textContent="Elige un motivo.";f.reason.focus();return;}'
        . 'if(d.details.length<10){m.className="msg bad";m.textContent="Cuéntanos un poco más (al menos 10 caracteres).";f.details.focus();return;}'
        . 'b.disabled=true;b.textContent="Enviando…";fetch("/api/nodes/report",{method:"POST",credentials:"omit",headers:{"Content-Type":"application/json","X-Requested-With":"XMLHttpRequest"},body:JSON.stringify(d)})'
        . '.then(function(r){return r.json();}).then(function(x){if(x&&x.ok){document.getElementById("box").className="sent";return;}m.className="msg bad";m.textContent=(x&&x.error)||"No se pudo enviar. Inténtalo de nuevo.";})'
        . '.catch(function(){m.className="msg bad";m.textContent="No se pudo enviar. Revisa tu conexión.";}).finally(function(){b.disabled=false;b.textContent="Enviar denuncia";});});})();</script></body></html>';
    exit;
}
