<?php
// router.php — front controller PHP (HTML nativo, no Vite/React SPA)
// TRACE echoes the request. Answer it before any page, proxy or project host can.
if (strtoupper((string)($_SERVER['REQUEST_METHOD'] ?? 'GET')) === 'TRACE') {
    @ini_set('expose_php', '0');
    header_remove('X-Powered-By');
    http_response_code(405);
    header('Allow: GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS');
    header('Content-Type: text/plain; charset=utf-8');
    header('Cache-Control: no-store');
    echo "Method Not Allowed\n";
    exit;
}
// Tokenized projects are served from their own isolated origin (<slug>.p.<domain>): answer them before ANY platform code
// runs, so no session, cookie or gate ever touches that origin (constancia-project-serve.php).
if (strtolower((string)preg_replace('/:\\d+$/', '', $_SERVER['HTTP_HOST'] ?? '')) === 'docs.p.hashcodcodespace.dev') {
    require_once __DIR__ . '/pdf-launch-public.php';
    pdfLaunchPublicServe();
    exit;
}
require_once __DIR__ . '/constancia-project-serve.php';
constanciaProjectHostServe();
require_once __DIR__ . '/security.php';
require_once __DIR__ . '/l8-html.php';
require_once __DIR__ . '/pqc-actions-lib.php';

// Public local-installer download. Route this before the generic security
// bootstrap because direct *.php paths are deliberately denied elsewhere.
// Support both a clean public URL and the legacy .php URL used by older clients.
$bootstrapRequestUri = (string)($_SERVER['REQUEST_URI'] ?? '/');
$bootstrapRawPath = parse_url($bootstrapRequestUri, PHP_URL_PATH);
$bootstrapRawPath = is_string($bootstrapRawPath) ? $bootstrapRawPath : '/';
$bootstrapSyncPath = preg_replace('#^/(?:l8|l8-codespace)(?=/|$)#i', '', $bootstrapRawPath);
// VPN gate: nobody uses the platform through a VPN, proxy or Tor (vpn-gate-lib.php). Runs before every route; the
// administrator, public verification surfaces and static assets are exempt. /api/vpn-gate answers blocked visitors too.
// USSD (docs/USSD.md): POST /ussd lo llama el agregador de la operadora (servidor a servidor, desde centros de datos), así que va
// antes de la puerta VPN y sin sesión ni CSRF; trae su propio secreto (USSD_WEBHOOK_SECRET) y límites. platform-ussd-lib.php
if ($bootstrapSyncPath === '/ussd') { require_once __DIR__ . '/platform-ussd-lib.php'; ussdWebhookServe(); }
// GitDock (docs/GITDOCK.md): el protocolo HTTPS de gitdock (gitdock.exe / su ingestor) en /gitdock/api/*. Lo llama un programa de
// escritorio, sin cookies: trae su token Bearer de la cuenta y sus propios límites, así que va antes de la puerta VPN. gitdock-api.php
if (str_starts_with($bootstrapSyncPath, '/gitdock/')) { require_once __DIR__ . '/gitdock-api.php'; gitdockProtocolServe($bootstrapSyncPath); }
if ($bootstrapSyncPath === '/sms') { require_once __DIR__ . '/platform-sms-lib.php'; smsWebhookServe(); }   // SMS Gateway for Android (docs/USSD.md)
require_once __DIR__ . '/vpn-gate-lib.php';
if ($bootstrapSyncPath === '/api/vpn-gate') vpnGateStatusApi();
// Hashcod server installers (public; they only carry the platform address and a one-time pairing code).
if (str_starts_with($bootstrapSyncPath, '/servidor/') || $bootstrapSyncPath === '/denunciar') { require_once __DIR__ . '/hashcod-nodes-install.php'; hnodesInstallServe($bootstrapSyncPath); }
if (($vpnGateBlock = vpnGateBlocks($bootstrapSyncPath)) !== null) vpnGateRespond($vpnGateBlock, $bootstrapSyncPath);
// Deuda RaaS (raas-debt-lib.php, docs/RAAS_DEBT.md): una cuenta con el saldo vencido queda bloqueada y su trabajo retenido hasta pagar.
// Solo pasan la sesión, la política, el saldo, la bitácora, el administrador y lo público. /api/raas-debt responde el saldo.
require_once __DIR__ . '/raas-debt-lib.php';
if ($bootstrapSyncPath === '/api/raas-debt') { raasDebtApi(); exit; }
raasDebtRouterGate($bootstrapSyncPath);
// QR de cuenta: la página que abre el escaneo (pública; pide iniciar sesión con el xu.dni para validar). account-qr-page.php
if ($bootstrapSyncPath === '/hfm/preview') { require __DIR__ . '/hfm-qr-page.php'; exit; }
// MCSI skill-creation en su propia página (Jupyter MFA › Other › «MCSI skill-creation» la abre en una pestaña). skills-editor-page.php
if ($bootstrapSyncPath === '/skills-editor') { require_once __DIR__ . '/skills-editor-page.php'; skillsEditorPageServe(); }
// CCS: la terminal del admin publica cada servidor IPv6 como página del dominio (docs/CCS_IPV6_ADMIN.md).
// La ruta se lee del REQUEST_URI: una dirección IPv6 lleva dos puntos y parse_url puede partirla.
$ccsQuery = strpos($bootstrapRequestUri, '?');
$ccsRequestPath = rawurldecode($ccsQuery === false ? $bootstrapRequestUri : substr($bootstrapRequestUri, 0, $ccsQuery));
$ccsRequestPath = preg_replace('#^/(?:l8|l8-codespace)(?=/|$)#i', '', $ccsRequestPath) ?: '/';
if ($ccsRequestPath === '/ipv6' || str_starts_with($ccsRequestPath, '/ipv6/')) {
    require_once __DIR__ . '/ccs-ipv6-lib.php';
    ccsIpv6Serve($ccsRequestPath);
    exit;
}
if ($bootstrapSyncPath === '/validar') { require_once __DIR__ . '/account-qr-page.php'; accountQrPageServe(); }
// The platform manual (PDF, public): opened from the «Manual» button and the end of the guided tour.
if ($bootstrapSyncPath === '/manual.pdf') {
    $manualPdf = __DIR__ . '/assets/manual/manual-hashcod-codespace.pdf';
    if (!in_array($_SERVER['REQUEST_METHOD'] ?? 'GET', ['GET', 'HEAD'], true) || !is_file($manualPdf)) { http_response_code(404); header('Content-Type: text/plain; charset=utf-8'); echo "Not Found\n"; exit; }
    header('Content-Type: application/pdf');
    header('Content-Disposition: inline; filename="Manual-Hashcod-Codespace.pdf"');
    header('Content-Length: ' . filesize($manualPdf));
    header('Cache-Control: public, max-age=3600');
    header('X-Content-Type-Options: nosniff');
    if (($_SERVER['REQUEST_METHOD'] ?? 'GET') === 'GET') readfile($manualPdf);
    exit;
}
// ONAPI, Registro Mercantil and RNC, embedded in Documents → Documents. Same public treatment as the manual.
if (preg_match('#^/legal/(onapi|mercantil|rnc)\.pdf$#', $bootstrapSyncPath, $legalDocMatch) === 1) {
    require_once __DIR__ . '/legal-documents.php';
    legalDocumentServe($legalDocMatch[1]);
    exit;
}
// Users' servers live on sibling subdomains (s<number>.hashcodcodespace.dev, docs/SERVERS.md). Browsers treat those as the
// SAME SITE, so they would send the platform's SameSite=Strict cookies with requests a user's server makes to our API.
// The platform never calls its own API from a subdomain: refuse any such request outright.
if (isset($_SERVER['HTTP_X_HASHCOD_JUPYTER_WORKSPACE'])
    && in_array($bootstrapSyncPath, ['/api/hashcod-file-code', '/api/hashcod-shared-upload', '/api/hashcod-tokenization'], true)) {
    require_once __DIR__ . '/account-addons-lib.php';
    require_once __DIR__ . '/platform-period-lib.php';
    $session = hashcodAuthSession();
    if (!$session || !empty($session['guestUntil']) || !hash_equals(
        hash('sha256', 'jupyter-account:' . $session['uid']), (string)$_SERVER['HTTP_X_HASHCOD_JUPYTER_WORKSPACE']
    )) {
        http_response_code(409);
        header('Content-Type: application/json; charset=utf-8');
        header('Cache-Control: no-store');
        echo '{"ok":false,"error":"La cuenta cambió. Recarga Jupyter MFA antes de continuar."}';
        exit;
    }
    accountAddonGuard('jupyter');
    platformPaidGuard();
}
if (str_starts_with($bootstrapSyncPath, '/api/')) {
    $siblingOrigin = strtolower((string)($_SERVER['HTTP_ORIGIN'] ?? ''));
    $siblingHost = $siblingOrigin !== '' ? (string)parse_url($siblingOrigin, PHP_URL_HOST) : '';
    $ownHost = strtolower((string)preg_replace('/:\d+$/', '', (string)($_SERVER['HTTP_HOST'] ?? '')));
    if (($_SERVER['HTTP_SEC_FETCH_SITE'] ?? '') === 'same-site' || ($siblingHost !== '' && $siblingHost !== $ownHost && str_ends_with($siblingHost, '.' . $ownHost))) {
        http_response_code(403);
        header('Content-Type: application/json; charset=utf-8');
        header('Cache-Control: no-store');
        echo '{"ok":false,"code":"sibling_origin","error":"La API de la plataforma no acepta peticiones desde los servidores de usuarios."}';
        exit;
    }
}
// The receiver owns both scoped local-client tokens and normal account/plan/policy checks.
if (in_array($bootstrapSyncPath, ['/api/minired/status', '/api/minired/package', '/api/minired/connection', '/api/minired/feedback', '/api/predecir-rol', '/api/exportar-yaml-aprendido', '/api/desplegar', '/api/v1/predict'], true)) {
    require_once __DIR__ . '/minired-api.php';
    miniredApiServe($bootstrapSyncPath);
    exit;
}
// Magpie's opaque frame uses short-lived capabilities instead of Hashcod cookies.
// The original OpenDesign runs on each user's separate instance origin.
if ($bootstrapSyncPath === '/api/open-design' || $bootstrapSyncPath === '/apps/open-design/' || $bootstrapSyncPath === '/apps/open-design') {
    require_once __DIR__ . '/open-design-app.php';
    if ($bootstrapSyncPath === '/api/open-design') openDesignApiServe();
    else openDesignAppServe();
    exit;
}
// Its controller applies its own sandbox/CORS headers; the issuer uses normal Pro/account guards.
if ($bootstrapSyncPath === '/api/magpie' || strpos($bootstrapSyncPath, '/apps/magpie/') === 0) {
    require_once __DIR__ . '/magpie-app.php';
    if ($bootstrapSyncPath === '/api/magpie') magpieApiServe();
    else {
        $magpieQuery = parse_url($bootstrapRequestUri, PHP_URL_QUERY);
        magpieAppServe($bootstrapSyncPath . (is_string($magpieQuery) && $magpieQuery !== '' ? '?' . $magpieQuery : ''));
    }
    exit;
}
// Only certificate verification/revocation listing are public read-only routes.
if (in_array($bootstrapSyncPath, ['/api/hashcod-review/verify', '/api/hashcod-review/revoked'], true)) {
    $_SERVER['HASHCOD_REVIEW_PUBLIC'] = basename($bootstrapSyncPath);
    $_SERVER['REQUEST_URI'] = '/api/admin-device/status';
    require __DIR__ . '/hashcod-review.php';
    exit;
}
if ($bootstrapSyncPath === '/api/platform-requests') {
    // Polled status view; it shares the non-interactive polling bucket and applies the period/consent guards itself.
    $_SERVER['REQUEST_URI'] = '/api/admin-device/status';
    require __DIR__ . '/platform-requests-api.php';
    exit;
}
if ($bootstrapSyncPath === '/api/policy-consent') {
    // Acceptance precedes every other feature; it uses the non-interactive polling bucket.
    $_SERVER['REQUEST_URI'] = '/api/admin-device/status';
    require __DIR__ . '/policy-consent-api.php';
    exit;
}
if ($bootstrapSyncPath === '/api/files-cli') {
    // Comando de terminal de Files: el terminal llega sin cookies, con su token (Bearer); la web, con su sesión. hashcod-files-cli-api.php
    $_SERVER['REQUEST_URI'] = '/api/admin-device/status';
    require __DIR__ . '/hashcod-files-cli-api.php';
    exit;
}
if ($bootstrapSyncPath === '/npm/hashcod-files.tgz' || $bootstrapSyncPath === '/npm/hashcod-files-1.0.0.tgz') {
    // El paquete npm del comando, servido por la propia plataforma (npx -y https://<dominio>/npm/hashcod-files.tgz).
    require_once __DIR__ . '/hashcod-files-cli-lib.php';
    hfcliServeTarball();
}
if ($bootstrapSyncPath === '/api/account-qr') {
    // QR de cuenta: emitir (sesión), abrir el escaneo (sin sesión) y validar (sesión de la misma cuenta). Antes de cualquier período:
    // el móvil que escanea puede no haber entrado nunca a la plataforma.
    $_SERVER['REQUEST_URI'] = '/api/admin-device/status';
    require __DIR__ . '/account-qr-api.php';
    exit;
}
if ($bootstrapSyncPath === '/api/platform-auth') {
    // Accounts (Supabase Auth): reachable before any period or account exists; the API applies its own tighter limits.
    $_SERVER['REQUEST_URI'] = '/api/admin-device/status';
    require __DIR__ . '/platform-auth-api.php';
    exit;
}
if ($bootstrapSyncPath === '/api/platform-period') {
    // Use the existing non-interactive polling bucket; keep IP/threat controls.
    $_SERVER['REQUEST_URI'] = '/api/admin-device/status';
    require __DIR__ . '/platform-period-api.php';
    exit;
}
if ($bootstrapSyncPath === '/api/platform-subscription') {
    $_SERVER['REQUEST_URI'] = '/api/admin-device/status';
    require __DIR__.'/platform-subscription-api.php';
    exit;
}
if ($bootstrapSyncPath === '/api/platform-visits') {
    // The activity graph below the calendar: reachable before any period exists, keyed by its own
    // anonymous visitor cookie, so every page load counts, not only paid or logged-in ones.
    $_SERVER['REQUEST_URI'] = '/api/admin-device/status';
    require __DIR__ . '/platform-visits-api.php';
    exit;
}
if ($bootstrapSyncPath === '/api/pro/cedula') {
    // Hashcod Pro (EntryCheckout): verifica la cédula dominicana (dígito verificador + registro de la DGII) antes de pagar,
    // reachable before any period exists like the rest of the checkout (pro-cedula-api.php, docs/PRO_CEDULA.md).
    $_SERVER['REQUEST_URI'] = '/api/admin-device/status';
    require __DIR__ . '/pro-cedula-api.php';
    exit;
}
if ($bootstrapSyncPath === '/api/speedtest') {
    // Velocidad de internet (al lado de «Inicio»): bajada, subida y latencia contra este servidor; no guarda nada. speedtest-api.php
    $_SERVER['REQUEST_URI'] = '/api/admin-device/status';
    require __DIR__ . '/speedtest-api.php';
    exit;
}
if ($bootstrapSyncPath === '/api/ai-chat-gate') {
    // Chat de IA de la barra de la página de comienzo: el relevo (ai-relay/, en Go) pregunta aquí si la visita tiene sesión.
    $_SERVER['REQUEST_URI'] = '/api/admin-device/status';
    require __DIR__ . '/ai-chat-gate.php';
    exit;
}
if ($bootstrapSyncPath === '/api/platform-journal') {
    // Bitácora diaria (debajo de Actividad): solo lectura, con el mismo visitante o la cuenta con sesión. platform-journal-api.php
    $_SERVER['REQUEST_URI'] = '/api/admin-device/status';
    require __DIR__ . '/platform-journal-api.php';
    exit;
}
if ($bootstrapSyncPath === '/api/platform-peak') {
    // Horas pico (la tarjeta de la pantalla principal): solo lectura, con el mismo dueño que la bitácora. platform-peak-api.php
    $_SERVER['REQUEST_URI'] = '/api/admin-device/status';
    require __DIR__ . '/platform-peak-api.php';
    exit;
}
if ($bootstrapSyncPath === '/api/ussd/config' || $bootstrapSyncPath === '/api/ussd/vincular') {
    // La tarjeta «Acceso USSD» (bajo «Tu límite»): vincular teléfono y PIN de la cuenta con sesión. platform-ussd-api.php
    $_SERVER['HASHCOD_USSD_PATH'] = $bootstrapSyncPath;
    $_SERVER['REQUEST_URI'] = '/api/admin-device/status';
    require __DIR__ . '/platform-ussd-api.php';
    exit;
}
if ($bootstrapSyncPath === '/api/platform-habit') {
    // «Tu hora en Hashcod» (el planificador en lugar del Mercado): plan, racha y asistencia con el reloj del servidor. platform-habit-api.php
    $_SERVER['REQUEST_URI'] = '/api/admin-device/status';
    require __DIR__ . '/platform-habit-api.php';
    exit;
}
if ($bootstrapSyncPath === '/api/platform-raas') {
    // RaaS pay-per-click pricing (EntryCheckout's RaaS tab, the activity graph's breakdown): reads the
    // same visitor cookie platform-visits issues, reachable before any period exists so the running
    // total is visible even while deciding whether to pay.
    $_SERVER['REQUEST_URI'] = '/api/admin-device/status';
    require __DIR__ . '/platform-raas-api.php';
    exit;
}
if ($bootstrapSyncPath === '/api/platform-invite') {
    // Creating an invite needs Hashcod Pro (checked inside); redeeming one must work for a brand-new,
    // anonymous visitor who has no period yet, so this is reachable before the generic guard too.
    $_SERVER['REQUEST_URI'] = '/api/admin-device/status';
    require __DIR__ . '/platform-invite-api.php';
    exit;
}
if ($bootstrapSyncPath === '/api/hashcod-file-code') {
    // Platform-generated file codes for Files uploads; checks Files access itself.
    $_SERVER['REQUEST_URI'] = '/api/admin-device/status';
    require __DIR__ . '/hashcod-file-code-api.php';
    exit;
}
if ($bootstrapSyncPath === '/api/hfm-qr') {
    $_SERVER['REQUEST_URI'] = '/api/admin-device/status';
    require __DIR__ . '/hfm-qr-api.php';
    exit;
}
if ($bootstrapSyncPath === '/api/hashcod-send') {
    // Hashcod Send (Toolbook slot 5-2): checks Toolbook access itself (platformPeriodGuard(true)) so the
    // error the tool shows is its own; uploads, owner actions and code lookups are rate limited inside.
    $_SERVER['REQUEST_URI'] = '/api/admin-device/status';
    require __DIR__ . '/hashcod-send-api.php';
    exit;
}
if ($bootstrapSyncPath === '/api/hatch-share') {
    // Creating a share needs Hashcod Pro, checked inside via platformPaidGuard(); reachable before the
    // generic period guard so the API's own guard produces the real error message.
    $_SERVER['REQUEST_URI'] = '/api/admin-device/status';
    require __DIR__ . '/hatch-share-api.php';
    exit;
}
if ($bootstrapSyncPath === '/api/pdf-launch') {
    require __DIR__ . '/pdf-launch-api.php';
    exit;
}
if ($bootstrapSyncPath === '/api/floci-console' || $bootstrapSyncPath === '/cloud-services' || str_starts_with($bootstrapSyncPath, '/cloud-services/')) {
    require __DIR__ . '/floci-console-api.php';
    exit;
}
if ($bootstrapSyncPath === '/api/hashcod-cloud') {
    // Hashcod Cloud: browsing/opening the tool is free (reachable before any period exists); only
    // ?action=upload requires real Hashcod Pro, checked inside via platformPaidGuard().
    $_SERVER['REQUEST_URI'] = '/api/admin-device/status';
    require __DIR__ . '/hashcod-cloud-api.php';
    exit;
}
// Only entrance proofs and runtime security configuration may precede selection.
$periodBootstrapRoute = in_array($bootstrapSyncPath, ['/api/code-access', '/api/mldsa-access', '/api/pqc-actions', '/api/admin-device/status', '/api/admin-device/key-challenge', '/api/admin-device/key', '/api/admin-device/passkey-challenge', '/api/admin-device/passkey', '/api/admin-device/passkey-register-options', '/api/admin-device/passkey-register', '/api/admin-device/passkeys', '/api/admin-device/passkey-remove', '/api/admin-device/action-challenge', '/api/admin-device/action', '/api/admin-device/audit', '/api/admin/user-stats', '/api/admin/accounts', '/api/admin/account-delete', '/api/admin/raas-spend', '/api/admin/raas-payment', '/api/admin/raas-prices', '/api/admin/search', '/api/admin/search-answer', '/api/admin/dokploy', '/api/public/overview', '/api/admin/sessions', '/api/admin/pro-grant', '/api/admin/pro-revoke', '/api/admin/addon-grant', '/api/admin/addon-revoke', '/api/admin/ai-requests', '/api/admin/ai-request-decide', '/api/admin/uploaded-files', '/api/admin/uploaded-file', '/api/admin/factory-gate', '/api/admin/rental-codes', '/api/admin/opencriptg-gate', '/api/admin/ccs', '/api/admin/inbox-send', '/api/admin/consigna', '/api/admin/notify', '/api/admin/mrn', '/api/admin/dgii-listado', '/api/admin/minired', '/api/inbox', '/api/issue-tickets', '/api/hashcod-tokenization', '/hashcod-tokenization.php', '/api/nodes', '/api/nodes/agent', '/api/nodes/report', '/api/admin/nodes', '/api/admin/node', '/api/admin/node-reports', '/api/admin/node-report', '/api/ai-access', '/api/ai-access/request', '/api/ai-access/status', '/api/intake', '/api/admin/intake', '/api/admin/intake/open', '/api/admin/intake/file', '/api/admin/intake/key', '/api/admin/intake/delete', '/api/cloudflare/turnstile/config', '/api/hashcod-builder-review', '/api/twindesk'], true)   // the builder's review link is its own credential: no platform period; twindesk checks auth itself (signed-in account for issue/status, the pairing code/device token for the Android app's claim/signal, which has no Hashcod cookies at all)
    // Public verification of printed constancias (QR / hcod verify) must work for anyone, without a platform period.
    || preg_match('~^/api/constancia/public/HC-\d{4}-\d{6}(?:\.cod)?$~', $bootstrapSyncPath) === 1
    || $bootstrapSyncPath === '/api/constancia/ledger-head'   // public ledger anchor: anyone can verify it without this server
    // Constancias: accounts see their own (signed-in account) and everything else is admin-only; constancia.php checks both itself.
    || str_starts_with($bootstrapSyncPath, '/api/constancia/')
    || in_array($bootstrapSyncPath, ['/api/admin/market', '/api/hashcod-market'], true)
    || $bootstrapSyncPath === '/api/neural/webhook';   // GitHub activity for the mini neural net: not a user; authenticated by its own HMAC signature
if (!$periodBootstrapRoute && preg_match('~^/(?:api/|hashcod-(?:workspace|file-vault|sync\.php)|toolbox-secure\.php)~', $bootstrapSyncPath)) {
    require_once __DIR__ . '/platform-period-lib.php';
    // drawDB (AGPL-3.0), its share backend and the agent workspace (the user pays their own provider) are open to every active platform period, free or Pro.
    platformPeriodGuard(!in_array($bootstrapSyncPath, ['/api/hashcod-tokenization', '/hashcod-tokenization.php', '/api/hashcod-review', '/api/hashcod-comments', '/api/neural/sesion', '/api/neural/estado'], true) && !in_array($bootstrapSyncPath, ['/api/hashcod-builder', '/api/hashcod-shared-storage', '/api/hashcod-craft', '/api/toolbook', '/api/toolbook/avatar', '/api/gitdock'], true) && strpos($bootstrapSyncPath, '/api/drawdb-share/') !== 0 && strpos($bootstrapSyncPath, '/api/pi-agent/') !== 0,
        // peak hours (platform-peak-lib.php): every tool route stops in a TBU pause and slows in ERDT, except the autosave of the
        // user's own work (workspace state, blobs, images, sync), so nothing already written is lost
        preg_match('~^/hashcod-(?:workspace|sync\.php)~', $bootstrapSyncPath) !== 1);
}
// La tooldock de la Toolbook (repositorios de GitHub y bloques de código de cada persona): cualquier sesión activa, gratis o Premium+.
if ($bootstrapSyncPath === '/api/toolbook' || $bootstrapSyncPath === '/api/toolbook/avatar') { require __DIR__ . '/toolbook-dock-api.php'; exit; }
// La ventanita GitDock del MCSI skill-creation (tokens, subir y abrir recursos): cualquier cuenta con sesión. gitdock-api.php
if ($bootstrapSyncPath === '/api/gitdock') { require_once __DIR__ . '/gitdock-api.php'; gitdockAccountServe(); }
// The policy is a public HTML page, including old .php bookmarks. Normalize
// only these exact aliases before the generic PHP-file denial. The full web
// security bootstrap still runs; private PHP files remain inaccessible.
$bootstrapPrivacyRoute = in_array($bootstrapSyncPath, [
    '/privacy', '/privacy/', '/privacy.php', '/politica', '/politica/',
    '/politica-de-privacidad', '/politica-de-privacidad/',
], true);
$bootstrapPrivacyQuery = parse_url($bootstrapRequestUri, PHP_URL_QUERY);
$bootstrapPrivacySuffix = is_string($bootstrapPrivacyQuery) && $bootstrapPrivacyQuery !== ''
    ? '?' . $bootstrapPrivacyQuery : '';
if ($bootstrapPrivacyRoute) {
    $_SERVER['REQUEST_URI'] = '/privacy' . $bootstrapPrivacySuffix;
}
if (in_array($bootstrapSyncPath, ['/download-local-version', '/download-local-version.php'], true)) {
    require __DIR__ . '/download-local-version.php';
    exit;
}

// Background controllers are deliberate public entrypoints. The generic security
// layer denies direct *.php paths and its normal API bucket may trigger an
// interactive Turnstile challenge for legitimate polling/verification requests.
// Normalize these isolated controllers to the existing high-frequency,
// non-interactive status bucket before their own security bootstrap runs. Hard IP
// threat blocks remain active, while write authorization stays inside each
// controller (Windows Hello / Dilithium-5 / authenticated account as applicable).
$bootstrapController = null;
if (str_starts_with($bootstrapSyncPath, '/api/skill-chat/')) {
    $_SERVER['HASHCOD_SKILL_CHAT_PATH'] = substr($bootstrapSyncPath, strlen('/api/skill-chat'));
    $bootstrapController = __DIR__ . '/hashcod-skill-chat.php';
} elseif ($bootstrapSyncPath === '/api/hashcod-review') {
    $bootstrapController = __DIR__ . '/hashcod-review.php';
} elseif (in_array($bootstrapSyncPath, ['/api/hashcod-tokenization', '/hashcod-tokenization.php'], true)) {
    $bootstrapController = __DIR__ . '/hashcod-tokenization.php';
} elseif (in_array($bootstrapSyncPath, ['/api/nodes', '/api/nodes/agent', '/api/nodes/report'], true)) {
    // Hashcod servers: the account's own (signed-in session) and the local agent (its server token). Admin routes below.
    $_SERVER['HASHCOD_NODES_PATH'] = $bootstrapSyncPath;
    $bootstrapController = __DIR__ . '/hashcod-nodes-api.php';
} elseif ($bootstrapSyncPath === '/api/issue-tickets') {
    // Issue ticket: solo lectura de los tickets sellados de la cuenta con sesión (el administrador: todos). issue-tickets-api.php
    $bootstrapController = __DIR__ . '/issue-tickets-api.php';
} elseif ($bootstrapSyncPath === '/api/inbox') {
    // Buzón: solo el de la cuenta con sesión iniciada (inbox-api.php, docs/INBOX.md).
    $bootstrapController = __DIR__ . '/inbox-api.php';
} elseif ($bootstrapSyncPath === '/api/sherlock') {
    // Sherlock: usernames across social networks, the original CLI in a background job (sherlock-lib.php).
    $bootstrapController = __DIR__ . '/sherlock-api.php';
} elseif ($bootstrapSyncPath === '/api/mailflare') {
    // Mailflare: the platform's mail (the unmodified upstream app runs as its own service; mailflare-lib.php).
    $bootstrapController = __DIR__ . '/mailflare-api.php';
} elseif ($bootstrapSyncPath === '/api/cloudroom') {
    // Cloudroom: the account's own Cloudroom core, relayed safely (cloudroom-lib.php).
    $bootstrapController = __DIR__ . '/cloudroom-api.php';
} elseif (in_array($bootstrapSyncPath, ['/hashcod-sync.php', '/api/hashcod-sync'], true)) {
    $bootstrapController = __DIR__ . '/hashcod-sync.php';
} elseif (in_array($bootstrapSyncPath, ['/toolbox-secure.php', '/api/toolbox-secure'], true)) {
    $bootstrapController = __DIR__ . '/toolbox-secure.php';
} elseif (in_array($bootstrapSyncPath, ['/hashcod-file-vault.php', '/api/hashcod-file-vault'], true)) {
    $bootstrapController = __DIR__ . '/hashcod-file-vault.php';
} elseif (in_array($bootstrapSyncPath, ['/hashcod-file-vault-fast-upload.php', '/api/hashcod-file-vault-fast-upload'], true)) {
    $bootstrapController = __DIR__ . '/hashcod-file-vault-fast-upload.php';
} elseif ($bootstrapSyncPath === '/api/hashcod-file-text') {
    // «hashcod ver "archivo"» (Hashcod Command): convierte a texto un archivo ya abierto con su código; no guarda nada.
    $bootstrapController = __DIR__ . '/hashcod-file-text.php';
} elseif (in_array($bootstrapSyncPath, ['/api/hashcod-shared-files', '/api/hashcod-shared-upload', '/api/hashcod-shared-state', '/api/hashcod-shared-text-editor', '/api/hashcod-shared-storage', '/api/hashcod-builder', '/api/hashcod-builder-review'], true)) {
    $bootstrapController = __DIR__ . '/hashcod-shared-cloud.php';
}
if ($bootstrapController !== null) {
    if (is_string($bootstrapSyncPath) && (str_starts_with($bootstrapSyncPath, '/api/hashcod-shared-') || in_array($bootstrapSyncPath, ['/api/hashcod-builder', '/api/hashcod-builder-review'], true))) {
        $_SERVER['HASHCOD_SHARED_ROUTE'] = $bootstrapSyncPath;
    }
    $bootstrapQuery = parse_url($bootstrapRequestUri, PHP_URL_QUERY);
    $_SERVER['REQUEST_URI'] = '/api/admin-device/status'
        . (is_string($bootstrapQuery) && $bootstrapQuery !== '' ? '?' . $bootstrapQuery : '');
    require $bootstrapController;
    exit;
}

// ML-DSA-87 challenge/signature endpoint must run before the generic web
// bootstrap. The unauthenticated gate needs this route to prove possession of
// the private key; rate limiting and signature validation remain in the API.
if ($bootstrapSyncPath === '/api/pqc-actions') {
    require __DIR__ . '/pqc-actions.php';
    exit;
}
if ($bootstrapSyncPath === '/api/code-access') {
    require __DIR__ . '/code-access-api.php';
    exit;
}

// This endpoint authorizes only Crystalsin and uses its own signed challenge.
if ($bootstrapSyncPath === '/api/crystalsin-access') {
    require __DIR__ . '/crystalsin-access.php';
    exit;
}

// Optional strict mode: when enabled, every state-changing same-origin request
// must carry a short-lived permit minted by an ML-DSA-87-signed action receipt.
pqaRequirePermitForMutation($bootstrapSyncPath);

if ($bootstrapSyncPath === '/api/mldsa-access') {
    require __DIR__ . '/mldsa-access-api.php';
    exit;
}
if ($bootstrapSyncPath === '/api/hashcod-coupon') {
    require __DIR__ . '/coupon-system.php';
    exit;
}
if ($bootstrapSyncPath === '/api/hashcod-text-editor') {
    require __DIR__ . '/hashcod-text-editor.php';
    exit;
}
// Saved comments is a background JSON controller. Route it before the generic
// web bootstrap so polling/saving cannot be replaced by an interactive security
// challenge. The controller keeps its own client validation and rate limiting.
// Mini neural network: background JSON controller with its own origin checks, rate limits and (webhook) HMAC signature.
if (preg_match('~^/api/neural/(?:estado|sesion|webhook)$~', (string)$bootstrapSyncPath) === 1) {
    require __DIR__ . '/hashcod-neural.php';
    exit;
}
// HIN card crypto: sign a card package with ML-DSA-87 (Dilithium-5) and let a QR scan re-verify + activate it.
if (preg_match('~^/api/hin/(?:sign-card|activate-card)$~', (string)$bootstrapSyncPath) === 1) {
    require __DIR__ . '/hin-card-api.php';
    exit;
}
// Export a HIN network as a single signed .zip (card.svg + hin-package.json).
if ($bootstrapSyncPath === '/api/hin/export-package') {
    require __DIR__ . '/hin-package-api.php';
    exit;
}
// Train a HIN network on its demo dataset, optionally pruning with Optimal Brain Damage / Optimal Brain Surgeon.
if ($bootstrapSyncPath === '/api/hin/train') {
    require __DIR__ . '/hin-train-api.php';
    exit;
}
if ($bootstrapSyncPath === '/api/markdown-tools') {
    require __DIR__ . '/markdown-tools-api.php';
    exit;
}
// Entry gate for the HIN Factory: checks a human-typed code against the rotating ML-DSA-87-derived
// code for the current 5-minute window (generated/displayed to the administrator at /api/admin/factory-gate).
if ($bootstrapSyncPath === '/api/hin/gate-check') {
    require __DIR__ . '/hin-gate-api.php';
    exit;
}
if ($bootstrapSyncPath === '/api/hashcod-comments') {
    require __DIR__ . '/hashcod-comments.php';
    exit;
}
// Entry ProductCard editor verification must be reachable from the public
// pre-platform wizard. It performs its own same-origin checks and rate limiting.
if ($bootstrapSyncPath === '/api/entry-product-editor') {
    require __DIR__ . '/entry-product-editor.php';
    exit;
}
// Per-device usage metrics are needed by the public entry wizard and the
// platform tracker. The controller validates same-origin/XHR writes itself.
if ($bootstrapSyncPath === '/api/device-usage') {
    require __DIR__ . '/device-usage.php';
    exit;
}
// TwinDesk pairing (issue/status): signed-in accounts only, checked inside the controller.
if ($bootstrapSyncPath === '/api/twindesk') {
    require __DIR__ . '/twindesk-api.php';
    exit;
}

// Old public landing bookmarks must reach the same rendered document in
// desktop/PHP as Railway. Normalize only these exact aliases; all other PHP
// files still pass through the generic denial and every security check.
if (in_array($bootstrapSyncPath, ['/index.php', '/index.html'], true)) {
    $landingQuery = parse_url($bootstrapRequestUri, PHP_URL_QUERY);
    $_SERVER['REQUEST_URI'] = '/'
        . (is_string($landingQuery) && $landingQuery !== '' ? '?' . $landingQuery : '');
}

securityBootstrap('web');

if ($bootstrapPrivacyRoute) {
    $privacyPrefix = substr($bootstrapRawPath, 0, strlen($bootstrapRawPath) - strlen($bootstrapSyncPath));
    $privacyCanonical = $privacyPrefix . '/privacy';
    if ($bootstrapRawPath !== $privacyCanonical) {
        header('Cache-Control: no-store');
        header('Location: ' . $privacyCanonical . $bootstrapPrivacySuffix, true, 308);
        exit;
    }
}

// The public batch verification API is meant for other origins (integrators): its preflight allows any origin,
// without credentials. Every other route keeps the allowlisted CORS from security.php.
if ($_SERVER['REQUEST_METHOD'] === 'OPTIONS' && parse_url((string)$_SERVER['REQUEST_URI'], PHP_URL_PATH) === '/api/constancia/public/verify-batch') {
    header_remove('Access-Control-Allow-Credentials');
    header('Access-Control-Allow-Origin: *');
    header('Access-Control-Allow-Methods: POST, OPTIONS');
    header('Access-Control-Allow-Headers: Content-Type, Authorization');
    header('Access-Control-Max-Age: 600');
    http_response_code(204);
    exit;
}
if ($_SERVER['REQUEST_METHOD'] === 'OPTIONS') {
    http_response_code(204);
    exit;
}

$rawUri = parse_url($_SERVER['REQUEST_URI'], PHP_URL_PATH);
$rawUri = is_string($rawUri) ? $rawUri : '/';
$uri = preg_replace('#^/(?:l8|l8-codespace)(?=/|$)#i', '', $rawUri);
if ($uri === '' || $uri === false) $uri = '/';

// Farm.js-style runtime primitives: dependency-aware health probes and secret-protected cron tasks (see backend-runtime.php).
if (strpos($uri, '/health/') === 0 || strpos($uri, '/_cron/') === 0) {
    require_once __DIR__ . '/backend-runtime.php';
    if (hashcodHealthServe($uri) || hashcodCronServe($uri)) exit;
}

// Hashcod Bash (Bash + bash-it inside the user's browser) app files, behind any active platform period (see bash-app.php).
if ($uri === '/apps/bash' || strpos($uri, '/apps/bash/') === 0) {
    require_once __DIR__ . '/bash-app.php';
    if (bashAppServe($uri)) exit;
}

// OpencriptG › Consigna: el enlace público de lo guardado (el que lleva el QR). Sin sesión ni periodo: la firma de 80 bits del enlace es la
// credencial (hashcod-consigna-lib.php, docs/OPENCRIPTG_CONSIGNA.md); una firma que no coincide da 404 sin consultar FileCodeBox.
if (preg_match('~^/c/([A-Z0-9]{4,12})\.([a-z2-7]{16})$~', $uri, $consignaMatch) === 1) {
    require_once __DIR__ . '/hashcod-consigna-lib.php';
    consignaServe($consignaMatch[1], $consignaMatch[2]);
    exit;
}
if ($uri === '/json/opencriptg') {
    require __DIR__ . '/opencriptg-json-view.php';
    exit;
}

// Hashcod · Jupyter: JupyterLab in the user's browser (JupyterLite + Pyodide) at /jupyter/ (see jupyter-app.php).
if ($uri === '/jupyter' || strpos($uri, '/jupyter/') === 0) {
    require_once __DIR__ . '/jupyter-app.php';
    if (jupyterAppServe($uri)) exit;
}

// Hashcod · Ubuntu (real Ubuntu Server VM on the user's own computer via Multipass + the local agent) app files (see ubuntu-app.php).
if ($uri === '/apps/ubuntu' || strpos($uri, '/apps/ubuntu/') === 0) {
    require_once __DIR__ . '/ubuntu-app.php';
    if (ubuntuAppServe($uri)) exit;
}

// PdfCraft (PDF reader/editor with signing, compiled to WebAssembly), behind any active platform period (see pdfcraft-app.php).
if ($uri === '/apps/pdfcraft' || strpos($uri, '/apps/pdfcraft/') === 0) {
    require_once __DIR__ . '/pdfcraft-app.php';
    if (pdfcraftAppServe($uri)) exit;
}

// WordCraft (Word-style word processor compiled to WebAssembly) app files, behind any active platform period (see wordcraft-app.php).
if ($uri === '/apps/wordcraft' || strpos($uri, '/apps/wordcraft/') === 0) {
    require_once __DIR__ . '/wordcraft-app.php';
    if (wordcraftAppServe($uri)) exit;
}

// OCR scanner (Tesseract in the user's browser) app files, behind any active platform period (see ocr-app.php).
if ($uri === '/apps/ocr' || strpos($uri, '/apps/ocr/') === 0) {
    require_once __DIR__ . '/ocr-app.php';
    if (ocrAppServe($uri)) exit;
}

// Visual site builder app files, behind any active platform period (see builder-app.php).
if ($uri === '/apps/builder' || strpos($uri, '/apps/builder/') === 0) {
    require_once __DIR__ . '/builder-app.php';
    if (builderAppServe($uri)) exit;
}

// Review page of the visual builder: public, the link's secret (in the URL fragment) is the credential (see builder-app.php).
if ($uri === '/builder-review' || strpos($uri, '/builder-review/') === 0) {
    require_once __DIR__ . '/builder-app.php';
    if (builderReviewServe($uri)) exit;
}

// Espacio de agentes (PI-Desktop look) app files, behind any active platform period (see pi-app.php).
if ($uri === '/apps/pi' || strpos($uri, '/apps/pi/') === 0) {
    require_once __DIR__ . '/pi-app.php';
    if (piAppServe($uri)) exit;
}

// OpenCode (dark chat UI + agent loop in a browser VM, Toolbook slot 3-4) app files, behind any active platform period (see opencode-app.php).
if ($uri === '/apps/opencode' || strpos($uri, '/apps/opencode/') === 0) {
    require_once __DIR__ . '/opencode-app.php';
    if (opencodeAppServe($uri)) exit;
}

// drawDB (AGPL-3.0) app files and its source offer, behind the Pro-period guard (see drawdb-app.php).
if ($uri === '/apps/drawdb' || strpos($uri, '/apps/drawdb/') === 0) {
    require_once __DIR__ . '/drawdb-app.php';
    if (drawdbServe($uri)) exit;
}

// Digital source type vocabulary referenced (over https) by the content credentials.
if ($uri === '/vocab/digital-source-type') {
    require_once __DIR__ . '/constancia-content-credential.php';
    constanciaDigitalSourceVocab();
    exit;
}

// Verification SDK downloads (npm tarball, Python wheel, single-file module), built from sdk/ on request.
if (strpos($uri, '/sdk/') === 0) {
    require_once __DIR__ . '/constancia-sdk.php';
    if (constanciaSdkServe($uri)) exit;
}

// Constancia verification page and issuer DID document: public by design (QR codes and did:web resolvers).
if ($uri === '/.well-known/did.json' || $uri === '/constancias' || $uri === '/verificar-lote' || $uri === '/verificar-manifiesto' || $uri === '/integraciones' || $uri === '/transparencia' || preg_match('~^/(?:verify/HC-\d{4}-\d{6}|badge/HC-\d{4}-\d{6}\.svg)$~', $uri) === 1) {
    require __DIR__ . '/constancia.php';
    constanciaServePublic($uri);
    exit;
}

// Android App Links verification for the TwinDesk companion app: lets a tap on the pairing link
// (re-scanning the QR, or the "Abrir en la app" button on twindesk-pair-page.php) open the
// installed app directly instead of the browser landing page. The fingerprint must match whatever
// APK twindesk-download.php actually serves (see that file's header comment).
// RFC 9116. Caddy does not serve .txt as a static file, so PHP does, including the desktop router.
if ($uri === '/.well-known/security.txt' || $uri === '/.well-known/security-policy.txt') {
    $securityText = __DIR__ . $uri;
    if (!in_array($_SERVER['REQUEST_METHOD'] ?? 'GET', ['GET', 'HEAD'], true)) {
        http_response_code(405);
        header('Allow: GET, HEAD');
        header('Content-Type: text/plain; charset=utf-8');
        echo "Method Not Allowed\n";
        exit;
    }
    if (!is_file($securityText)) {
        http_response_code(404);
        header('Content-Type: text/plain; charset=utf-8');
        echo "Not Found\n";
        exit;
    }
    header('Content-Type: text/plain; charset=utf-8');
    header('Cache-Control: public, max-age=86400');
    header('X-Content-Type-Options: nosniff');
    if (($_SERVER['REQUEST_METHOD'] ?? 'GET') !== 'HEAD') readfile($securityText);
    exit;
}

if ($uri === '/.well-known/assetlinks.json') {
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: public, max-age=3600');
    header('X-Content-Type-Options: nosniff');
    echo json_encode([[
        'relation' => ['delegate_permission/common.handle_all_urls'],
        'target' => [
            'namespace' => 'android_app',
            'package_name' => 'dev.hashcodcodespace.twindesk',
            'sha256_cert_fingerprints' => ['CA:70:62:60:6A:4C:2A:96:80:F5:E2:50:81:89:EA:4F:3B:3D:4E:DE:4F:A3:C4:D0:E2:1F:E9:1E:1F:6D:2D:10'],
        ],
    ]], JSON_PRETTY_PRINT);
    exit;
}

// TwinDesk companion APK (committed in twindesk-android/dist/, no server build step).
if ($uri === '/twindesk/app.apk') {
    require __DIR__ . '/twindesk-download.php';
    exit;
}

// AI access requests (public, rate limited, grants nothing: the administrator approves from the admin page). See ai-access-lib.php.
if (in_array($uri, ['/api/ai-access', '/api/ai-access/request', '/api/ai-access/status'], true)) {
    require_once __DIR__ . '/ai-access-lib.php';
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store');
    $aiMethod = $_SERVER['REQUEST_METHOD'] ?? 'GET';
    $aiReply = static function (array $body, int $status = 200): void { http_response_code($status); echo json_encode($body, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES); exit; };
    if ($uri === '/api/ai-access') {
        if ($aiMethod !== 'GET') $aiReply(['ok' => false, 'error' => 'Método no permitido'], 405);
        $aiReply(['ok' => true] + aiAccessGuide(rtrim((string)envValue('PUBLIC_BASE_URL', 'https://hashcodcodespace.dev'), '/')));
    }
    if ($aiMethod !== 'POST') $aiReply(['ok' => false, 'error' => 'Método no permitido'], 405);
    $aiRate = $uri === '/api/ai-access/request' ? securityRateAllowSliding('ai_access_request', 5, 3600) : securityRateAllowSliding('ai_access_status', 30, 60);
    if (empty($aiRate['allowed'])) { header('Retry-After: ' . (int)($aiRate['retry_after'] ?? 60)); $aiReply(['ok' => false, 'code' => 'rate_limited', 'error' => 'Demasiados intentos. Espera un poco.'], 429); }
    $aiRaw = file_get_contents('php://input', false, null, 0, 4097);
    $aiIn = is_string($aiRaw) && strlen($aiRaw) <= 4096 ? json_decode($aiRaw, true) : null;
    if (!is_array($aiIn)) $aiReply(['ok' => false, 'error' => 'Envía un JSON válido de hasta 4 KB.'], 400);
    if ($uri === '/api/ai-access/request') {
        [$aiFields, $aiError] = aiAccessValidate($aiIn);
        if ($aiFields === null) $aiReply(['ok' => false, 'error' => $aiError], 400);
        $aiOut = aiAccessSubmit($aiFields, time());
        if (!$aiOut['ok']) $aiReply(['ok' => false, 'error' => $aiOut['error']], $aiOut['status']);
        $aiReply(['ok' => true, 'id' => $aiOut['id'], 'secret' => $aiOut['secret'], 'status' => 'pending', 'next' => 'Guarda id y secret. Consulta POST /api/ai-access/status con ellos; el administrador debe aprobar tu acceso.']);
    }
    $aiStatus = aiAccessStatus(is_string($aiIn['id'] ?? null) ? $aiIn['id'] : '', is_string($aiIn['secret'] ?? null) ? $aiIn['secret'] : '');
    if ($aiStatus === null) $aiReply(['ok' => false, 'error' => 'Solicitud no encontrada.'], 404);
    $aiReply(['ok' => true] + $aiStatus);
}

// Entrega firmada (public, before signing in; rate limited, Turnstile when enabled): files and personal data for the administrator,
// encrypted with ML-KEM-1024 + AES-256-GCM and signed with ML-DSA-87 (Dilithium-5) on arrival. signed-intake-api.php
if ($uri === '/api/intake') { require_once __DIR__ . '/signed-intake-api.php'; intakeServePublic(); }

require_once __DIR__ . '/admin-device.php';
adminDeviceApi($uri);
// OpencriptG en el admin (docs/OPENCRIPTG_ADMIN.md): Caddy (forward_auth) pregunta aquí antes de cada petición a /admin/opencriptg/*.
// Misma comprobación que la página del panel (red autorizada + sesión/ticket de administrador); 2xx deja pasar, el resto no.
if ($uri === '/api/admin/opencriptg-gate') {
    header('Cache-Control: no-store, private');
    header('Vary: Cookie');
    if (adminCredentialAuthorized()) { http_response_code(204); exit; }
    $fwdMethod = strtoupper((string)($_SERVER['HTTP_X_FORWARDED_METHOD'] ?? 'GET'));
    $fwdDest = (string)($_SERVER['HTTP_SEC_FETCH_DEST'] ?? '');
    if ($fwdMethod === 'GET' && in_array($fwdDest, ['document', 'iframe'], true)) { header('Location: /', true, 302); exit; }
    adminJson(403, ['ok' => false, 'error' => 'Acceso administrativo restringido.']);
}
if (adminProtectedPath($uri)) adminRequire();
if ($uri === '/api/admin/ccs') { require_once __DIR__ . '/ccs-ipv6-lib.php'; ccsAdminApi(); exit; }
// Entrega firmada: list, verify + decrypt, files and delete. adminRequire() above already demands the admin ticket.
if (str_starts_with($uri, '/api/admin/intake')) { require_once __DIR__ . '/signed-intake-api.php'; intakeServeAdmin($uri); }

if (in_array($uri, ['/api/admin/market', '/api/hashcod-market'], true)) {
    require_once __DIR__ . '/hashcod-market-api.php';
    hashcodMarketServe($uri === '/api/admin/market');
}

// Dokploy: build and launch the users' platforms, one project per DNI account, through the Dokploy instance's API (docs/DOKPLOY.md).
if ($uri === '/api/admin/dokploy') { require_once __DIR__ . '/admin-dokploy-lib.php'; dokployApi(); exit; }

// Administrator search over every kind of request (BM25 + local embeddings + relation graph + local reranker; docs/ADMIN_SEARCH.md).
if ($uri === '/api/admin/search') { require_once __DIR__ . '/admin-search-answer-lib.php'; adminSearchApi(); exit; }
// The same retrieval, then related words, an enriched prompt and the platform's language model answering only from the retrieved requests.
if ($uri === '/api/admin/search-answer') { require_once __DIR__ . '/admin-search-answer-lib.php'; adminSearchAnswerApi(); exit; }

// Gasto RaaS de cada cuenta, todos los meses, desde la bitácora permanente (admin-raas-spend-lib.php). adminRequire() above already demands the admin ticket.
if ($uri === '/api/admin/raas-spend') { require_once __DIR__ . '/admin-raas-spend-lib.php'; adminRaasSpendApi(); exit; }
// Pagos RaaS: el administrador registra lo que cobró (o un ajuste) y la cuenta sale de la deuda (raas-debt-lib.php, docs/RAAS_DEBT.md).
if ($uri === '/api/admin/raas-payment') { require_once __DIR__ . '/admin-raas-spend-lib.php'; adminRaasPaymentApi(); exit; }
// Precios RaaS de cada herramienta: verlos y cambiarlos (rigen desde el cambio, nunca hacia atrás). Con la llave («raas-price»).
if ($uri === '/api/admin/raas-prices') { require_once __DIR__ . '/admin-raas-spend-lib.php'; adminRaasPricesApi(); exit; }

// Administrator accounts: list (newest first) and delete. adminRequire() above already demands the admin ticket; entering an account is NOT implemented here.
if (in_array($uri, ['/api/admin/accounts', '/api/admin/account-delete'], true)) {
    require_once __DIR__ . '/admin-accounts-lib.php';
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store, private');
    $method = $_SERVER['REQUEST_METHOD'] ?? 'GET';
    if ($uri === '/api/admin/accounts' && $method === 'GET') {
        $out = adminAccountsList();
        http_response_code($out['ok'] ? 200 : 503);
        echo json_encode($out, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
        exit;
    }
    if ($uri === '/api/admin/account-delete' && $method === 'POST') {
        $raw = file_get_contents('php://input', false, null, 0, 4097);
        $in = is_string($raw) && strlen($raw) <= 4096 ? json_decode($raw, true) : null;
        if (is_array($in)) adminRequireAction('account-delete', $in['id'] ?? '');   // with dual entry armed: a passkey proof for exactly this account
        $out = is_array($in) ? adminAccountsDelete((string)($in['id'] ?? ''), (string)($in['email'] ?? '')) : ['ok' => false, 'status' => 400, 'error' => 'Solicitud no válida.'];
        http_response_code($out['status']);
        echo json_encode(['ok' => $out['ok']] + ($out['ok'] ? [] : ['error' => $out['error']]), JSON_UNESCAPED_UNICODE);
        exit;
    }
    http_response_code(405);
    echo json_encode(['ok' => false, 'error' => 'Método no permitido']);
    exit;
}

// Buzón (docs/INBOX.md): cualquier herramienta de OpencriptG (dentro del panel) envía un resultado a UNA cuenta, sin tamaño máximo:
// {action: begin, id, email, item} → {action: chunk, upload, n, data} (trozos de 4 MB en orden) → {action: finish, upload}.
// adminRequire() arriba ya exige el administrador; además, misma página de origen, y al comenzar la cuenta debe existir con ese correo.
// OpencriptG › MRN (hashcod-mrn-lib.php, docs/OPENCRIPTG_MRN.md): crear mini redes en OpencriptG, guardarlas CIFRADAS con el code elegido
// (el sobre llega ya cifrado; la plataforma no puede abrirlo), asignarlas a una cuenta y proponer skills desde documentos (RAG).
// adminRequire() ya exige el administrador; además, misma página de origen; asignar pide la prueba de acción «minired-assign».
if ($uri === '/api/admin/mrn') {
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store, private');
    if (!function_exists('mldsaOriginAllowed')) require_once __DIR__ . '/mldsa-access.php';
    require_once __DIR__ . '/hashcod-mrn-lib.php';
    require_once __DIR__ . '/minired-client-auth.php';
    require_once __DIR__ . '/minired-api.php';
    $mrnAdmin = '00000000-0000-0000-0000-000000000000';
    $method = $_SERVER['REQUEST_METHOD'] ?? 'GET';
    try {
        if ($method === 'GET') {
            $rt = miniredPrivateProxy('status', null, $mrnAdmin);
            echo json_encode(['ok' => true, 'items' => mrnVaultItems(), 'docs' => mrnRagDocs(), 'runtime' => ($rt['status'] ?? 0) === 200,
                'rag' => ['engine' => mrnRagflowEnabled() ? 'RAGFlow' : (adminSearchModelsInstalled() ? 'BM25 + e5' : 'BM25'), 'ragflow' => mrnRagflowEnabled()]],
                JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
            exit;
        }
        if ($method !== 'POST') adminJson(405, ['ok' => false, 'error' => 'Método no permitido.']);
        if (!mldsaOriginAllowed() || strcasecmp((string)($_SERVER['HTTP_X_REQUESTED_WITH'] ?? ''), 'XMLHttpRequest') !== 0) adminJson(403, ['ok' => false, 'error' => 'Same-origin request required.']);
        $raw = file_get_contents('php://input', false, null, 0, 17 * 1024 * 1024 + 1);
        $in = is_string($raw) && strlen($raw) <= 17 * 1024 * 1024 ? json_decode($raw, true) : null;
        if (!is_array($in)) adminJson(400, ['ok' => false, 'error' => 'Solicitud no válida.']);
        $action = (string)($in['action'] ?? '');
        $id = (string)($in['id'] ?? '');
        if ($action === 'build') {   // entrena SIN publicar: la MRN vuelve a OpencriptG para cifrarse
            $roles = [];
            foreach (array_slice((array)($in['roles'] ?? []), 0, 64) as $r) {
                if (!is_array($r)) continue;
                $roles[] = ['nombre' => mrnClean((string)($r['nombre'] ?? ''), 80), 'skills' => array_values(array_slice(array_filter(array_map(fn($x) => mrnClean((string)$x, 60), (array)($r['skills'] ?? [])), fn($x) => $x !== ''), 0, 64)),
                    'comportamiento_a' => max(0.0, min(1.0, (float)($r['comportamiento_a'] ?? 0.5)))];
            }
            $r = miniredPrivateProxy('construir_mrn_a01', ['roles_skills' => ['roles' => $roles], 'epocas' => max(10, min(2000, (int)($in['epocas'] ?? 400)))], $mrnAdmin);
            if (($r['status'] ?? 0) !== 200 || empty($r['data']['ok'])) adminJson(in_array($r['status'] ?? 0, [400, 409, 422], true) ? 422 : 503, ['ok' => false, 'error' => (string)($r['data']['error'] ?? 'El servicio de mini redes no está disponible ahora.')]);
            echo $r['raw']; exit;   // tal cual: decodificar y volver a codificar convertiría roles_map {"0": …} en una lista
        }
        if ($action === 'store') {
            [$item, $err] = mrnVaultStore($in['envelope'] ?? null, is_array($in['summary'] ?? null) ? $in['summary'] : []);
            if ($item === null) adminJson(400, ['ok' => false, 'error' => $err]);
            if (function_exists('adminAuditAppend')) adminAuditAppend('mrn-store', ['id' => $item['id'], 'code' => $item['code']['fp']]);
            echo json_encode(['ok' => true, 'item' => $item], JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES); exit;
        }
        if ($action === 'envelope') {
            $env = mrnIdOk($id) ? mrnVaultEnvelope($id) : null;
            if ($env === null) adminJson(404, ['ok' => false, 'error' => 'MRN no encontrada.']);
            echo json_encode(['ok' => true, 'envelope' => $env], JSON_UNESCAPED_SLASHES); exit;
        }
        if ($action === 'delete') {
            if (!mrnIdOk($id) || !mrnVaultDelete($id)) adminJson(404, ['ok' => false, 'error' => 'MRN no encontrada.']);
            if (function_exists('adminAuditAppend')) adminAuditAppend('mrn-delete', ['id' => $id]);
            echo json_encode(['ok' => true]); exit;
        }
        if ($action === 'assign') {
            $owner = (string)($in['owner'] ?? ''); $email = (string)($in['email'] ?? '');
            $item = mrnIdOk($id) ? mrnVaultItem($id) : null;
            if ($item === null) adminJson(404, ['ok' => false, 'error' => 'MRN no encontrada.']);
            $meta = is_string($in['metadata_json'] ?? null) && strlen($in['metadata_json']) <= 4 * 1024 * 1024 ? json_decode($in['metadata_json'], false) : null;   // como objeto: sus mapas siguen siendo mapas
            if (!miniredUid($owner) || $email === '' || !is_string($in['model_base64'] ?? null) || !($meta instanceof stdClass)) adminJson(400, ['ok' => false, 'error' => 'Solicitud no válida.']);
            if (!mrnMatchesVault($item, $in['model_base64'])) adminJson(409, ['ok' => false, 'error' => 'La MRN descifrada no es la de este sobre.']);
            if (!function_exists('adminRequireAction')) require_once __DIR__ . '/admin-passkey-lib.php';
            adminRequireAction('minired-assign', $owner);
            require_once __DIR__ . '/admin-accounts-lib.php';
            $account = adminAccountsLoad($owner, $email);   // la cuenta existe y su correo coincide con el elegido
            if ($account['status'] !== 200) adminJson($account['status'], ['ok' => false, 'error' => $account['error']]);
            $r = miniredPrivateProxy('admin/publish', ['owner' => $owner, 'model_base64' => $in['model_base64'], 'metadata' => $meta], $mrnAdmin);
            if (($r['status'] ?? 0) !== 200 || empty($r['data']['ok'])) adminJson(in_array($r['status'] ?? 0, [400, 409, 422], true) ? 422 : 503, ['ok' => false, 'error' => (string)($r['data']['error'] ?? 'El servicio de mini redes no está disponible ahora.')]);
            mrnVaultAssigned($id, $owner, $email, $r['data']['version'] ?? null);
            if (function_exists('adminAuditAppend')) adminAuditAppend('mrn-assign', ['id' => $id, 'owner' => $owner]);
            echo json_encode(['ok' => true, 'version' => $r['data']['version'] ?? null, 'roles' => $r['data']['roles'] ?? [], 'email' => $email], JSON_UNESCAPED_UNICODE); exit;
        }
        if ($action === 'rag-add') {
            [$doc, $err] = mrnRagAdd((string)($in['name'] ?? ''), (string)($in['text'] ?? ''));
            if ($doc === null) adminJson(400, ['ok' => false, 'error' => $err]);
            echo json_encode(['ok' => true, 'doc' => $doc], JSON_UNESCAPED_UNICODE); exit;
        }
        if ($action === 'rag-delete') {
            if (!mrnIdOk($id) || !mrnRagDelete($id)) adminJson(404, ['ok' => false, 'error' => 'Documento no encontrado.']);
            echo json_encode(['ok' => true]); exit;
        }
        if ($action === 'rag-propose') {
            echo json_encode(['ok' => true, 'roles' => mrnRagPropose(array_filter((array)($in['roles'] ?? []), 'is_string'))], JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES); exit;
        }
    } catch (Throwable $e) { error_log('[mrn] ' . $e->getMessage()); adminJson(503, ['ok' => false, 'error' => 'Las MRN no están disponibles ahora.']); }
    adminJson(400, ['ok' => false, 'error' => 'Acción no válida.']);
}

// Admin › MRN: registro de todas las mini redes neuronales creadas, con su cuenta, y asignación a cualquier cuenta
// (servicio privado minired-runtime: /internal/minired/admin/*; docs/MINIRED_ADMIN.md).
if ($uri === '/api/admin/minired') {
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store, private');
    require_once __DIR__ . '/minired-client-auth.php';
    require_once __DIR__ . '/minired-api.php';
    require_once __DIR__ . '/admin-accounts-lib.php';
    if (!function_exists('adminAuditAppend')) require_once __DIR__ . '/admin-passkey-lib.php';
    $adminOwner = '00000000-0000-0000-0000-000000000000';
    $emails = static function (): array {
        $list = adminAccountsList();
        return $list['ok'] ? array_column($list['accounts'], 'email', 'id') : [];
    };
    $fail = static function (array $r) { adminJson(in_array($r['status'] ?? 0, [404, 409, 422], true) ? $r['status'] : 503,
        ['ok' => false, 'error' => (string)($r['data']['error'] ?? 'El servicio de mini redes no está disponible ahora.')]); };
    $method = $_SERVER['REQUEST_METHOD'] ?? 'GET';
    if ($method === 'GET') {
        if (isset($_GET['id'])) {
            if (!miniredUid((string)$_GET['id'])) adminJson(400, ['ok' => false, 'error' => 'MRN no válida.']);
            $r = miniredPrivateProxy('admin/model', ['id' => (string)$_GET['id']], $adminOwner);
            if (($r['status'] ?? 0) !== 200 || empty($r['data']['ok'])) $fail($r);
            $out = $r['data']; $out['email'] = $emails()[$out['owner_id']] ?? '';
            adminJson(200, $out);
        }
        $query = ['limit' => 50];
        if (isset($_GET['owner']) && miniredUid((string)$_GET['owner'])) $query['owner'] = (string)$_GET['owner'];
        if (isset($_GET['before']) && preg_match('/^[0-9T:.+\- ]{10,40}$/D', (string)$_GET['before'])) $query['before'] = (string)$_GET['before'];
        $r = miniredPrivateProxy('admin/models', $query, $adminOwner);
        if (($r['status'] ?? 0) !== 200 || empty($r['data']['ok'])) $fail($r);
        $map = $emails();
        foreach ($r['data']['models'] as &$m) { $m['email'] = $map[$m['owner_id']] ?? ''; }
        unset($m);
        adminJson(200, $r['data']);
    }
    if ($method !== 'POST') adminJson(405, ['ok' => false, 'error' => 'Método no permitido.']);
    if (!function_exists('mldsaOriginAllowed')) require_once __DIR__ . '/mldsa-access.php';
    if (!mldsaOriginAllowed() || in_array(strtolower((string)($_SERVER['HTTP_SEC_FETCH_SITE'] ?? '')), ['same-site', 'cross-site'], true)) adminJson(403, ['ok' => false, 'error' => 'Same-origin request required.']);
    $raw = file_get_contents('php://input', false, null, 0, 8193);
    $in = is_string($raw) && strlen($raw) <= 8192 ? json_decode($raw, true) : null;
    if (!is_array($in) || ($in['action'] ?? '') !== 'assign' || !miniredUid((string)($in['id'] ?? '')) || !is_string($in['owner'] ?? null) || !is_string($in['email'] ?? null)) {
        adminJson(400, ['ok' => false, 'error' => 'Solicitud no válida.']);
    }
    adminRequireAction('minired-assign', $in['owner']);
    $account = adminAccountsLoad($in['owner'], $in['email']);   // la cuenta existe y su correo coincide con el elegido
    if ($account['status'] !== 200) adminJson($account['status'], ['ok' => false, 'error' => $account['error']]);
    $r = miniredPrivateProxy('admin/assign', ['id' => $in['id'], 'owner' => $in['owner']], $adminOwner);
    if (($r['status'] ?? 0) !== 200 || empty($r['data']['ok'])) $fail($r);
    adminAuditAppend('minired-assign', ['model' => $in['id'], 'owner' => $in['owner']]);
    adminJson(200, ['ok' => true, 'version' => $r['data']['version'] ?? null, 'roles' => $r['data']['roles'] ?? [], 'email' => $in['email']]);
}

// Listado oficial de contribuyentes de la DGII para verificar cédulas del Pro sin enviarlas a terceros (dgii-registry-lib.php).
if ($uri === '/api/admin/dgii-listado') {
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store, private');
    if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'POST') { http_response_code(405); echo json_encode(['ok' => false, 'error' => 'Método no permitido']); exit; }
    if (!function_exists('mldsaOriginAllowed')) require_once __DIR__ . '/mldsa-access.php';
    if (!mldsaOriginAllowed() || strcasecmp((string)($_SERVER['HTTP_X_REQUESTED_WITH'] ?? ''), 'XMLHttpRequest') !== 0) adminJson(403, ['ok' => false, 'error' => 'Same-origin request required.']);
    require_once __DIR__ . '/dgii-registry-lib.php';
    if (!function_exists('adminAuditAppend')) require_once __DIR__ . '/admin-passkey-lib.php';
    $max = (int)ceil(DGII_REG_CHUNK * 4 / 3) + 65536;
    $raw = file_get_contents('php://input', false, null, 0, $max + 1);
    $in = is_string($raw) && strlen($raw) <= $max ? json_decode($raw, true) : null;
    if (!is_array($in)) adminJson(400, ['ok' => false, 'error' => 'Solicitud no válida.']);
    try {
        $out = dgiiRegApi($in);
    } catch (Throwable $e) {
        error_log('[dgii-listado] ' . get_class($e) . ': ' . $e->getMessage());
        adminJson(503, ['ok' => false, 'error' => 'No se pudo procesar el listado. Intenta de nuevo.']);
    }
    $status = (int)($out['status'] ?? 200);
    unset($out['status']);
    if (($in['action'] ?? '') === 'finish' && !empty($out['ok'])) adminAuditAppend('dgii-listado', ['cedulas' => $out['registry']['cedulas'] ?? 0]);
    adminJson($out['ok'] ? 200 : $status, $out);
}

// OpencriptG › Avisos (Apprise, hashcod-notify-lib.php): destinos cifrados en reposo y nunca devueltos; adminRequire() ya exige el
// administrador; además, misma página de origen en los cambios. GET: destinos, eventos y registro. POST add|events|delete|test|send-qr.
if ($uri === '/api/admin/notify') {
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store, private');
    if (!function_exists('mldsaOriginAllowed')) require_once __DIR__ . '/mldsa-access.php';
    require_once __DIR__ . '/hashcod-notify-lib.php';
    $method = $_SERVER['REQUEST_METHOD'] ?? 'GET';
    try {
        if ($method === 'GET') {
            echo json_encode(['ok' => true, 'available' => notifyAvailable(), 'destinations' => array_map('notifyPublic', notifyDestinations()), 'events' => NOTIFY_EVENTS,
                'services' => NOTIFY_SERVICE, 'log' => array_slice(notifyLog(), 0, 50)], JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
            exit;
        }
        if ($method !== 'POST') adminJson(405, ['ok' => false, 'error' => 'Método no permitido']);
        if (!mldsaOriginAllowed() || strcasecmp((string)($_SERVER['HTTP_X_REQUESTED_WITH'] ?? ''), 'XMLHttpRequest') !== 0) adminJson(403, ['ok' => false, 'error' => 'Same-origin request required.']);
        $raw = file_get_contents('php://input', false, null, 0, 3 * 1024 * 1024 + 1);
        $in = is_string($raw) && strlen($raw) <= 3 * 1024 * 1024 ? json_decode($raw, true) : null;
        if (!is_array($in)) adminJson(400, ['ok' => false, 'error' => 'Solicitud no válida.']);
        $action = (string)($in['action'] ?? '');
        $id = (string)($in['id'] ?? '');
        if ($action === 'add') {
            [$d, $err] = notifyAdd((string)($in['name'] ?? ''), (string)($in['url'] ?? ''), $in['events'] ?? []);
            if ($d === null) adminJson(400, ['ok' => false, 'error' => $err]);
            if (function_exists('adminAuditAppend')) adminAuditAppend('notify-add', ['id' => $d['id'], 'service' => $d['service']]);
            echo json_encode(['ok' => true, 'destination' => $d], JSON_UNESCAPED_UNICODE); exit;
        }
        if ($action === 'events') {
            $d = notifySetEvents($id, $in['events'] ?? []);
            if ($d === null) adminJson(404, ['ok' => false, 'error' => 'Destino no encontrado.']);
            echo json_encode(['ok' => true, 'destination' => $d], JSON_UNESCAPED_UNICODE); exit;
        }
        if ($action === 'delete') {
            if (!notifyDelete($id)) adminJson(404, ['ok' => false, 'error' => 'Destino no encontrado.']);
            if (function_exists('adminAuditAppend')) adminAuditAppend('notify-delete', ['id' => $id]);
            echo json_encode(['ok' => true]); exit;
        }
        if ($action === 'test') {
            $r = notifySend([$id], 'test', 'Prueba de OpencriptG', "Si lees esto, OpencriptG puede avisarte aquí.\nEnviado el " . gmdate('Y-m-d H:i') . ' UTC.');
            if (!$r['results']) adminJson(404, ['ok' => false, 'error' => 'Destino no encontrado.']);
            echo json_encode(['ok' => true] + $r, JSON_UNESCAPED_UNICODE); exit;
        }
        if ($action === 'send-qr') {
            require_once __DIR__ . '/hashcod-consigna-lib.php';
            $code = (string)($in['code'] ?? '');
            $item = null;
            foreach (consignaItems() as $it) if (($it['code'] ?? '') === $code) $item = $it;
            if ($item === null) adminJson(404, ['ok' => false, 'error' => 'Ese elemento no está en la consigna.']);
            $png = base64_decode((string)($in['png'] ?? ''), true);
            if ($png === false || strlen($png) > 2 * 1024 * 1024 || strncmp($png, "\x89PNG\r\n\x1a\n", 8) !== 0) adminJson(400, ['ok' => false, 'error' => 'La imagen del QR no es válida.']);
            $ids = array_values(array_filter(array_map('strval', (array)($in['ids'] ?? [])), fn($x) => preg_match('/^[a-f0-9]{16}$/', $x) === 1));
            if (!$ids) adminJson(400, ['ok' => false, 'error' => 'Elige al menos un destino.']);
            $view = consignaView($item);
            $r = notifySend($ids, 'consigna.qr', 'OpencriptG · ' . $item['name'], $item['name'] . "\nDescárgalo escaneando el QR o abriendo el enlace:\n" . $view['url']
                . "\nSHA-256: " . $item['sha256'], [['name' => 'QR ' . preg_replace('/\.[^.]+$/', '', $item['name']) . ' (' . $code . ').png', 'b64' => base64_encode($png)]]);
            echo json_encode(['ok' => true] + $r, JSON_UNESCAPED_UNICODE); exit;
        }
    } catch (Throwable $e) { error_log('[notify] ' . $e->getMessage()); adminJson(503, ['ok' => false, 'error' => 'Los avisos no están disponibles ahora.']); }
    adminJson(400, ['ok' => false, 'error' => 'Acción no válida.']);
}

// OpencriptG › Consigna (FileCodeBox): guardar para siempre lo que genera el laboratorio y obtener su enlace/QR. adminRequire() ya exige
// el administrador; además, misma página de origen. GET: lo guardado; POST begin/chunk/finish (archivo por trozos de 4 MB) o text.
if ($uri === '/api/admin/consigna') {
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store, private');
    if (!function_exists('mldsaOriginAllowed')) require_once __DIR__ . '/mldsa-access.php';
    require_once __DIR__ . '/hashcod-consigna-lib.php';
    $method = $_SERVER['REQUEST_METHOD'] ?? 'GET';
    try {
        if ($method === 'GET') {
            $items = array_reverse(consignaItems());
            echo json_encode(['ok' => true, 'up' => consignaUp(), 'persistent' => sharedKvEnabled(), 'total' => count($items),
                'items' => array_map('consignaView', array_slice($items, 0, 1000))], JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
            exit;
        }
        if ($method !== 'POST') adminJson(405, ['ok' => false, 'error' => 'Método no permitido']);
        if (!mldsaOriginAllowed() || strcasecmp((string)($_SERVER['HTTP_X_REQUESTED_WITH'] ?? ''), 'XMLHttpRequest') !== 0) adminJson(403, ['ok' => false, 'error' => 'Same-origin request required.']);
        $max = (int)ceil(CONSIGNA_CHUNK * 4 / 3) + CONSIGNA_TEXT_MAX + 65536;
        $raw = file_get_contents('php://input', false, null, 0, $max + 1);
        $in = is_string($raw) && strlen($raw) <= $max ? json_decode($raw, true) : null;
        if (!is_array($in)) adminJson(400, ['ok' => false, 'error' => 'Solicitud no válida.']);
        $action = (string)($in['action'] ?? '');
        if ($action === 'begin') {
            [$up, $err] = consignaUploadBegin(is_array($in['item'] ?? null) ? $in['item'] : []);
            if ($up === '') adminJson(400, ['ok' => false, 'error' => $err]);
            echo json_encode(['ok' => true, 'upload' => $up, 'chunk' => CONSIGNA_CHUNK]);
            exit;
        }
        if ($action === 'chunk') {
            $bytes = base64_decode((string)($in['data'] ?? ''), true);
            $err = $bytes === false ? 'Trozo no válido.' : consignaUploadChunk((string)($in['upload'] ?? ''), (int)($in['n'] ?? -1), $bytes);
            if ($err !== '') adminJson(400, ['ok' => false, 'error' => $err]);
            echo json_encode(['ok' => true]);
            exit;
        }
        if ($action === 'finish' || $action === 'text') {
            [$item, $err, $dup] = $action === 'finish' ? consignaUploadFinish((string)($in['upload'] ?? ''))
                : consignaSaveText((string)($in['text'] ?? ''), (string)($in['name'] ?? ''), (string)($in['tool'] ?? ''), (string)($in['source'] ?? ''));
            if ($item === null) adminJson(400, ['ok' => false, 'error' => $err]);
            if (!$dup && function_exists('adminAuditAppend')) adminAuditAppend('consigna-save', ['code' => $item['code'], 'name' => $item['name'], 'tool' => $item['tool'], 'size' => $item['size']]);
            echo json_encode(['ok' => true, 'duplicate' => $dup, 'item' => consignaView($item)], JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
            exit;
        }
    } catch (Throwable $e) { error_log('[consigna] ' . $e->getMessage()); adminJson(503, ['ok' => false, 'error' => 'La consigna no está disponible ahora. Intenta de nuevo en un momento.']); }
    adminJson(400, ['ok' => false, 'error' => 'Acción no válida.']);
}

if ($uri === '/api/admin/inbox-send') {
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store, private');
    if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'POST') { http_response_code(405); echo json_encode(['ok' => false, 'error' => 'Método no permitido']); exit; }
    if (!function_exists('mldsaOriginAllowed')) require_once __DIR__ . '/mldsa-access.php';
    if (!mldsaOriginAllowed() || strcasecmp((string)($_SERVER['HTTP_X_REQUESTED_WITH'] ?? ''), 'XMLHttpRequest') !== 0) adminJson(403, ['ok' => false, 'error' => 'Same-origin request required.']);
    require_once __DIR__ . '/inbox-lib.php';
    $max = (int)ceil(INBOX_CHUNK * 4 / 3) + 65536;
    $raw = file_get_contents('php://input', false, null, 0, $max + 1);
    $in = is_string($raw) && strlen($raw) <= $max ? json_decode($raw, true) : null;
    if (!is_array($in)) adminJson(400, ['ok' => false, 'error' => 'Solicitud no válida.']);
    $action = (string)($in['action'] ?? '');
    try {
        if ($action === 'begin') {
            require_once __DIR__ . '/admin-accounts-lib.php';
            if (!is_array($in['item'] ?? null)) adminJson(400, ['ok' => false, 'error' => 'Solicitud no válida.']);
            $acc = adminAccountsLoad((string)($in['id'] ?? ''), (string)($in['email'] ?? ''));
            if ($acc['status'] !== 200) adminJson($acc['status'], ['ok' => false, 'error' => $acc['error']]);
            [$up, $item, $err] = inboxUploadBegin((string)$acc['user']['id'], $in['item']);
            if ($item === null) adminJson(400, ['ok' => false, 'error' => $err]);
            echo json_encode(['ok' => true, 'upload' => $up, 'chunk' => INBOX_CHUNK, 'name' => $item['name']], JSON_UNESCAPED_UNICODE);
            exit;
        }
        if ($action === 'chunk') {
            $bytes = base64_decode((string)($in['data'] ?? ''), true);
            $err = $bytes === false ? 'Trozo no válido.' : inboxUploadChunk((string)($in['upload'] ?? ''), (int)($in['n'] ?? -1), $bytes);
            if ($err !== '') adminJson(400, ['ok' => false, 'error' => $err]);
            echo json_encode(['ok' => true]);
            exit;
        }
        if ($action === 'finish') {
            [$uid, $item, $err] = inboxUploadFinish((string)($in['upload'] ?? ''));
            if ($item === null) adminJson(400, ['ok' => false, 'error' => $err]);
            if (function_exists('adminAuditAppend')) adminAuditAppend('inbox-send', ['uid' => $uid, 'tool' => $item['tool'], 'name' => $item['name'], 'size' => $item['size']]);
            echo json_encode(['ok' => true, 'id' => $item['id'], 'name' => $item['name'], 'store' => $item['store'] ?? 'kv'], JSON_UNESCAPED_UNICODE);
            exit;
        }
    } catch (Throwable $e) { error_log('[inbox] ' . $e->getMessage()); adminJson(503, ['ok' => false, 'error' => 'El buzón no está disponible ahora. Intenta de nuevo.']); }
    adminJson(400, ['ok' => false, 'error' => 'Acción no válida.']);
}

// Hashcod servers for the administrator (Infraestructura > Servidores): list all, suspend / resume / delete.
// adminRequire() above already demands the admin ticket. Nothing here runs anything on the users' machines.
if (in_array($uri, ['/api/admin/nodes', '/api/admin/node', '/api/admin/node-reports', '/api/admin/node-report'], true)) {
    require_once __DIR__ . '/hashcod-nodes-lib.php';
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store, private');
    $method = $_SERVER['REQUEST_METHOD'] ?? 'GET';
    try {
        if ($uri === '/api/admin/nodes' && $method === 'GET') $out = hnodesAdminList();
        elseif ($uri === '/api/admin/node-reports' && $method === 'GET') $out = hnodesAdminReports();
        elseif ($uri === '/api/admin/node-report' && $method === 'POST') {
            $raw = file_get_contents('php://input', false, null, 0, 4097);
            $in = is_string($raw) && strlen($raw) <= 4096 ? json_decode($raw, true) : null;
            $out = is_array($in) ? hnodesAdminReportAction((string)($in['id'] ?? ''), (string)($in['action'] ?? ''), (string)($in['note'] ?? '')) : ['ok' => false, 'status' => 400, 'error' => 'Solicitud no válida.'];
        }
        elseif ($uri === '/api/admin/node' && $method === 'POST') {
            $raw = file_get_contents('php://input', false, null, 0, 4097);
            $in = is_string($raw) && strlen($raw) <= 4096 ? json_decode($raw, true) : null;
            $out = is_array($in) ? hnodesAdminAction((string)($in['id'] ?? ''), (string)($in['action'] ?? ''), (string)($in['reason'] ?? ''), $in) : ['ok' => false, 'status' => 400, 'error' => 'Solicitud no válida.'];
        } else $out = ['ok' => false, 'status' => 405, 'error' => 'Método no permitido'];
    } catch (RuntimeException $e) {
        error_log('[hnodes] admin: ' . $e->getMessage());
        $out = ['ok' => false, 'status' => 503, 'error' => 'El registro de servidores no está disponible ahora.'];
    }
    http_response_code($out['status'] ?? 200);
    unset($out['status']);
    echo json_encode($out, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    exit;
}

// Documents users uploaded to Files, for the administrator only (Negocio > Revisar solicitudes): list, and open
// or download without the file code. adminRequire() above already demands the admin ticket.
if (in_array($uri, ['/api/admin/uploaded-files', '/api/admin/uploaded-file'], true)) {
    require_once __DIR__ . '/admin-files-lib.php';
    if (($_SERVER['REQUEST_METHOD'] ?? 'GET') !== 'GET') { http_response_code(405); header('Content-Type: application/json'); echo '{"ok":false,"error":"Método no permitido"}'; exit; }
    if ($uri === '/api/admin/uploaded-file') adminFilesServe((string)($_GET['id'] ?? ''), (string)($_GET['mode'] ?? 'attachment'));
    $out = adminFilesList();
    http_response_code($out['status']);
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store, private');
    unset($out['status']);
    echo json_encode($out, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    exit;
}

// AI access requests for the administrator: list (newest first) and approve / reject. adminRequire() above already demands the admin ticket.
if (in_array($uri, ['/api/admin/ai-requests', '/api/admin/ai-request-decide'], true)) {
    require_once __DIR__ . '/admin-ai-lib.php';
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store, private');
    $method = $_SERVER['REQUEST_METHOD'] ?? 'GET';
    if ($uri === '/api/admin/ai-requests' && $method === 'GET') { echo json_encode(aiAccessList(), JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES); exit; }
    if ($uri === '/api/admin/ai-request-decide' && $method === 'POST') {
        $raw = file_get_contents('php://input', false, null, 0, 4097);
        $in = is_string($raw) && strlen($raw) <= 4096 ? json_decode($raw, true) : null;
        $out = is_array($in) ? adminAiDecide((string)($in['id'] ?? ''), (string)($in['decision'] ?? ''), $in['plan'] ?? null, $in['days'] ?? null, $in['note'] ?? '') : ['ok' => false, 'status' => 400, 'error' => 'Solicitud no válida.'];
        http_response_code($out['status']);
        echo json_encode(['ok' => $out['ok']] + ($out['ok'] ? [] : ['error' => $out['error']]), JSON_UNESCAPED_UNICODE);
        exit;
    }
    http_response_code(405);
    echo json_encode(['ok' => false, 'error' => 'Método no permitido']);
    exit;
}

// Pro on existing accounts: assign (plan/duration) or revoke. adminRequire() above already demands the admin ticket.
if (in_array($uri, ['/api/admin/pro-grant', '/api/admin/pro-revoke'], true) && ($_SERVER['REQUEST_METHOD'] ?? '') === 'POST') {
    require_once __DIR__ . '/admin-pro-lib.php';
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store, private');
    $raw = file_get_contents('php://input', false, null, 0, 4097);
    $in = is_string($raw) && strlen($raw) <= 4096 ? json_decode($raw, true) : null;
    // with dual entry armed: a passkey proof for exactly this action on exactly this account
    if (is_array($in)) adminRequireAction($uri === '/api/admin/pro-grant' ? 'pro-grant' : 'pro-revoke', (string)($in['id'] ?? '') !== '' ? $in['id'] : ($in['email'] ?? ''));
    if (!is_array($in)) $out = ['ok' => false, 'status' => 400, 'error' => 'Solicitud no válida.'];
    elseif ($uri === '/api/admin/pro-grant') $out = adminProGrant((string)($in['id'] ?? ''), (string)($in['email'] ?? ''), $in['plan'] ?? null, $in['days'] ?? null);
    else $out = adminProRevoke((string)($in['id'] ?? ''), (string)($in['email'] ?? ''));
    http_response_code($out['status']);
    echo json_encode(['ok' => $out['ok']] + ($out['ok'] ? (isset($out['pro']) ? ['pro' => $out['pro']] : []) : ['error' => $out['error']]), JSON_UNESCAPED_UNICODE);
    exit;
}

// Tools sold apart (PSOT certificate, Jupyter MFA, Hashcod Craft) on existing accounts: assign or remove. adminRequire() above already demands the admin ticket.
if (in_array($uri, ['/api/admin/addon-grant', '/api/admin/addon-revoke'], true) && ($_SERVER['REQUEST_METHOD'] ?? '') === 'POST') {
    require_once __DIR__ . '/admin-addons-lib.php';
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store, private');
    $raw = file_get_contents('php://input', false, null, 0, 4097);
    $in = is_string($raw) && strlen($raw) <= 4096 ? json_decode($raw, true) : null;
    $grant = $uri === '/api/admin/addon-grant';
    if (is_array($in)) adminRequireAction($grant ? 'addon-grant' : 'addon-revoke', (string)($in['id'] ?? '') !== '' ? $in['id'] : ($in['email'] ?? ''));
    if (!is_array($in)) $out = ['ok' => false, 'status' => 400, 'error' => 'Solicitud no válida.'];
    elseif ($grant) $out = adminAddonGrant((string)($in['id'] ?? ''), (string)($in['email'] ?? ''), $in['addon'] ?? null, $in['days'] ?? null);
    else $out = adminAddonRevoke((string)($in['id'] ?? ''), (string)($in['email'] ?? ''), $in['addon'] ?? null);
    http_response_code($out['status']);
    echo json_encode(['ok' => $out['ok']] + ($out['ok'] ? array_intersect_key($out, ['addon' => 1, 'until' => 1]) : ['error' => $out['error']]), JSON_UNESCAPED_UNICODE);
    exit;
}

// Sign-in history per account for the administrator (aggregates and dates; adminRequire() above already demands the admin ticket).
if ($uri === '/api/admin/sessions' && ($_SERVER['REQUEST_METHOD'] ?? 'GET') === 'GET') {
    require_once __DIR__ . '/admin-sessions-lib.php';
    $report = adminSessionsReport();
    http_response_code($report['ok'] ? 200 : 503);
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store, private');
    echo json_encode($report, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    exit;
}

// Real registration statistics for the administrator dashboard (aggregates only; adminRequire() above already demands the admin ticket).
if ($uri === '/api/admin/user-stats' && ($_SERVER['REQUEST_METHOD'] ?? 'GET') === 'GET') {
    require_once __DIR__ . '/admin-stats-lib.php';
    $stats = adminUserStats();
    http_response_code($stats['ok'] ? 200 : 503);
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store, private');
    echo json_encode($stats, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    exit;
}

// The HIN Factory's current entry-gate code (rotates every 5 minutes, ML-DSA-87-derived; hin-factory-gate-lib.php).
// adminRequire() above already demands the admin ticket.
if ($uri === '/api/admin/factory-gate' && ($_SERVER['REQUEST_METHOD'] ?? 'GET') === 'GET') {
    require_once __DIR__ . '/hin-factory-gate-lib.php';
    $record = hinGateCurrent();
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store, private');
    echo json_encode(['ok' => true, 'code' => $record['code'], 'expiresAt' => $record['expiresAt'], 'windowSeconds' => HIN_GATE_WINDOW_SECONDS, 'serverNow' => time()], JSON_UNESCAPED_UNICODE);
    exit;
}

// Per-plan 5-minute rotating rental codes (5h, 15h, 24h; rental-codes-lib.php).
// adminRequire() above already demands the admin ticket or desktop loopback bridge.
if ($uri === '/api/admin/rental-codes' && ($_SERVER['REQUEST_METHOD'] ?? 'GET') === 'GET') {
    require_once __DIR__ . '/rental-codes-lib.php';
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store, private');
    header('Vary: Cookie');
    echo json_encode(['ok' => true] + rentalCodesCurrent(), JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    exit;
}

// Administrator dashboard: the page itself checks the admin ticket and redirects everyone else (see admin-dashboard.php).
if ($uri === '/hashcod-admin' || $uri === '/hashcod-admin/') {
    require __DIR__ . '/admin-dashboard.php';
    exit;
}

// Live figures of the first page (Landing.jsx): public aggregates only, before signing in (public-overview-lib.php).
if ($uri === '/api/public/overview') { require_once __DIR__ . '/public-overview-lib.php'; publicOverviewApi(); exit; }

// Raíz / app principal — HTML completo en view-source (index.php)
if ($uri === '/' || $uri === '/index.php' || $uri === '/index.html' || $uri === '/404.html') {
    l8_require_html_page('index.php', true);
}

if (
    $uri === '/review-scientific-article'
    || $uri === '/review-scientific-article/'
    || $uri === '/review-scientific-article/access'
    || $uri === '/review-scientific-article/access/'
    || $uri === '/review-scientific-article/dashboard'
    || $uri === '/review-scientific-article/dashboard/'
    || $uri === '/review-scientific-article/api/topt'
    || $uri === '/review-scientific-article/api/research'
    || $uri === '/review-scientific-article/api/ai-key'
) {
    require __DIR__ . '/projects/review-scientific-article/serve.php';
    exit;
}

// Páginas HTML enrutadas (nunca servir el .php crudo por allowlist)
$routedPages = [
    '/admin-device-setup' => 'admin-device-setup.php',
    '/admin-device-setup.php' => 'admin-device-setup.php',
    '/gateway' => 'gateway.php',
    '/gateway.php' => 'gateway.php',
    '/ubuntu' => 'ubuntu-cli.php',
    '/ubuntu-cli' => 'ubuntu-cli.php',
    '/ubuntu-cli.php' => 'ubuntu-cli.php',
    '/claude' => 'claude-cli.php',
    '/claude-cli' => 'claude-cli.php',
    '/claude-code' => 'claude-cli.php',
    '/claude-cli.php' => 'claude-cli.php',
    '/zylon' => 'zylon-cli.php',
    '/zylon-cli' => 'zylon-cli.php',
    '/private-gpt' => 'zylon-cli.php',
    '/zylon-cli.php' => 'zylon-cli.php',
    '/prs-code' => 'prs-code.php',
    '/prs_code' => 'prs-code.php',
    '/prs' => 'prs-code.php',
    '/prs-code.php' => 'prs-code.php',
    '/macos' => 'macos-cli.php',
    '/macos-cli' => 'macos-cli.php',
    '/macos_inside' => 'macos-cli.php',
    '/macOS_inside' => 'macos-cli.php',
    '/macos-cli.php' => 'macos-cli.php',
    '/chromeos' => 'chromeos-cli.php',
    '/chromeos-cli' => 'chromeos-cli.php',
    '/chromeos_play' => 'chromeos-cli.php',
    '/chromeOS_play' => 'chromeos-cli.php',
    '/chromeos-cli.php' => 'chromeos-cli.php',
    '/libreoffice' => 'libreoffice-cli.php',
    '/libreoffice-cli' => 'libreoffice-cli.php',
    '/libreoffice-cli.php' => 'libreoffice-cli.php',
    '/tiptap' => 'tiptap-editor.php',
    '/tiptap-editor' => 'tiptap-editor.php',
    '/tiptap-editor.php' => 'tiptap-editor.php',
    '/word' => 'tiptap-editor.php',
    '/documento' => 'tiptap-editor.php',
    '/openclaw' => 'openclaw-ui.php',
    '/openclaw.php' => 'openclaw-ui.php',
    '/openclaw-ui' => 'openclaw-ui.php',
    '/claw' => 'openclaw-ui.php',
    '/claw-ui' => 'openclaw-ui.php',
    '/privacy' => 'privacy.php',
];
// Public documentation (static HTML built by scripts/build-docs.mjs into docs-site/). No platform period needed: it is public on purpose.
if (preg_match('~^/docs(?:/([a-z0-9-]{1,60}))?/?$~', $uri, $docsMatch)) {
    $docsPage = __DIR__ . '/docs-site/' . (($docsMatch[1] ?? '') === '' ? 'index' : $docsMatch[1]) . '.html';
    if (!is_file($docsPage)) { require __DIR__ . '/not-found.php'; exit; }
    header('Content-Type: text/html; charset=utf-8');
    header('Cache-Control: public, max-age=300');
    header("Content-Security-Policy: default-src 'none'; img-src 'self'; style-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'");
    header('X-Content-Type-Options: nosniff');
    header('Referrer-Policy: strict-origin-when-cross-origin');
    if (($_SERVER['REQUEST_METHOD'] ?? 'GET') !== 'HEAD') readfile($docsPage);
    exit;
}

// TwinDesk pairing landing page: what the QR code points to on the phone. Public (no platform-period
// gate) on purpose — a visitor who got here from someone else's QR without the code just sees "expired".
if (preg_match('~^/twindesk/pair/([A-Za-z0-9_-]{1,64})/?$~', $uri, $twindeskMatch)) {
    $_SERVER['TWINDESK_PAIR_CODE'] = $twindeskMatch[1];
    require __DIR__ . '/twindesk-pair-page.php';
    exit;
}

// Instalador APK: public listing of this platform's own Android apps (app-installer-lib.php) and
// their download links. Public for the same reason as the TwinDesk pairing page above.
if ($uri === '/figcraft' || $uri === '/figcraft/') {
    header('Location: /instalador-apk', true, 302);
    exit;
}
if ($uri === '/instalador-apk' || $uri === '/instalador-apk/') {
    require __DIR__ . '/app-installer-page.php';
    exit;
}
if ($uri === '/instalador-apk/descargar') {
    require __DIR__ . '/app-installer-download.php';
    exit;
}

if (isset($routedPages[$uri])) {
    $page = $routedPages[$uri];
    if (!in_array($page, ['privacy.php', 'admin-device-setup.php'], true)) {
        require_once __DIR__.'/platform-period-lib.php'; platformPeriodGuard(true);
    }
    if (!is_file(__DIR__ . '/' . $page)) {
        require __DIR__ . '/not-found.php';
        exit;
    }
    l8_require_html_page($page, true);
}

// Chat IA de la pantalla de acceso. Se enruta antes del backend general para
// mantener la integración Groq aislada y la credencial únicamente en servidor.
if ($uri === '/api/groq-chat') {
    require __DIR__ . '/groq-chat.php';
    exit;
}

// Isolated background controllers. Both supported routes are normalized before
// bootstrap above, so these branches are also explicit for alternate frontends.
if ($uri === '/hashcod-sync.php' || $uri === '/api/hashcod-sync') {
    require __DIR__ . '/hashcod-sync.php';
    exit;
}
if ($uri === '/toolbox-secure.php' || $uri === '/api/toolbox-secure') {
    require __DIR__ . '/toolbox-secure.php';
    exit;
}
if ($uri === '/hashcod-file-vault.php' || $uri === '/api/hashcod-file-vault') {
    require __DIR__ . '/hashcod-file-vault.php';
    exit;
}
if (in_array($uri, ['/api/hashcod-shared-files', '/api/hashcod-shared-upload', '/api/hashcod-shared-state', '/api/hashcod-shared-text-editor', '/api/hashcod-shared-storage', '/api/hashcod-builder', '/api/hashcod-builder-review'], true)) {
    $_SERVER['HASHCOD_SHARED_ROUTE'] = $uri;
    require __DIR__ . '/hashcod-shared-cloud.php';
    exit;
}

// API
if (strpos($uri, '/api/') === 0 || $uri === '/cmd' || $uri === '/json') {
    require __DIR__ . '/api.php';
    exit;
}

// Google Search Console — HTML file verification (raíz pública)
if (preg_match('#^/google[a-z0-9]+\.html$#i', $uri)) {
    $verifyPath = __DIR__ . '/' . basename($uri);
    if (is_file($verifyPath)) {
        header('Content-Type: text/html; charset=utf-8');
        header('Cache-Control: public, max-age=300');
        header('X-Robots-Tag: noindex');
        readfile($verifyPath);
        exit;
    }
}

// SEO: robots.txt + sitemap.xml (raíz pública; no pasan por allowlist de assets)
// En Docker/Caddy también se sirven estáticos; esto cubre PHP built-in / fallback.
if ($uri === '/robots.txt' || $uri === '/sitemap.xml') {
    $isRobots = ($uri === '/robots.txt');
    $path = __DIR__ . ($isRobots ? '/robots.txt' : '/sitemap.xml');
    if (is_file($path)) {
        // Cabeceras mínimas: GSC falla a menudo con CORP/ETag/304/gzip raro
        foreach ([
            'Cross-Origin-Resource-Policy',
            'Cross-Origin-Opener-Policy',
            'Content-Security-Policy',
            'X-Frame-Options',
            'ETag',
            'Last-Modified',
            'X-Robots-Tag',
        ] as $h) {
            header_remove($h);
        }
        header('Content-Type: ' . ($isRobots ? 'text/plain; charset=utf-8' : 'text/xml; charset=utf-8'));
        header('Cache-Control: no-store, max-age=0, must-revalidate');
        header('X-Content-Type-Options: nosniff');
        readfile($path);
        exit;
    }
}

// Denegado / probes
if (securityIsDeniedPath($uri) || securityIsProbePath($uri)) {
    securityNotFoundQuiet();
}

// Solo assets allowlist
$filePath = realpath(__DIR__ . $uri);
$rootReal = realpath(__DIR__);
if (
    $filePath !== false
    && $rootReal !== false
    && ($filePath === $rootReal || str_starts_with($filePath, $rootReal . DIRECTORY_SEPARATOR))
    && is_file($filePath)
    && securityIsAllowedStatic($uri)
) {
    l8_serve_static_asset($filePath, $uri);
}

/**
 * Sirve un asset estático con ETag determinista, validación 304 Not Modified,
 * Cache-Control jerárquico (1 año immutable vs 86400s stale-while-revalidate),
 * y streaming eficiente con zero-copy / buffer limpio.
 */
function l8_serve_static_asset(string $filePath, string $uri): void {
    require_once __DIR__ . '/entry-assets.php';
    $mtime = (int)@filemtime($filePath);
    $size = (int)@filesize($filePath);
    $ext = strtolower(pathinfo($filePath, PATHINFO_EXTENSION));

    $mimes = [
        'js' => 'application/javascript; charset=utf-8',
        'mjs' => 'application/javascript; charset=utf-8',
        'css' => 'text/css; charset=utf-8',
        'wasm' => 'application/wasm',
        'svg' => 'image/svg+xml; charset=utf-8',
        'png' => 'image/png',
        'jpg' => 'image/jpeg',
        'jpeg' => 'image/jpeg',
        'gif' => 'image/gif',
        'webp' => 'image/webp',
        'ico' => 'image/x-icon',
        'woff' => 'font/woff',
        'woff2' => 'font/woff2',
        'ttf' => 'font/ttf',
        'map' => 'application/json; charset=utf-8',
        'json' => 'application/json; charset=utf-8',
        'webmanifest' => 'application/manifest+json; charset=utf-8',
        'xml' => 'text/xml; charset=utf-8',
        'txt' => 'text/plain; charset=utf-8',
    ];

    $mime = $mimes[$ext] ?? 'application/octet-stream';
    // Entry bundles must refresh even when a client sends old validators.
    // Caddy applies the same rule in production; this covers desktop/PHP.
    if (entryAssetIsMutable($uri)) {
        http_response_code(200);
        header('Content-Type: ' . $mime);
        header('Content-Length: ' . $size);
        header('Cache-Control: no-store, max-age=0, must-revalidate');
        header('X-Content-Type-Options: nosniff');
        header_remove('ETag');
        header_remove('Last-Modified');
        while (ob_get_level()) ob_end_clean();
        if (($_SERVER['REQUEST_METHOD'] ?? 'GET') !== 'HEAD') readfile($filePath);
        exit;
    }
    $etag = 'W/"' . dechex($mtime) . '-' . dechex($size) . '"';
    $lastModified = gmdate('D, d M Y H:i:s', $mtime) . ' GMT';

    // Determinar si es un asset versionado / inmutable
    $queryString = $_SERVER['QUERY_STRING'] ?? '';
    $hasVersionQuery = (bool)preg_match('/(?:^|&)(?:v|ver|hash|t|id)=[a-zA-Z0-9_.-]+/i', $queryString);
    $hasHashedFilename = (bool)preg_match('/-[a-zA-Z0-9_-]{6,}\.(?:js|css|wasm|svg|png|woff2?)$/i', basename($filePath));

    $isImmutable = $hasVersionQuery || $hasHashedFilename;
    $cacheControl = $isImmutable
        ? 'public, max-age=31536000, immutable'
        : 'public, max-age=86400, stale-while-revalidate=604800';

    // Validación condicional HTTP (If-None-Match / If-Modified-Since)
    $ifNoneMatch = isset($_SERVER['HTTP_IF_NONE_MATCH']) ? trim($_SERVER['HTTP_IF_NONE_MATCH']) : '';
    $ifModifiedSince = isset($_SERVER['HTTP_IF_MODIFIED_SINCE']) ? trim($_SERVER['HTTP_IF_MODIFIED_SINCE']) : '';

    $matchEtag = false;
    if ($ifNoneMatch !== '') {
        $etags = array_map('trim', explode(',', $ifNoneMatch));
        foreach ($etags as $clientEtag) {
            $cClean = trim($clientEtag, '"');
            $sClean = trim($etag, '"');
            $sWeakClean = ltrim($sClean, 'W/');
            $cWeakClean = ltrim($cClean, 'W/');
            if ($clientEtag === '*' || $clientEtag === $etag || $cClean === $sClean || $cWeakClean === $sWeakClean) {
                $matchEtag = true;
                break;
            }
        }
    }

    $matchTime = false;
    if ($ifModifiedSince !== '') {
        $sinceTime = strtotime($ifModifiedSince);
        if ($sinceTime !== false && $mtime <= $sinceTime) {
            $matchTime = true;
        }
    }

    if ($matchEtag || ($ifNoneMatch === '' && $matchTime)) {
        http_response_code(304);
        header('ETag: ' . $etag);
        header('Last-Modified: ' . $lastModified);
        header('Cache-Control: ' . $cacheControl);
        header('Vary: Accept-Encoding');
        while (ob_get_level()) {
            ob_end_clean();
        }
        exit;
    }

    // Cabeceras de respuesta completa 200
    http_response_code(200);
    header('Content-Type: ' . $mime);
    header('Content-Length: ' . $size);
    header('Last-Modified: ' . $lastModified);
    header('ETag: ' . $etag);
    header('Cache-Control: ' . $cacheControl);
    header('Vary: Accept-Encoding');
    header('X-Content-Type-Options: nosniff');

    if (($_SERVER['REQUEST_METHOD'] ?? 'GET') === 'HEAD') {
        while (ob_get_level()) {
            ob_end_clean();
        }
        exit;
    }

    while (ob_get_level()) {
        ob_end_clean();
    }

    readfile($filePath);
    exit;
}

// Risk Control Cash (docs/NINJATRADER8.md). Before the Hatch share catch-all.
if (
    $uri === '/ninjatrader8'
    || $uri === '/ninjatrader8/'
    || $uri === '/ninjatrader8/quote'
    || $uri === '/ninjatrader8/script'
    || $uri === '/ninjatrader8/unlock'
    || $uri === '/ninjatrader8/lock'
    || $uri === '/ninjatrader8/scripts-catalog.json'
    || preg_match('#^/ninjatrader8/[A-Za-z0-9]+\.cs$#', $uri) === 1
) {
    require_once __DIR__ . '/ninjatrader8-page.php';
    ninjatrader8Serve();
    exit;
}

// Hatch Command shared tablets: a public, read-only page at /<slug>, no account needed. Checked last
// so it never shadows any real route, API, or static asset above — only reached once nothing else matched.
if (preg_match('~^/([a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?)/?$~', $uri, $shareMatch) === 1) {
    require_once __DIR__ . '/hatch-share-lib.php';
    $hatchShare = hatchShareGet($shareMatch[1]);
    if ($hatchShare !== null) {
        require __DIR__ . '/hatch-share-page.php';
        header('Content-Type: text/html; charset=utf-8');
        header('Cache-Control: no-store');
        header('Content-Security-Policy: default-src \'none\'; style-src \'unsafe-inline\'; base-uri \'none\'; form-action \'none\'; frame-ancestors \'none\'');
        echo hatchSharePageHtml($hatchShare);
        exit;
    }
}

// Rutas desconocidas → 404 real, conservando APIs, assets y rutas protegidas anteriores.
require __DIR__ . '/not-found.php';
exit;
