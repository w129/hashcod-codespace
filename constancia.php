<?php
/**
 * Constancia tool API and public verification surfaces.
 *
 *   Accounts (signed-in account; no signature, no period):
 *     GET  /api/constancia/mine            the approved (vigente) constancias the administrator assigned to this account
 *     GET  /api/constancia/mine/file/{N}.pdf|.cod|.jsonld   only for a constancia of this account
 *     GET|POST /api/constancia/mine/requests   self-service requests (POST needs Hashcod Pro; the file hash is computed in the browser)
 *     POST /api/constancia/mine/requests/seen  marks the account's issued/rejected updates as seen («Novedades»)
 *     GET  /api/constancia/mine/requests/unseen  {unseen: N} for the dot on the seal button (private, 60 s)
 *     GET|POST /api/constancia/mine/projects    tokenized projects hosted by the platform (create, publish, unpublish, delete)
 *     POST /api/constancia/mine/projects/file?number=HC-…&path=…   one file (raw bytes; must match the constancia's SHA-512)
 *   Administrator only (admin dashboard > Negocio > Constancias; adminCredentialAuthorized()):
 *     GET  /api/constancia/status          configuration
 *     POST /api/constancia/seal            JSON fields (see constanciaValidateInput) + ownerEmail; the asset only arrives as hex digests
 *     GET  /api/constancia/list            issued constancias with their account (never the cédula/RNC)
 *     GET  /api/constancia/file/{N}.pdf|.cod
 *     POST /api/constancia/revoke          {number, reason}
 *     POST /api/constancia/assign          {number, ownerEmail}  (re)assigns a constancia to an account
 *   Public (no Pro period, no gate; router.php lets these through):
 *     GET  /api/constancia/public/{N}      verification result as JSON ( ?h=<32 hex> compares the QR fingerprint )
 *     GET  /api/constancia/public/{N}.cod  the .cod package (public constancias only)
 *     GET  /api/constancia/public/{N}.jsonld  the signed W3C credential, byte-identical (public constancias only)
 *     GET  /api/constancia/public/{N}.ots     its OpenTimestamps proof (public constancias only)
 *     GET  /api/constancia/public/{N}.content-credential.json  signed sidecar content credential (C2PA-inspired; public only)
 *     GET  /api/constancia/public/transparency  signed ledger head, anchor history and counts (also /transparencia)
 *     POST /api/constancia/public/verify-batch  up to 50 numbers (optionally with the file SHA-512) verified at once (CORS)
 *     GET  /verify/{N}                     verification page;  GET /.well-known/did.json   issuer DID document
 */
require_once __DIR__ . '/constancia-lib.php';
if (!function_exists('mldsaSeal')) require_once __DIR__ . '/mldsa-access.php';


function constanciaJson(array $payload, int $code = 200): void {
    http_response_code($code);
    header('Content-Type: application/json; charset=utf-8');
    // no-store unless the route already chose a cache policy (transparency JSON, the unseen counter)
    $cached = false;
    foreach (headers_list() as $h) if (stripos($h, 'Cache-Control:') === 0) { $cached = true; break; }
    if (!$cached || $code >= 400) header('Cache-Control: no-store');
    header('X-Content-Type-Options: nosniff');
    $body = (string)json_encode($payload, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_INVALID_UTF8_SUBSTITUTE);
    if (!empty($GLOBALS['HASHCOD_AFTER'])) { header('Content-Length: ' . strlen($body)); header('Connection: close'); }   // post-response work (mirror) must not delay the client
    echo $body;
    if (!empty($GLOBALS['HASHCOD_AFTER']) && function_exists('hashcodFinishResponse')) hashcodFinishResponse();
}

function constanciaBody(int $max = 2097152): ?array {
    if (!str_starts_with(strtolower((string)($_SERVER['CONTENT_TYPE'] ?? '')), 'application/json')) return null; // forces a CORS preflight cross-origin
    $raw = file_get_contents('php://input', false, null, 0, $max + 1);
    if (!is_string($raw) || strlen($raw) > $max) return null;
    $data = json_decode($raw, true);
    return is_array($data) ? $data : null;
}

/* ---------- account ownership (which account a constancia belongs to; set by the administrator) ---------- */

function constanciaOwnersEnsure(PDO $pdo): void {
    static $done = false;
    if ($done) return;
    $pdo->exec('CREATE TABLE IF NOT EXISTS constancia_owners (number TEXT PRIMARY KEY, owner_email TEXT NOT NULL, owner_uid TEXT, assigned_at BIGINT NOT NULL)');
    $done = true;
}

/** The platform account for an e-mail: ['email','uid'|null] or an error string. Unknown accounts are refused when the account service answers. */
function constanciaResolveAccount(string $email): array|string {
    $email = strtolower(trim($email));
    if ($email === '' || strlen($email) > 254 || !filter_var($email, FILTER_VALIDATE_EMAIL)) return 'Escribe el correo de la cuenta destinataria.';
    $uid = null;
    if (is_file(__DIR__ . '/admin-stats-lib.php')) {
        require_once __DIR__ . '/admin-stats-lib.php';
        $fetched = function_exists('adminStatsFetchUsers') ? adminStatsFetchUsers() : null;
        if ($fetched !== null) {
            foreach ($fetched[0] as $user) {
                if (strtolower(trim((string)($user['email'] ?? ''))) === $email) { $uid = (string)($user['id'] ?? ''); break; }
            }
            if (!$uid) return 'No hay ninguna cuenta con el correo ' . $email . '.';
        }
    }
    return ['email' => $email, 'uid' => $uid ?: null];
}

function constanciaAssignOwner(PDO $pdo, string $number, array $account): void {
    constanciaOwnersEnsure($pdo);
    $pdo->prepare('INSERT INTO constancia_owners (number, owner_email, owner_uid, assigned_at) VALUES (?,?,?,?)
        ON CONFLICT (number) DO UPDATE SET owner_email = excluded.owner_email, owner_uid = excluded.owner_uid, assigned_at = excluded.assigned_at')
        ->execute([$number, $account['email'], $account['uid'], time()]);
}

/** Approved constancias of the signed-in account (by account id, or by its e-mail when assigned before the id was known). */
function constanciaForAccount(PDO $pdo, string $uid, string $email, ?string $number = null): array {
    constanciaOwnersEnsure($pdo);
    $sql = 'SELECT c.number, c.holder_name, c.asset_name, c.asset_type, c.version, c.visibility, c.status, c.tsa_gen_time, c.fingerprint, c.ai_use, c.credential_json, o.assigned_at
        FROM constancias c JOIN constancia_owners o ON o.number = c.number
        WHERE c.status = \'vigente\' AND (o.owner_uid = ? OR (o.owner_uid IS NULL AND o.owner_email = ?))' . ($number !== null ? ' AND c.number = ?' : '') . ' ORDER BY o.assigned_at DESC LIMIT 200';
    $st = $pdo->prepare($sql);
    $st->execute($number !== null ? [$uid, strtolower($email), $number] : [$uid, strtolower($email)]);
    return $st->fetchAll();
}

function constanciaSendFile(array $row, string $ext): void {
    if ($ext === 'jsonld') {   // the signed credential exactly as signed (owner download; also for private constancias)
        $bytes = (string)((constanciaReadCod((string)$row['cod']) ?? [])['credential.json'] ?? '');
        if ($bytes === '') { constanciaJson(['ok' => false, 'error' => 'Paquete incompleto'], 500); return; }
        header('Content-Type: application/vc+ld+json; charset=utf-8');
        header('Content-Disposition: attachment; filename="' . $row['number'] . '.credential.jsonld"');
        header('Content-Length: ' . strlen($bytes));
        header('Cache-Control: private, no-store');
        header('X-Content-Type-Options: nosniff');
        echo $bytes;
        return;
    }
    try { $bytes = $ext === 'pdf' ? constanciaStoredPdf($row) : (string)$row['cod']; }
    catch (Throwable) { constanciaJson(['ok' => false, 'error' => 'No se pudo generar el PDF.'], 500); return; }
    header('Content-Type: ' . ($ext === 'pdf' ? 'application/pdf' : 'application/octet-stream'));
    header('Content-Disposition: ' . (isset($_GET['inline']) && $ext === 'pdf' ? 'inline' : 'attachment') . '; filename="' . $row['number'] . '.' . $ext . '"');
    header('Content-Length: ' . strlen($bytes));
    header('Cache-Control: private, no-store');
    header('X-Content-Type-Options: nosniff');
    echo $bytes;
}

function constanciaRowByNumber(PDO $pdo, string $number): ?array {
    if (!preg_match('/^HC-\d{4}-\d{6}$/', $number)) return null;
    $st = $pdo->prepare('SELECT * FROM constancias WHERE number = ?');
    $st->execute([$number]);
    return constanciaRowOut($pdo, $st->fetch()) ?: null;
}

/** Verification payload shared by the JSON API and the HTML page. Private constancias hide holder and asset. */
function constanciaPublicView(array $row, ?string $h = null): array {
    // The checks spawn openssl and walk the ledger: cache them briefly (APCu) so a public endpoint cannot be used to burn CPU.
    $cacheKey = 'constancia:' . $row['number'] . ':' . $row['status'] . ':' . substr($row['fingerprint'], 0, 16);
    $cached = function_exists('apcu_fetch') ? apcu_fetch($cacheKey, $hit) : false;
    if ($cached !== false && !empty($hit)) {
        [$verify, $ledgerBreak] = $cached;
    } else {
        // Without APCu the checks still run once per constancia and request (the batch API asks for many at once):
        // the ledger walk is shared by the whole request and each package is verified once.
        static $ledgerMemo = false, $verifyMemo = [];
        $files = constanciaReadCod((string)$row['cod']) ?? [];
        $verify = $verifyMemo[$cacheKey] ??= constanciaVerifyPackage($files, constanciaDidDocument(), constanciaCaFile());
        if ($ledgerMemo === false) $ledgerMemo = constanciaLedgerCheck(constanciaDb());
        $ledgerBreak = $ledgerMemo;
        if (function_exists('apcu_store')) apcu_store($cacheKey, [$verify, $ledgerBreak], 60);
    }
    $public = $row['visibility'] === 'public';
    $view = [
        'ok' => true, 'number' => $row['number'], 'status' => $row['status'], 'revokedAt' => $row['revoked_at'], 'visibility' => $row['visibility'],
        'domain' => constanciaDomain(), 'issuer' => constanciaIssuerDid(), 'fingerprint' => $row['fingerprint'],
        'genTimeUtc' => $row['tsa_gen_time'], 'genTimeAst' => constanciaAstTime($row['tsa_gen_time']),
        'tsa' => $row['tsa_name'] ?: parse_url((string)$row['tsa_url'], PHP_URL_HOST), 'template' => $row['template_version'],
        'verify' => $verify, 'ledgerIntact' => $ledgerBreak === null, 'sealSvg' => constanciaSealSvg($row['seal_seed'], 180),
        'hProvided' => $h !== null, 'hMatches' => $h !== null ? hash_equals(substr($row['fingerprint'], 0, 32), strtolower($h)) : null,
        'chainVerified' => (bool)($verify['chain'] ?? false),
    ];
    // a published project of this constancia (mode A): only its https address, see constanciaProjectPublic()
    require_once __DIR__ . '/constancia-projects.php';
    if ($project = constanciaProjectPublic(constanciaDb(), (string)$row['number'], (string)$row['status'])) $view['project'] = $project;
    // mode B: the owner's linked server, declared by the owner (not covered by the constancia's hashes)
    require_once __DIR__ . '/constancia-server-links.php';
    if ($server = constanciaServerPublic(constanciaDb(), (string)$row['number'], (string)$row['status'])) $view['server'] = $server;
    if ($public) {
        $view['holder'] = $row['holder_name']; $view['asset'] = ['name' => $row['asset_name'], 'type' => CONSTANCIA_ASSET_TYPES[$row['asset_type']] ?? $row['asset_type'], 'version' => $row['version'], 'digest' => $row['digest'],
            'merkleRoot' => $row['merkle_root'], 'files' => $row['manifest_json'] ? json_decode($row['manifest_json'], true) : null];
        // AI provenance is read from the signed credential itself (the checks above cover it), never from a separate column.
        $credential = json_decode((string)$row['credential_json'], true);
        $view['aiUse'] = CONSTANCIA_AI_USE[$row['ai_use']] ?? $row['ai_use'];
        $view['aiUseKey'] = (string)$row['ai_use'];
        $view['validFrom'] = (string)($credential['validFrom'] ?? $row['tsa_gen_time']);
        $view['aiProvenance'] = $credential['credentialSubject']['declaration']['aiProvenance'] ?? null;
        $view['aiProvenanceFiles'] = $credential['credentialSubject']['declaration']['aiProvenanceFiles'] ?? null;
        $view['codes'] = $credential['credentialSubject']['codes'] ?? null;   // QR, Code 128 and text codes printed on the certificate (signed)
        $view['qsl'] = $credential['credentialSubject']['qsl'] ?? null;       // QSL / SIL-188 horizontal vector lines + user label (signed)
        $view['laboratory'] = $credential['credentialSubject']['laboratory'] ?? null;   // OpencriptG issuance + DVC-FP/1 fingerprint (signed)
    }
    return $view;
}

/**
 * Batch verification for integrators: POST {"items": ["HC-…", {"number": "HC-…", "sha512": "<128 hex>"}, …]} (1–50).
 * Same checks as the public page for each constancia; with a file SHA-512 it also says whether the file is the
 * registered asset (or one file of its Merkle manifest). Private constancias report state and checks only, never
 * whether a file matches. Open CORS (no credentials), rate-limited per IP.
 */
function constanciaVerifyBatch(string $method): void {
    header_remove('Access-Control-Allow-Credentials');   // public data: any origin, never with cookies
    header_remove('Vary');
    header('Access-Control-Allow-Origin: *');
    header('Access-Control-Allow-Methods: POST, OPTIONS');
    header('Access-Control-Allow-Headers: Content-Type, Authorization');
    header('Access-Control-Max-Age: 600');
    if ($method === 'OPTIONS') { http_response_code(204); return; }
    if ($method !== 'POST') { constanciaJson(['ok' => false, 'error' => 'Método no permitido'], 405); return; }
    // Integrators with an API key get its own quota; everybody else the anonymous per-IP one.
    require_once __DIR__ . '/constancia-apikeys.php';
    $apiKey = constanciaApiKeyFromRequest(constanciaDb());
    $limited = function_exists('securityRateAllowSliding');
    if ($apiKey === false) {
        if ($limited && empty(securityRateAllowSliding('constancia_verify_batch_badkey', 10, 60)['allowed'])) { header('Retry-After: 60'); constanciaJson(['ok' => false, 'error' => 'Demasiados intentos.'], 429); return; }
        header('WWW-Authenticate: Bearer');
        constanciaJson(['ok' => false, 'error' => 'Clave de API no válida o revocada.'], 401); return;
    }
    $quota = $apiKey ? (int)$apiKey['per_minute'] : 10;
    header('X-RateLimit-Limit: ' . $quota);
    if ($limited && empty(($apiKey ? securityRateAllowSliding('constancia_verify_batch_key', $quota, 60, 'apikey-' . $apiKey['id']) : securityRateAllowSliding('constancia_verify_batch', 10, 60))['allowed'])) {
        header('Retry-After: 60');
        constanciaJson(['ok' => false, 'error' => $apiKey ? 'Has superado la cuota por minuto de tu clave.' : 'Demasiadas verificaciones. Espera un minuto (o usa una clave de API).'], 429); return;
    }
    $body = constanciaBody(65536);
    $items = is_array($body) ? ($body['items'] ?? null) : null;
    if (!is_array($items) || !array_is_list($items) || !$items || count($items) > 50) {
        constanciaJson(['ok' => false, 'error' => 'Envía JSON {"items": [...]} con 1 a 50 constancias.'], 400); return;
    }
    require_once __DIR__ . '/constancia-metrics.php';
    constanciaCountHit('batch_api', count($items));
    if ($apiKey) constanciaApiKeyRecord(constanciaDb(), (string)$apiKey['id'], count($items));
    $pdo = constanciaDb(); $results = []; $rowsSeen = [];
    foreach ($items as $item) {
        $number = is_string($item) ? $item : (is_array($item) ? (string)($item['number'] ?? '') : '');
        $sha = is_array($item) && isset($item['sha512']) ? strtolower((string)$item['sha512']) : null;
        if (!preg_match('/^HC-\d{4}-\d{6}$/D', $number)) { $results[] = ['number' => mb_substr($number, 0, 32), 'found' => false, 'error' => 'invalid_number']; continue; }
        if ($sha !== null && !constanciaIsHex($sha, 128)) { $results[] = ['number' => $number, 'found' => false, 'error' => 'invalid_sha512']; continue; }
        $row = $rowsSeen[$number] ??= (constanciaRowByNumber($pdo, $number) ?: false);
        if (!$row) { $results[] = ['number' => $number, 'found' => false]; continue; }
        $view = constanciaPublicView($row);
        $out = ['number' => $number, 'found' => true, 'status' => $view['status'], 'visibility' => $view['visibility'],
            'valid' => (bool)($view['verify']['ok'] ?? false) && $view['ledgerIntact'] && $view['status'] === 'vigente',
            'checks' => array_map(fn($c) => ['id' => $c['id'], 'ok' => (bool)$c['ok']], $view['verify']['checks'] ?? []),
            'ledgerIntact' => $view['ledgerIntact'], 'genTimeUtc' => $view['genTimeUtc'], 'fingerprint' => $view['fingerprint'],
            'verifyUrl' => constanciaVerifyUrl($number)];
        if ($sha !== null) {
            if ($view['visibility'] !== 'public') $out['fileMatch'] = null;   // never an oracle for private assets
            else $out['fileMatch'] = hash_equals((string)$view['asset']['digest'], $sha) || in_array($sha, array_column($view['asset']['files'] ?? [], 'sha512'), true);
        }
        if ($view['visibility'] === 'public' && isset($view['aiProvenance'])) $out['aiProvenance'] = $view['aiProvenance'];
        $results[] = $out;
    }
    constanciaJson(['ok' => true, 'count' => count($results), 'results' => $results]);
}

function constanciaHandleApi($uri): bool {
    $uri = (string)$uri;
    if (!str_starts_with($uri, '/api/constancia/')) return false;
    $path = substr($uri, strlen('/api/constancia/'));
    $method = $_SERVER['REQUEST_METHOD'] ?? 'GET';
    // Hourly upkeep (Bitcoin confirmations, anchoring older constancias, webhook retries) after this response:
    // no external cron needed. Only on API requests, whose responses carry Content-Length so nobody waits.
    require_once __DIR__ . '/constancia-maintenance.php';
    constanciaMaintenanceTick();

    // ----- public
    if ($path === 'ledger-head') {
        if ($method !== 'GET') { constanciaJson(['ok' => false, 'error' => 'Método no permitido'], 405); return true; }
        $anchor = constanciaLedgerAnchorPublic(constanciaDb());
        if (!$anchor) { constanciaJson(['ok' => false, 'error' => 'Aún no hay ancla pública.'], 404); return true; }
        header('Access-Control-Allow-Origin: *');
        header('Cache-Control: public, max-age=60');
        constanciaJson(['ok' => true] + $anchor);
        return true;
    }
    if (preg_match('#^public/hsc/(HC-\d{4}-\d{6})$#D', $path, $m)) {
        if ($method !== 'GET') { constanciaJson(['ok' => false, 'error' => 'Método no permitido'], 405); return true; }
        if (function_exists('securityRateAllowSliding') && empty(securityRateAllowSliding('constancia_hsc_public', 60, 60)['allowed'])) { constanciaJson(['ok' => false, 'error' => 'Demasiadas consultas.'], 429); return true; }
        require_once __DIR__ . '/constancia-hsc.php';
        $pdo = constanciaDb();
        $st = $pdo->prepare("SELECT number, visibility, status, digest, fingerprint, ledger_hash FROM constancias WHERE number = ? AND visibility = 'public'");
        $st->execute([$m[1]]);
        $row = $st->fetch(PDO::FETCH_ASSOC);
        $hsc = $row ? constanciaHscRecord($pdo, $row) : null;
        if ($hsc === null) { constanciaJson(['ok' => false, 'error' => 'HSC público no encontrado.'], 404); return true; }
        require_once __DIR__ . '/constancia-hsc-ownership.php';
        $hsc['ownership'] = constanciaHscOwner($pdo, $m[1]);
        header('Access-Control-Allow-Origin: *');
        constanciaJson(['ok' => true, 'hsc' => $hsc]);
        return true;
    }
    if ($path === 'public/verify-batch') { constanciaVerifyBatch($method); return true; }
    if ($path === 'public/transparency') {
        if ($method !== 'GET') { constanciaJson(['ok' => false, 'error' => 'Método no permitido'], 405); return true; }
        require_once __DIR__ . '/constancia-transparency.php';
        header('Access-Control-Allow-Origin: *');
        header('Cache-Control: public, max-age=60');
        constanciaJson(constanciaTransparencyData(constanciaDb())); return true;
    }
    if (preg_match('#^public/(HC-\d{4}-\d{6})(\.cod|\.jsonld|\.ots|\.content-credential\.json)?$#', $path, $m)) {
        if ($method !== 'GET') { constanciaJson(['ok' => false, 'error' => 'Método no permitido'], 405); return true; }
        $row = constanciaRowByNumber(constanciaDb(), $m[1]);
        if (!$row) { constanciaJson(['ok' => false, 'error' => 'Constancia no encontrada'], 404); return true; }
        if (($m[2] ?? '') === '.content-credential.json') {
            if ($row['visibility'] !== 'public') { constanciaJson(['ok' => false, 'error' => 'Constancia privada'], 403); return true; }
            require_once __DIR__ . '/constancia-content-credential.php';
            constanciaContentCredentialSend($row, true); return true;
        }
        if (($m[2] ?? '') === '.ots') {
            if ($row['visibility'] !== 'public') { constanciaJson(['ok' => false, 'error' => 'Constancia privada'], 403); return true; }
            require_once __DIR__ . '/constancia-ots.php';
            $proof = constanciaOtsProof(constanciaDb(), $m[1]);
            if (!$proof) { constanciaJson(['ok' => false, 'error' => 'El anclaje en Bitcoin aún no está disponible para esta constancia.'], 404); return true; }
            constanciaOtsSend($proof); return true;
        }
        if (($m[2] ?? '') === '.jsonld') {
            // Portable provenance: the signed credential exactly as signed (JCS bytes from the .cod), so anyone can
            // check the eddsa-jcs-2022 proof against the issuer's did.json without this platform.
            if ($row['visibility'] !== 'public') { constanciaJson(['ok' => false, 'error' => 'Constancia privada'], 403); return true; }
            $files = constanciaReadCod((string)$row['cod']) ?? [];
            $credential = (string)($files['credential.json'] ?? '');
            if ($credential === '') { constanciaJson(['ok' => false, 'error' => 'Paquete incompleto'], 500); return true; }
            header('Content-Type: application/vc+ld+json; charset=utf-8');
            header('Content-Disposition: attachment; filename="' . $row['number'] . '.credential.jsonld"');
            header('Content-Length: ' . strlen($credential));
            header('Access-Control-Allow-Origin: *');
            header('X-Content-Type-Options: nosniff');
            echo $credential;
            return true;
        }
        if (!empty($m[2])) {
            if ($row['visibility'] !== 'public') { constanciaJson(['ok' => false, 'error' => 'Constancia privada'], 403); return true; }
            header('Content-Type: application/octet-stream');
            header('Content-Disposition: attachment; filename="' . $row['number'] . '.cod"');
            header('Content-Length: ' . strlen($row['cod']));
            header('X-Content-Type-Options: nosniff');
            echo $row['cod'];
            return true;
        }
        $h = isset($_GET['h']) && is_string($_GET['h']) && constanciaIsHex($_GET['h'], 32) ? $_GET['h'] : null;
        constanciaJson(constanciaPublicView($row, $h));
        return true;
    }

    // ----- account: free for any signed-in account (no signature); only the approved constancias assigned to it
    if ($path === 'mine' || str_starts_with($path, 'mine/')) {
        if ($method !== 'GET' && !(in_array($path, ['mine/requests', 'mine/requests/seen', 'mine/projects', 'mine/projects/file', 'mine/servers', 'mine/seal'], true) && $method === 'POST')) { constanciaJson(['ok' => false, 'error' => 'Método no permitido'], 405); return true; }
        require_once __DIR__ . '/platform-auth-lib.php';
        $session = hashcodAuthSession();
        if ($session === null) { constanciaJson(['ok' => false, 'code' => 'signin_required', 'error' => 'Inicia sesión con tu cuenta para ver tus constancias.'], 401); return true; }
        $pdo = constanciaDb();
        // Mode B: one of the account's servers («Mis servidores») linked to one of its vigente constancias.
        if ($path === 'mine/servers') {
            require_once __DIR__ . '/constancia-server-links.php';
            require_once __DIR__ . '/hashcod-nodes-lib.php';
            $uid = (string)$session['uid'];
            $list = static function () use ($pdo, $uid): array {
                $links = constanciaServerLinks($pdo, $uid);
                $byNode = array_flip($links);
                return ['ok' => true, 'publishing' => hncfReady(),
                    'servers' => array_map(static fn($n) => constanciaServerOwnerView($n) + ['linkedTo' => $byNode[$n['id']] ?? null], hnodesForOwner($uid)),
                    'links' => $links];
            };
            if ($method === 'GET') { constanciaJson($list()); return true; }
            if (!mldsaOriginAllowed() || ($_SERVER['HTTP_SEC_FETCH_SITE'] ?? '') === 'cross-site') { constanciaJson(['ok' => false, 'error' => 'Same-origin request required.'], 403); return true; }
            $body = constanciaBody(4096);
            if ($body === null) { constanciaJson(['ok' => false, 'error' => 'JSON no válido.'], 400); return true; }
            $action = (string)($body['action'] ?? ''); $number = (string)($body['number'] ?? '');
            if (!preg_match('/^HC-\d{4}-\d{6}$/', $number) || !constanciaForAccount($pdo, $uid, (string)$session['email'], $number)) { constanciaJson(['ok' => false, 'error' => 'Constancia no encontrada.'], 404); return true; }
            if ($action === 'link') {
                require_once __DIR__ . '/platform-period-lib.php';
                platformPaidGuard();
                try { constanciaServerLink($pdo, $uid, constanciaRowByNumber($pdo, $number), (string)($body['server'] ?? '')); }
                catch (InvalidArgumentException $e) { constanciaJson(['ok' => false, 'error' => $e->getMessage()], 422); return true; }
            } elseif ($action === 'unlink') constanciaServerUnlink($pdo, $uid, $number);
            else { constanciaJson(['ok' => false, 'error' => 'Acción desconocida.'], 422); return true; }
            constanciaJson($list());
            return true;
        }
        // Tokenized projects hosted by the platform (mode A): only files whose SHA-512 the constancia commits to.
        if ($path === 'mine/projects' || $path === 'mine/projects/file') {
            require_once __DIR__ . '/constancia-projects.php';
            $uid = (string)$session['uid'];
            if ($method === 'GET') {
                constanciaProjectSchema($pdo);
                $st = $pdo->prepare('SELECT * FROM projects WHERE owner_uid = ? ORDER BY created_at DESC');
                $st->execute([$uid]);
                $out = [];
                foreach ($st->fetchAll(PDO::FETCH_ASSOC) as $project) { $row = constanciaRowByNumber($pdo, (string)$project['number']); if ($row) $out[] = constanciaProjectOut($pdo, $project, $row); }
                constanciaJson(['ok' => true, 'projects' => $out, 'limits' => constanciaProjectLimits(), 'domain' => constanciaProjectsDomain(), 'ready' => constanciaProjectsReady()]);
                return true;
            }
            if (!mldsaOriginAllowed() || ($_SERVER['HTTP_SEC_FETCH_SITE'] ?? '') === 'cross-site') { constanciaJson(['ok' => false, 'error' => 'Same-origin request required.'], 403); return true; }
            if ($path === 'mine/projects/file' && !constanciaProjectsReady()) { constanciaJson(['ok' => false, 'code' => 'projects_not_ready', 'error' => CONSTANCIA_PROJECTS_NOT_READY], 503); return true; }
            if ($path === 'mine/projects/file') {
                // raw bytes (application/octet-stream forces a CORS preflight cross-origin); ?number=HC-…&path=…
                if (!str_starts_with(strtolower((string)($_SERVER['CONTENT_TYPE'] ?? '')), 'application/octet-stream')) { constanciaJson(['ok' => false, 'error' => 'Envía el archivo como application/octet-stream.'], 415); return true; }
                require_once __DIR__ . '/platform-period-lib.php';
                platformPaidGuard();
                if (function_exists('securityRateAllowSliding') && empty(securityRateAllowSliding('constancia_project_file_' . substr(hash('sha256', $uid), 0, 16), 600, 3600)['allowed'])) {
                    constanciaJson(['ok' => false, 'error' => 'Demasiadas subidas. Inténtalo más tarde.'], 429); return true;
                }
                $number = (string)($_GET['number'] ?? ''); $filePath = (string)($_GET['path'] ?? '');
                $project = preg_match('/^HC-\d{4}-\d{6}$/', $number) ? constanciaProjectGet($pdo, $number) : null;
                if (!$project || !hash_equals((string)$project['owner_uid'], $uid)) { constanciaJson(['ok' => false, 'error' => 'Proyecto no encontrado.'], 404); return true; }
                $row = constanciaRowByNumber($pdo, $number);
                if (!$row || $row['status'] !== 'vigente') { constanciaJson(['ok' => false, 'error' => 'La constancia está revocada.'], 410); return true; }
                $max = constanciaProjectLimits()['fileBytes'];
                $bytes = file_get_contents('php://input', false, null, 0, $max + 1);
                try { $file = constanciaProjectAddFile($pdo, $project, $row, $filePath, (string)$bytes); }
                catch (InvalidArgumentException $e) { constanciaJson(['ok' => false, 'error' => $e->getMessage()], 422); return true; }
                constanciaJson(['ok' => true, 'file' => $file, 'project' => constanciaProjectOut($pdo, constanciaProjectGet($pdo, $number), $row)], 201);
                return true;
            }
            $body = constanciaBody(8192);
            if ($body === null) { constanciaJson(['ok' => false, 'error' => 'JSON no válido.'], 400); return true; }
            $action = (string)($body['action'] ?? ''); $number = (string)($body['number'] ?? '');
            if (!preg_match('/^HC-\d{4}-\d{6}$/', $number)) { constanciaJson(['ok' => false, 'error' => 'Número de constancia no válido.'], 422); return true; }
            // unpublish and delete always work; creating, uploading and publishing wait for the shared store
            if (in_array($action, ['create', 'publish'], true) && !constanciaProjectsReady()) { constanciaJson(['ok' => false, 'code' => 'projects_not_ready', 'error' => CONSTANCIA_PROJECTS_NOT_READY], 503); return true; }
            try {
                if ($action === 'create') {
                    require_once __DIR__ . '/platform-period-lib.php';
                    platformPaidGuard();
                    if (!constanciaForAccount($pdo, $uid, (string)$session['email'], $number)) { constanciaJson(['ok' => false, 'error' => 'Constancia no encontrada.'], 404); return true; }
                    $row = constanciaRowByNumber($pdo, $number);
                    $project = constanciaProjectCreate($pdo, $uid, $row, (string)($body['slug'] ?? ''));
                    constanciaJson(['ok' => true, 'project' => constanciaProjectOut($pdo, $project, $row)], 201);
                    return true;
                }
                $project = constanciaProjectGet($pdo, $number);
                if (!$project || !hash_equals((string)$project['owner_uid'], $uid)) { constanciaJson(['ok' => false, 'error' => 'Proyecto no encontrado.'], 404); return true; }
                if ($action === 'publish') { require_once __DIR__ . '/platform-period-lib.php'; platformPaidGuard(); }
                $row = constanciaRowByNumber($pdo, $number);
                $after = constanciaProjectAction($pdo, $project, $row, $action);
                constanciaJson(['ok' => true, 'project' => $after ? constanciaProjectOut($pdo, $after, $row) : null]);
            } catch (InvalidArgumentException $e) { constanciaJson(['ok' => false, 'error' => $e->getMessage()], 422); }
            return true;
        }
        // Just the number of unseen updates, for the dot on the seal button: tiny, private, cached for 60 s by the browser.
        if ($path === 'mine/requests/unseen') {
            require_once __DIR__ . '/constancia-requests.php';
            header('Cache-Control: private, max-age=60');
            header('Vary: Cookie');   // another account signing in on the same browser never reuses this count
            constanciaJson(['ok' => true, 'unseen' => constanciaRequestsUnseen($pdo, (string)$session['uid'])]);
            return true;
        }
        // «Novedades»: the account marks the issued/rejected updates of its requests as seen (same-origin only).
        if ($path === 'mine/requests/seen') {
            if ($method !== 'POST') { constanciaJson(['ok' => false, 'error' => 'Método no permitido'], 405); return true; }
            if (!mldsaOriginAllowed() || ($_SERVER['HTTP_SEC_FETCH_SITE'] ?? '') === 'cross-site') { constanciaJson(['ok' => false, 'error' => 'Same-origin request required.'], 403); return true; }
            require_once __DIR__ . '/constancia-requests.php';
            constanciaJson(['ok' => true, 'seenAt' => constanciaRequestsMarkSeen($pdo, (string)$session['uid'])]);
            return true;
        }
        // Self-service requests: the account sends the file hash (computed in its browser) and the details; admin issues.
        if ($path === 'mine/requests') {
            require_once __DIR__ . '/constancia-requests.php';
            if ($method === 'GET') { constanciaJson(['ok' => true, 'requests' => constanciaRequestsForAccount($pdo, (string)$session['uid']), 'limits' => ['pending' => CONSTANCIA_REQUEST_MAX_PENDING, 'month' => CONSTANCIA_REQUEST_MAX_MONTH]]); return true; }
            if (!mldsaOriginAllowed() || ($_SERVER['HTTP_SEC_FETCH_SITE'] ?? '') === 'cross-site') { constanciaJson(['ok' => false, 'error' => 'Same-origin request required.'], 403); return true; }
            require_once __DIR__ . '/platform-period-lib.php';
            platformPaidGuard();   // Premium+ (exits with 403 JSON otherwise)
            require_once __DIR__ . '/account-addons-lib.php';
            accountAddonGuard('psot');   // the PSOT certificate is sold apart: only accounts an administrator assigned it to can ask for one
            if (function_exists('securityRateAllowSliding') && empty(securityRateAllowSliding('constancia_request_' . substr(hash('sha256', (string)$session['uid']), 0, 16), 10, 3600)['allowed'])) {
                constanciaJson(['ok' => false, 'error' => 'Demasiadas solicitudes. Inténtalo más tarde.'], 429); return true;
            }
            $body = constanciaBody(1048576);   // a 200-file batch with provenance per file is ~350 KB (more with accents)
            if ($body === null) { constanciaJson(['ok' => false, 'error' => 'JSON no válido.'], 400); return true; }
            try { constanciaJson(['ok' => true, 'request' => constanciaRequestCreate($pdo, (string)$session['uid'], (string)$session['email'], $body)], 201); }
            catch (InvalidArgumentException $e) {
                $fields = json_decode($e->getMessage(), true);
                constanciaJson(is_array($fields) ? ['ok' => false, 'error' => 'Revisa los campos marcados.', 'fields' => $fields] : ['ok' => false, 'error' => $e->getMessage()], 422);
            }
            return true;
        }
        // Direct self-service certificate issuance: strictly gated to accounts signed in with an active hourly rental plan (5h, 15h, 24h).
        if ($path === 'mine/seal') {
            if ($method !== 'POST') { constanciaJson(['ok' => false, 'error' => 'Método no permitido'], 405); return true; }
            if (!mldsaOriginAllowed() || ($_SERVER['HTTP_SEC_FETCH_SITE'] ?? '') === 'cross-site') { constanciaJson(['ok' => false, 'error' => 'Same-origin request required.'], 403); return true; }
            $rental = hashcodAuthRentalActive($session);
            if ($rental === null) {
                constanciaJson(['ok' => false, 'code' => 'rental_plan_required', 'error' => 'Solo las cuentas que entraron con un plan por horas activo (5h, 15h o 24h) pueden emitir certificados.'], 403);
                return true;
            }
            if (function_exists('securityRateAllowSliding') && empty(securityRateAllowSliding('constancia_mine_seal_' . substr(hash('sha256', (string)$session['uid']), 0, 16), 20, 3600)['allowed'])) {
                constanciaJson(['ok' => false, 'error' => 'Demasiadas emisiones. Inténtalo más tarde.'], 429);
                return true;
            }
            $body = constanciaBody(1048576);
            if ($body === null) { constanciaJson(['ok' => false, 'error' => 'Solicitud no válida.'], 400); return true; }
            unset($body['ownerEmail'], $body['laboratory']);
            try {
                $result = constanciaSeal($body);
            } catch (InvalidArgumentException $e) {
                constanciaJson(['ok' => false, 'error' => 'Revisa los campos marcados.', 'code' => 'invalid', 'fields' => json_decode($e->getMessage(), true) ?: []], 422);
                return true;
            } catch (RuntimeException $e) {
                $map = ['issuer_not_configured' => 'Falta configurar la llave del emisor (HASHCOD_SEAL_ED25519_SEED_B64).', 'tsa_not_configured' => 'Falta configurar la autoridad de sello de tiempo (HASHCOD_TSA_URL).',
                    'tsa_unreachable' => 'La autoridad de sello de tiempo no respondió; no se emitió ninguna constancia.', 'tsa_query' => 'Este entorno no tiene el comando openssl necesario para el sello de tiempo.', 'tsa_rejected' => 'La autoridad de sello de tiempo rechazó la solicitud.'];
                $code = $e->getMessage();
                error_log('constancia mine/seal failed: ' . $code);
                constanciaJson(['ok' => false, 'error' => $map[$code] ?? 'No se pudo emitir la constancia.', 'code' => $code], str_ends_with($code, 'not_configured') ? 503 : 502);
                return true;
            } catch (Throwable $e) {
                error_log('constancia mine/seal error: ' . $e->getMessage());
                constanciaJson(['ok' => false, 'error' => 'No se pudo emitir la constancia.', 'code' => 'internal'], 500);
                return true;
            }
            $owner = ['uid' => (string)$session['uid'], 'email' => (string)$session['email']];
            constanciaAssignOwner(constanciaDb(), $result['number'], $owner);
            $row = constanciaRowByNumber(constanciaDb(), $result['number']);
            $pdfReady = false;
            try { constanciaStoredPdf($row); $pdfReady = true; } catch (Throwable $pdfErr) { error_log('constancia mine/seal pdf render failed: ' . $pdfErr->getMessage()); }
            constanciaJson([
                'ok' => true,
                'number' => $result['number'],
                'fingerprint' => $result['fingerprint'],
                'digest' => $result['digest'],
                'merkleRoot' => $result['merkleRoot'],
                'genTimeUtc' => gmdate('Y-m-d H:i:s', strtotime($result['genTime'])) . ' UTC',
                'genTimeAst' => constanciaAstTime($result['genTime']),
                'verifyUrl' => constanciaVerifyUrl($result['number']),
                'pdfReady' => $pdfReady,
                'rental' => $rental,
                'qsl' => $result['qsl'] ?? null,
            ], 201);
            return true;
        }
        if ($path === 'mine') {
            // The owner's own constancias: links, the badge snippet and the signed AI provenance (also for private ones).
            require_once __DIR__ . '/constancia-ots.php';
            $rental = hashcodAuthRentalActive($session);
            $items = array_map(static function (array $row): array {
                $subject = (json_decode((string)$row['credential_json'], true) ?: [])['credentialSubject'] ?? [];
                $declaration = $subject['declaration'] ?? [];
                $qsl = is_array($subject['qsl'] ?? null) ? $subject['qsl'] : null;
                unset($row['credential_json']);
                $verify = constanciaVerifyUrl($row['number']);
                $ots = constanciaOtsProof(constanciaDb(), $row['number']);
                return $row + ['otsReady' => (bool)$ots, 'otsHeight' => $ots && $ots['status'] === 'complete' ? (int)$ots['bitcoin_height'] : null, 'verifyUrl' => constanciaVerifyUrl($row['number'], $row['fingerprint']), 'aiUseLabel' => CONSTANCIA_AI_USE[$row['ai_use']] ?? $row['ai_use'],
                    'aiProvenance' => $declaration['aiProvenance'] ?? null, 'aiProvenanceFiles' => $declaration['aiProvenanceFiles'] ?? null,
                    'qsl' => $qsl,
                    'badgeSnippet' => '<a href="' . $verify . '" target="_blank" rel="noopener"><img src="https://' . constanciaDomain() . '/badge/' . $row['number'] . '.svg" alt="Constancia ' . $row['number'] . ' verificable en Hashcod" height="20"></a>'];
            }, constanciaForAccount($pdo, (string)$session['uid'], (string)$session['email']));
            // pending Bitcoin anchors of this account are checked after the response (at most once an hour each)
            $due = array_values(array_intersect(array_column(array_filter($items, fn($i) => $i['otsReady'] && $i['otsHeight'] === null), 'number'), constanciaOtsPendingDue($pdo, 3600)));
            constanciaOtsUpgradeLater($due);
            constanciaJson(['ok' => true, 'items' => $items, 'canIssue' => $rental !== null, 'rental' => $rental]);
            return true;
        }
        // con deuda RaaS no se descarga nada de la cuenta (ver el PDF en la página sí)
        if (str_starts_with($path, 'mine/file/') && !(isset($_GET['inline']) && str_ends_with($path, '.pdf'))) { require_once __DIR__ . '/raas-debt-lib.php'; raasDebtNoDownload(); }
        if (preg_match('#^mine/file/(HC-\d{4}-\d{6})\.ots$#', $path, $m) && constanciaForAccount($pdo, (string)$session['uid'], (string)$session['email'], $m[1])) {
            require_once __DIR__ . '/constancia-ots.php';
            $proof = constanciaOtsProof($pdo, $m[1]);
            if ($proof) constanciaOtsSend($proof); else constanciaJson(['ok' => false, 'error' => 'El anclaje en Bitcoin aún no está disponible.'], 404);
            return true;
        }
        if (preg_match('#^mine/file/(HC-\d{4}-\d{6})\.content-credential\.json$#', $path, $m) && constanciaForAccount($pdo, (string)$session['uid'], (string)$session['email'], $m[1])) {
            require_once __DIR__ . '/constancia-content-credential.php';
            constanciaContentCredentialSend(constanciaRowByNumber($pdo, $m[1]), false);
            return true;
        }
        if (preg_match('#^mine/file/(HC-\d{4}-\d{6})\.(pdf|cod|jsonld)$#', $path, $m) && constanciaForAccount($pdo, (string)$session['uid'], (string)$session['email'], $m[1])) {
            constanciaSendFile(constanciaRowByNumber($pdo, $m[1]), $m[2]);
            return true;
        }
        constanciaJson(['ok' => false, 'error' => 'Constancia no encontrada'], 404);
        return true;
    }

    if ($path === 'hsc/network/replica') {
        require_once __DIR__ . '/constancia-hsc-network.php';
        if ($method !== 'GET') { constanciaJson(['ok' => false, 'error' => 'Método no permitido.'], 405); return true; }
        if (!constanciaHscReplicaAuthorized()) { constanciaJson(['ok' => false, 'error' => 'Acceso de réplica no autorizado.'], 403); return true; }
        constanciaHscNetworkSendSnapshot();
        return true;
    }

    // ----- everything else (sealing, fabrication, list, revoke, assign) exists only in the admin dashboard
    require_once __DIR__ . '/admin-device.php';
    if (!adminCredentialAuthorized()) { constanciaJson(['ok' => false, 'code' => 'admin_required', 'error' => 'El sellado de constancias solo está disponible en el panel de administración.'], 403); return true; }

    if (preg_match('#^hsc/ownership/(HC-\d{4}-\d{6})$#D', $path, $m)) {
        require_once __DIR__ . '/constancia-hsc-ownership.php';
        $pdo = constanciaDb();
        $number = $m[1];
        if ($method === 'GET') {
            $st = $pdo->prepare('SELECT status, visibility FROM constancias WHERE number = ?');
            $st->execute([$number]);
            $row = $st->fetch(PDO::FETCH_ASSOC);
            if (!$row) { constanciaJson(['ok' => false, 'error' => 'Constancia no encontrada.'], 404); return true; }
            constanciaJson(['ok' => true, 'network' => constanciaIssuerDid(), 'number' => $number,
                'status' => $row['status'], 'visibility' => $row['visibility'], 'ownership' => constanciaHscOwner($pdo, $number)]);
            return true;
        }
        if ($method !== 'POST') { constanciaJson(['ok' => false, 'error' => 'Método no permitido.'], 405); return true; }
        if (!mldsaOriginAllowed()) { constanciaJson(['ok' => false, 'error' => 'Origen no autorizado.'], 403); return true; }
        try {
            $ownership = constanciaHscCommitOwnership($pdo, $number, constanciaBody(4096) ?? []);
        } catch (InvalidArgumentException $error) {
            constanciaJson(['ok' => false, 'error' => $error->getMessage()], $error->getCode());
            return true;
        }
        constanciaAnchorLater();
        constanciaMirrorLater($number);
        constanciaJson(['ok' => true, 'ownership' => $ownership], 201);
        return true;
    }

    if ($path === 'hsc/network/snapshot') {
        require_once __DIR__ . '/constancia-hsc-network.php';
        if ($method !== 'GET') { constanciaJson(['ok' => false, 'error' => 'Método no permitido.'], 405); return true; }
        constanciaHscNetworkSendSnapshot();
        return true;
    }

    if ($path === 'hsc/coin' || preg_match('#^hsc/coin/(hsc1-[a-f0-9]{64})$#D', $path, $coinMatch)) {
        require_once __DIR__ . '/constancia-hsc-coin.php';
        if ($method === 'GET' && !empty($coinMatch[1])) {
            constanciaJson(['ok' => true, 'network' => constanciaIssuerDid(), 'balance' => constanciaHscBalance(constanciaDb(), $coinMatch[1])]);
            return true;
        }
        if ($method !== 'POST' || $path !== 'hsc/coin') { constanciaJson(['ok' => false, 'error' => 'Método no permitido.'], 405); return true; }
        if (!mldsaOriginAllowed()) { constanciaJson(['ok' => false, 'error' => 'Origen no autorizado.'], 403); return true; }
        try {
            $result = constanciaHscCoinCommit(constanciaDb(), constanciaBody(8192) ?? []);
        } catch (InvalidArgumentException $error) {
            constanciaJson(['ok' => false, 'error' => $error->getMessage()], $error->getCode());
            return true;
        }
        if (isset($result['proposal'])) { constanciaJson(['ok' => true] + $result, 202); return true; }
        constanciaAnchorLater();
        // A payment has no certificate row. The mirror queue also writes the whole ledger.
        constanciaMirrorLater($result['event']['number'] ?? CONSTANCIA_MIRROR_LEDGER_ONLY);
        constanciaJson(['ok' => true] + $result, 201);
        return true;
    }

    // Self-service constancia requests from accounts: queue, issue (after sealing) or reject — admin only.
    if ($path === 'requests') {
        require_once __DIR__ . '/constancia-requests.php';
        $pdo = constanciaDb();
        if ($method === 'GET') { constanciaJson(['ok' => true, 'requests' => constanciaRequestsQueue($pdo)]); return true; }
        if ($method !== 'POST') { constanciaJson(['ok' => false, 'error' => 'Método no permitido'], 405); return true; }
        $body = constanciaBody(8192) ?? [];
        $action = (string)($body['action'] ?? '');
        try { constanciaJson(['ok' => true, 'request' => constanciaRequestResolve($pdo, (string)($body['id'] ?? ''), $action, (string)($action === 'issued' ? ($body['number'] ?? '') : ($body['reason'] ?? '')))]); }
        catch (InvalidArgumentException $e) { constanciaJson(['ok' => false, 'error' => $e->getMessage()], 422); }
        return true;
    }

    if ($path === 'summary' && $method === 'GET') {
        require_once __DIR__ . '/constancia-metrics.php';
        constanciaJson(constanciaMetricsSummary(constanciaDb())); return true;
    }

    // Integrator API keys for verify-batch — admin only. The key is returned once at creation.
    if ($path === 'apikeys') {
        require_once __DIR__ . '/constancia-apikeys.php';
        $pdo = constanciaDb();
        if ($method === 'GET') { constanciaJson(['ok' => true, 'keys' => constanciaApiKeyList($pdo), 'limits' => ['min' => CONSTANCIA_APIKEY_MIN_RATE, 'max' => CONSTANCIA_APIKEY_MAX_RATE, 'anonymous' => 10]]); return true; }
        if ($method !== 'POST') { constanciaJson(['ok' => false, 'error' => 'Método no permitido'], 405); return true; }
        $body = constanciaBody(4096) ?? [];
        try {
            if (($body['action'] ?? '') === 'create') { [$rec, $key] = constanciaApiKeyCreate($pdo, (string)($body['name'] ?? ''), (int)($body['perMinute'] ?? 0)); constanciaJson(['ok' => true, 'key' => $rec, 'secret' => $key], 201); return true; }
            if (($body['action'] ?? '') === 'revoke') { constanciaJson(['ok' => constanciaApiKeyRevoke($pdo, (string)($body['id'] ?? ''))]); return true; }
        } catch (InvalidArgumentException $e) { constanciaJson(['ok' => false, 'error' => $e->getMessage()], 422); return true; }
        constanciaJson(['ok' => false, 'error' => 'Acción desconocida.'], 400); return true;
    }

    // Integrations: signed webhooks (constancia.issued / constancia.revoked) — admin only.
    if ($path === 'webhooks') {
        require_once __DIR__ . '/constancia-webhooks.php';
        $pdo = constanciaDb();
        if ($method === 'GET') {
            constanciaWebhookDeliverDue($pdo, 10);   // opportunistic: due retries also go out when the admin looks
            constanciaJson(['ok' => true, 'events' => CONSTANCIA_WEBHOOK_EVENTS, 'webhooks' => constanciaWebhookList($pdo)]); return true;
        }
        if ($method !== 'POST') { constanciaJson(['ok' => false, 'error' => 'Método no permitido'], 405); return true; }
        $body = constanciaBody(8192) ?? [];
        $action = (string)($body['action'] ?? '');
        try {
            if ($action === 'create') {
                [$hook, $secret] = constanciaWebhookCreate($pdo, (string)($body['url'] ?? ''), is_array($body['events'] ?? null) ? $body['events'] : []);
                constanciaJson(['ok' => true, 'webhook' => $hook, 'secret' => $secret], 201); return true;
            }
            $id = (string)($body['id'] ?? '');
            if (!preg_match('/^[a-f0-9-]{36}$/', $id)) { constanciaJson(['ok' => false, 'error' => 'Webhook incorrecto.'], 400); return true; }
            if ($action === 'delete') { constanciaJson(['ok' => constanciaWebhookDelete($pdo, $id)]); return true; }
            if ($action === 'test') {
                if (!constanciaWebhookEnqueue($pdo, 'ping', ['message' => 'Prueba de Hashcod: si ves esto, la firma y la URL funcionan.'], $id)) { constanciaJson(['ok' => false, 'error' => 'Webhook no encontrado.'], 404); return true; }
                constanciaJson(['ok' => true, 'result' => constanciaWebhookDeliverDue($pdo, 5)]); return true;
            }
        } catch (InvalidArgumentException $e) { constanciaJson(['ok' => false, 'error' => $e->getMessage()], 422); return true; }
        constanciaJson(['ok' => false, 'error' => 'Acción desconocida.'], 400); return true;
    }

    if ($path === 'status' && $method === 'GET') {
        constanciaJson(['ok' => true, 'unlocked' => true,
            'configured' => ['issuer' => constanciaIssuerKeypair() !== null, 'tsa' => constanciaTsaUrl() !== ''] + constanciaCapabilities(),
            'issuerDid' => constanciaIssuerDid(), 'domain' => constanciaDomain(), 'mirror' => constanciaMirrorReady(), 'autoKey' => !constanciaEnvSeedConfigured(), 'didUrl' => 'https://' . constanciaDomain() . '/.well-known/did.json', 'didHostMatches' => strtolower((string)preg_replace('/:\d+$/', '', (string)($_SERVER['HTTP_HOST'] ?? ''))) === constanciaDomain(), 'keyId' => constanciaKeyId(), 'declaration' => CONSTANCIA_DECLARATION, 'template' => CONSTANCIA_TEMPLATE_VERSION,
            'assetTypes' => CONSTANCIA_ASSET_TYPES, 'aiUse' => CONSTANCIA_AI_USE]);
        return true;
    }
    if ($path === 'assign' && $method === 'POST') {
        $body = constanciaBody(65536);
        $number = (string)($body['number'] ?? '');
        if ($body === null || !preg_match('/^HC-\d{4}-\d{6}$/', $number)) { constanciaJson(['ok' => false, 'error' => 'Constancia no válida.'], 422); return true; }
        $pdo = constanciaDb();
        if (!constanciaRowByNumber($pdo, $number)) { constanciaJson(['ok' => false, 'error' => 'Constancia no encontrada'], 404); return true; }
        $account = constanciaResolveAccount((string)($body['ownerEmail'] ?? ''));
        if (is_string($account)) { constanciaJson(['ok' => false, 'code' => 'owner_invalid', 'error' => $account], 422); return true; }
        constanciaAssignOwner($pdo, $number, $account);
        error_log('[constancia] ' . $number . ' assigned to account ' . ($account['uid'] ?? 'email-only'));
        constanciaJson(['ok' => true, 'number' => $number, 'ownerEmail' => $account['email'], 'ownerLinked' => $account['uid'] !== null]);
        return true;
    }
    if ($path === 'seal' && $method === 'POST') {
        $body = constanciaBody();
        if ($body === null) { constanciaJson(['ok' => false, 'error' => 'Solicitud no válida.'], 400); return true; }
        // The account the constancia is destined to: checked before anything is signed, so a typo spends no number.
        $owner = constanciaResolveAccount((string)($body['ownerEmail'] ?? ''));
        if (is_string($owner)) { constanciaJson(['ok' => false, 'error' => 'Revisa los campos marcados.', 'code' => 'invalid', 'fields' => ['ownerEmail' => $owner]], 422); return true; }
        unset($body['ownerEmail']);
        try {
            $result = constanciaSeal($body);
        } catch (InvalidArgumentException $e) {
            constanciaJson(['ok' => false, 'error' => 'Revisa los campos marcados.', 'code' => 'invalid', 'fields' => json_decode($e->getMessage(), true) ?: []], 422);
            return true;
        } catch (RuntimeException $e) {
            $map = ['issuer_not_configured' => 'Falta configurar la llave del emisor (HASHCOD_SEAL_ED25519_SEED_B64).', 'tsa_not_configured' => 'Falta configurar la autoridad de sello de tiempo (HASHCOD_TSA_URL).',
                'tsa_unreachable' => 'La autoridad de sello de tiempo no respondió; no se emitió ninguna constancia.', 'tsa_query' => 'Este entorno no tiene el comando openssl necesario para el sello de tiempo.', 'tsa_rejected' => 'La autoridad de sello de tiempo rechazó la solicitud.'];
            $code = $e->getMessage();
            error_log('constancia seal failed: ' . $code);
            constanciaJson(['ok' => false, 'error' => $map[$code] ?? 'No se pudo emitir la constancia.', 'code' => $code], str_ends_with($code, 'not_configured') ? 503 : 502);
            return true;
        } catch (Throwable $e) {
            error_log('constancia seal error: ' . $e->getMessage());
            constanciaJson(['ok' => false, 'error' => 'No se pudo emitir la constancia.', 'code' => 'internal'], 500);
            return true;
        }
        constanciaAssignOwner(constanciaDb(), $result['number'], $owner);
        // RaaS (2026-12-02): each PSOT certificate issued to an account is charged to that account (not to the administrator), at its current price (raasCatalog «psot-cert»).
        require_once __DIR__ . '/platform-raas-lib.php';
        try { raasChargeAccount($owner, 'psot-cert', 'Certificado PSOT ' . $result['number'] . ' emitido a tu cuenta'); } catch (Throwable $e) { error_log('[raas] psot: ' . get_class($e)); }
        // OpencriptG › Avisos: a los destinos que lo pidieron, después de responder. Sin datos personales (ni correo ni titular): número,
        // activo y enlace de verificación.
        require_once __DIR__ . '/hashcod-notify-lib.php';
        notifyEventLater('psot.issued', 'Constancia ' . $result['number'] . ' emitida', 'Activo: ' . mb_substr((string)($body['assetName'] ?? ''), 0, 120)
            . "\nSello de tiempo: " . gmdate('Y-m-d H:i:s', strtotime($result['genTime'])) . " UTC\nVerificación: " . constanciaVerifyUrl($result['number']));
        $row = constanciaRowByNumber(constanciaDb(), $result['number']);
        $pdfReady = false;
        try { constanciaStoredPdf($row); $pdfReady = true; } catch (Throwable) { /* the PDF can be regenerated on download */ }
        constanciaJson(['ok' => true, 'number' => $result['number'], 'fingerprint' => $result['fingerprint'], 'digest' => $result['digest'], 'merkleRoot' => $result['merkleRoot'], 'genTimeUtc' => gmdate('Y-m-d H:i:s', strtotime($result['genTime'])) . ' UTC', 'genTimeAst' => constanciaAstTime($result['genTime']),
            'verifyUrl' => constanciaVerifyUrl($result['number']), 'pdfReady' => $pdfReady, 'ownerEmail' => $owner['email']], 201);
        return true;
    }
    if ($path === 'list' && $method === 'GET') {
        $pdo = constanciaDb();
        constanciaOwnersEnsure($pdo);
        $rows = $pdo->query('SELECT c.number, c.holder_name, c.asset_name, c.asset_type, c.version, c.visibility, c.status, c.tsa_gen_time, c.revoked_at, o.owner_email FROM constancias c LEFT JOIN constancia_owners o ON o.number = c.number ORDER BY c.year DESC, c.seq DESC LIMIT 200')->fetchAll();
        constanciaJson(['ok' => true, 'items' => $rows]);
        return true;
    }
    if (preg_match('#^file/(HC-\d{4}-\d{6})\.(pdf|cod)$#', $path, $m) && $method === 'GET') {
        $row = constanciaRowByNumber(constanciaDb(), $m[1]);
        if (!$row) { constanciaJson(['ok' => false, 'error' => 'Constancia no encontrada'], 404); return true; }
        constanciaSendFile($row, $m[2]);
        return true;
    }
    if ($path === 'revoke' && $method === 'POST') {
        $body = constanciaBody(65536);
        $number = (string)($body['number'] ?? ''); $reason = trim((string)($body['reason'] ?? ''));
        if ($body === null || !preg_match('/^HC-\d{4}-\d{6}$/', $number) || mb_strlen($reason) < 3 || mb_strlen($reason) > 300) { constanciaJson(['ok' => false, 'error' => 'Indica el número y un motivo (3-300 caracteres).'], 422); return true; }
        $pdo = constanciaDb();
        constanciaBegin($pdo);
        try {
            $row = constanciaRowByNumber($pdo, $number);
            if (!$row || $row['status'] === 'revocada') { $pdo->exec('ROLLBACK'); constanciaJson(['ok' => false, 'error' => 'La constancia no existe o ya está revocada.'], 409); return true; }
            $at = gmdate('Y-m-d\TH:i:s\Z');
            constanciaLedgerAppend($pdo, ['event' => 'revoked', 'number' => $number, 'at' => $at, 'reason' => $reason]);
            $pdo->prepare("UPDATE constancias SET status='revocada', revoked_at=?, revoke_reason=? WHERE number=?")->execute([$at, $reason, $number]);
            $pdo->exec('COMMIT');
        } catch (Throwable $e) { $pdo->exec('ROLLBACK'); error_log('constancia revoke: ' . $e->getMessage()); constanciaJson(['ok' => false, 'error' => 'No se pudo revocar.'], 500); return true; }
        constanciaAnchorLater();
        constanciaMirrorLater($number);
        require_once __DIR__ . '/constancia-webhooks.php';
        constanciaWebhookNotify('constancia.revoked', $number);
        constanciaJson(['ok' => true, 'number' => $number, 'status' => 'revocada']);
        return true;
    }
    constanciaJson(['ok' => false, 'error' => 'Ruta no encontrada'], 404);
    return true;
}

const CONSTANCIA_PDF_RENDER_VERSION = 'v2';

/** PDF bytes for a row, rendered once and cached next to the database. */
function constanciaStoredPdf(array $row): string {
    $dir = constanciaDataDir() . '/pdf';
    if (!is_dir($dir)) @mkdir($dir, 0700, true);
    // .v2: since the content credential is embedded; PDFs cached by the previous renderer stay on disk untouched.
    // The fingerprint is part of the name: if the database is ever recreated and a number is reused, a PDF cached for
    // the earlier constancia with that number is never served for the new one.
    $file = $dir . '/' . $row['number'] . '.' . CONSTANCIA_PDF_RENDER_VERSION . '.' . substr((string)$row['fingerprint'], 0, 16) . '.pdf';
    if (is_file($file)) return (string)file_get_contents($file);
    $pdf = constanciaRenderPdf($row);
    file_put_contents($file, $pdf, LOCK_EX);
    return $pdf;
}

/* ---------- public pages (called from router.php) ---------- */

function constanciaPageHeaders(string $type): void {
    header('Content-Type: ' . $type);
    header("Content-Security-Policy: default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'");
    header('X-Content-Type-Options: nosniff');
    header('Referrer-Policy: no-referrer');
}

/** Flat two-part badge (text measured approximately for an 11px sans-serif). */
function constanciaBadgeSvg(string $number, ?string $status, string $domain): string {
    $e = fn($v) => htmlspecialchars((string)$v, ENT_QUOTES | ENT_XML1 | ENT_SUBSTITUTE, 'UTF-8');
    [$right, $color] = match ($status) { 'vigente' => ["$number · vigente", '#1d7a46'], 'revocada' => ["$number · revocada", '#b3261e'], default => ["$number · no encontrada", '#6b6b66'] };
    $left = 'Constancia Hashcod';
    $w = fn(string $t) => (int)ceil(mb_strlen($t) * 6.4) + 20;
    $lw = $w($left) + 14; $rw = $w($right); $total = $lw + $rw;
    $title = $status === null ? "$number no existe en $domain" : "Constancia $number ($status) verificable en https://$domain/verify/$number";
    return '<svg xmlns="http://www.w3.org/2000/svg" width="' . $total . '" height="20" role="img" aria-label="' . $e($title) . '"><title>' . $e($title) . '</title>'
        . '<clipPath id="r"><rect width="' . $total . '" height="20" rx="4"/></clipPath><g clip-path="url(#r)">'
        . '<rect width="' . $lw . '" height="20" fill="#141413"/><rect x="' . $lw . '" width="' . $rw . '" height="20" fill="' . $color . '"/></g>'
        . '<g fill="#fff" font-family="Verdana,DejaVu Sans,Geneva,sans-serif" font-size="11">'
        . '<path d="M8 5.5l3.2 1.2v2.6c0 2.1-1.4 3.6-3.2 4.2-1.8-.6-3.2-2.1-3.2-4.2V6.7z" fill="none" stroke="#fff" stroke-width="1.1"/><path d="M6.6 9.4l1 1 1.9-2" fill="none" stroke="#fff" stroke-width="1.1"/>'
        . '<text x="' . (14 + ($lw - 14) / 2) . '" y="14" text-anchor="middle">' . $e($left) . '</text>'
        . '<text x="' . ($lw + $rw / 2) . '" y="14" text-anchor="middle">' . $e($right) . '</text></g></svg>';
}

function constanciaServePublic(string $uri): void {
    if ($uri === '/.well-known/did.json') {
        header('Content-Type: application/did+json');
        header('Access-Control-Allow-Origin: *');
        header('Cache-Control: public, max-age=300');
        header('X-Content-Type-Options: nosniff');
        echo json_encode(constanciaDidDocument(), JSON_UNESCAPED_SLASHES | JSON_PRETTY_PRINT);
        return;
    }
    $e = fn($v) => htmlspecialchars((string)$v, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8');
    constanciaPageHeaders('text/html; charset=utf-8');
    if (preg_match('~^/badge/(HC-\d{4}-\d{6})\.svg$~', $uri, $bm)) {
        // Embeddable badge for the creator's own website: state + number + issuer domain, never holder data.
        // Any site may show it (CORP cross-origin); short cache so a revocation shows up within minutes.
        $row = constanciaRowByNumber(constanciaDb(), $bm[1]);
        header('Content-Type: image/svg+xml; charset=utf-8');
        header("Content-Security-Policy: default-src 'none'; style-src 'unsafe-inline'");
        header('Cross-Origin-Resource-Policy: cross-origin');
        header('Access-Control-Allow-Origin: *');
        header('Cache-Control: public, max-age=300');
        header('X-Content-Type-Options: nosniff');
        if (!$row) http_response_code(404);
        echo constanciaBadgeSvg($bm[1], $row ? (string)$row['status'] : null, constanciaDomain());
        return;
    }
    if ($uri === '/transparencia') {
        require_once __DIR__ . '/constancia-transparency.php';
        header('Cache-Control: public, max-age=60');
        echo constanciaTransparencyPage(constanciaTransparencyData(constanciaDb()));
        return;
    }
    if ($uri === '/integraciones') {
        require_once __DIR__ . '/constancia-docs-page.php';
        echo constanciaIntegrationsPage(constanciaDomain());
        return;
    }
    if ($uri === '/constancias') {
        require_once __DIR__ . '/constancia-home-page.php';
        header('Cache-Control: public, max-age=300');
        try { $counts = constanciaHomeCounts(constanciaDb()); } catch (Throwable) { $counts = ['total' => 0, 'vigentes' => 0, 'ai' => 0, 'bitcoin' => 0]; }
        echo constanciaHomePage(constanciaDomain(), $counts);
        return;
    }
    if ($uri === '/verificar-manifiesto') {
        require_once __DIR__ . '/constancia-metrics.php';
        constanciaCountHit('manifest_page');
        // Public content-credential check: the PDF or .json is read and verified in the browser, nothing is uploaded.
        echo '<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Comprobar credencial de contenido</title><link rel="stylesheet" href="/components/constancia-verify.css?v=18"></head><body><main class="cv cvm">'
            . '<p class="cv-domain">Dominio verificado: <strong>' . $e(constanciaDomain()) . '</strong> <small>(comprueba que la barra de direcciones muestre este dominio)</small></p>'
            . '<h1>Comprobar una credencial de contenido</h1><p class="cv-lead">Arrastra el <b>PDF de una constancia</b> o su archivo <code>.content-credential.json</code>. La firma se verifica en tu navegador con la clave pública del emisor y verás cómo se creó el contenido —por una persona, asistido o generado por IA— y a qué constancia pertenece. <b>No se sube nada.</b></p>'
            . '<div class="cv-drop cvm-drop" id="cvm-drop" tabindex="0" role="button" aria-label="Elegir el PDF de la constancia o el manifiesto"><p><b>1 · PDF de la constancia o manifiesto</b><br><small>.pdf o .content-credential.json</small></p><p class="cvm-picked" aria-live="polite"></p><input type="file" id="cvm-file" tabindex="-1" aria-label="PDF de la constancia o manifiesto" accept=".pdf,.json,application/pdf,application/json"></div>'
            . '<div class="cv-drop cvm-drop cvm-drop--optional" id="cvm-orig-drop" tabindex="0" role="button" aria-label="Elegir el archivo original (opcional)"><p><b>2 · Archivo original</b> <small>(opcional)</small><br><small>Su SHA-512 se calcula aquí para comprobar que es el mismo que el de la credencial.</small></p><p class="cvm-picked" aria-live="polite"></p><input type="file" id="cvm-orig" tabindex="-1" aria-label="Archivo original (opcional)"></div>'
            . '<p id="cvm-status" class="cv-state cvm-hidden" role="status"></p><div id="cvm-result"></div>'
            . '<p class="cv-cli">Desde código: <a href="/integraciones#sdk">SDK para Node.js y Python</a> · <a href="/verificar-lote">Verificar lote</a> · <a href="/transparencia">Transparencia</a></p>'
            . '</main><script src="/components/sha512-stream.js?v=1"></script><script src="/components/constancia-manifest.js?v=5"></script></body></html>';
        return;
    }
    if ($uri === '/verificar-lote') {
        require_once __DIR__ . '/constancia-metrics.php';
        constanciaCountHit('batch_page');
        // Public batch check: files are hashed in the browser (never uploaded) and checked with verify-batch.
        echo '<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Verificar lote de constancias</title><link rel="stylesheet" href="/components/constancia-verify.css?v=18"></head><body><main class="cv cv-batch">'
            . '<p class="cv-domain">Dominio verificado: <strong>' . $e(constanciaDomain()) . '</strong> <small>(comprueba que la barra de direcciones muestre este dominio)</small></p>'
            . '<h1>Verificar un lote de constancias</h1><p class="cv-lead">Arrastra los archivos y escribe el número de constancia de cada uno, o pega solo números. Los archivos <b>no se suben</b>: su SHA-512 se calcula en tu navegador.</p>'
            . '<div class="cv-drop" id="cvb-drop" tabindex="0" role="button" aria-label="Elegir archivos"><p><b>Elige o arrastra archivos</b><br><small>Si el nombre del archivo contiene el número (HC-AAAA-NNNNNN), se rellena solo.</small></p><input type="file" id="cvb-files" tabindex="-1" aria-label="Archivos que quieres verificar" multiple></div>'
            . '<label class="cv-prompt" for="cvb-numbers">Números de constancia (uno por línea o separados por comas)<textarea id="cvb-numbers" rows="3" placeholder="HC-2026-000001"></textarea></label>'
            . '<div id="cvb-list" class="cvb-list" aria-live="polite"></div>'
            . '<p class="cv-downloads"><button type="button" class="cv-download" id="cvb-run" disabled>Verificar</button><button type="button" class="cv-download cv-download--ghost" id="cvb-csv" disabled>Exportar CSV</button><button type="button" class="cv-download cv-download--ghost" id="cvb-clear">Vaciar</button></p>'
            . '<p id="cvb-status" class="cvb-status" role="status"></p><div id="cvb-results"></div>'
            . '<p class="cv-cli">Para sistemas: <code>POST /api/constancia/public/verify-batch</code> (hasta 50 por consulta) · <a href="/integraciones">Guía de integración</a> · <a href="/verificar-manifiesto">Comprobar una credencial de contenido</a></p>'
            . '</main><script src="/components/sha512-stream.js?v=1"></script><script src="/components/constancia-batch.js?v=3"></script></body></html>';
        return;
    }
    $number = substr($uri, strlen('/verify/'));
    $row = preg_match('/^HC-\d{4}-\d{6}$/', $number) ? constanciaRowByNumber(constanciaDb(), $number) : null;
    $head = '<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>Verificación de constancia</title><link rel="stylesheet" href="/components/constancia-verify.css?v=18"></head><body><main class="cv">';
    if (!$row) {
        http_response_code(404);
        echo $head . '<p class="cv-domain" data-domain="' . $e(constanciaDomain()) . '">' . $e(constanciaDomain()) . '</p><h1>Constancia no encontrada</h1><p>No existe una constancia con ese número en este dominio.</p></main></body></html>';
        return;
    }
    $h = isset($_GET['h']) && is_string($_GET['h']) && constanciaIsHex($_GET['h'], 32) ? $_GET['h'] : null;
    require_once __DIR__ . '/constancia-metrics.php';
    constanciaCountHit('verify_page');
    $view = constanciaPublicView($row, $h);
    $vigente = $view['status'] === 'vigente';
    $out = $head . '<p class="cv-domain">Dominio verificado: <strong>' . $e($view['domain']) . '</strong> <small>(comprueba que la barra de direcciones muestre este dominio)</small></p>';
    $out .= '<h1>Constancia ' . $e($view['number']) . '</h1>';
    $out .= '<p class="cv-state ' . ($vigente ? 'ok' : 'bad') . '" role="status">' . ($vigente ? 'Estado: vigente' : 'Estado: REVOCADA el ' . $e($view['revokedAt'])) . '</p>';
    if ($view['visibility'] === 'public') {
        require_once __DIR__ . '/constancia-hsc.php';
        $hsc = constanciaHscRecord(constanciaDb(), $row);
        if ($hsc !== null) {
            $out .= '<section class="cv-project" aria-label="HSC de la constancia"><div><h2>HSC ' . $e($hsc['id']) . '</h2>'
                . '<p>Registro verificable de la constancia PSOT.</p><small>Asiento de emisión #' . $e((string)$hsc['issuance']['sequence'])
                . ' · emisor ' . $e($hsc['issuer']) . '</small></div>'
                . '<a class="cv-download" href="' . $e($hsc['links']['record']) . '" download="' . $e($hsc['id']) . '.hsc.json">Descargar HSC</a></section>';
        }
    }
    if (!empty($view['project'])) {
        $pu = $e($view['project']['url']);
        $out .= '<section class="cv-project" aria-labelledby="cv-project-title"><div><h2 id="cv-project-title">Proyecto alojado</h2><p class="mono">' . $pu . '</p>'
            . '<small>Sirve exactamente los archivos que registra esta constancia (SHA-512), aislado de esta plataforma.</small></div>'
            . '<a class="cv-download" href="' . $pu . '/" target="_blank" rel="noopener noreferrer">Ver proyecto ↗</a></section>';
    }
    if (!empty($view['server'])) {
        $su = $e($view['server']['url']);
        $out .= '<section class="cv-project cv-project--declared" aria-labelledby="cv-server-title"><div><h2 id="cv-server-title">Servidor del titular</h2><p class="mono">' . $su
            . ' <span class="cv-pill">' . ($view['server']['online'] ? 'En línea' : 'Desconectado') . '</span></p>'
            . '<small>Servidor declarado por el titular. Lo que sirve lo controla el titular y puede cambiar: esta constancia certifica la obra registrada, no lo que ese servidor muestre después.</small></div>'
            . '<a class="cv-download cv-download--ghost" href="' . $su . '/" target="_blank" rel="noopener noreferrer">Proyecto en vivo ↗</a></section>';
    }
    if ($h !== null) $out .= $view['hMatches'] ? '<p class="cv-state ok">La huella del QR coincide con la registrada.</p>' : '<p class="cv-state bad" role="alert">¡Atención! La huella del enlace NO coincide con la registrada: el QR o el enlace pudo ser alterado.</p>';
    $out .= '<section><h2>Comprobaciones</h2><ul class="cv-checks">';
    foreach ($view['verify']['checks'] as $c) $out .= '<li class="' . ($c['ok'] ? 'ok' : 'bad') . '"><b>' . ($c['ok'] ? '✓' : '✗') . '</b> ' . $e($c['label']) . '<small>' . $e($c['detail']) . '</small></li>';
    $out .= '<li class="' . ($view['ledgerIntact'] ? 'ok' : 'bad') . '"><b>' . ($view['ledgerIntact'] ? '✓' : '✗') . '</b> Libro de solo-anexión sin alteraciones<small>cadena de hashes</small></li></ul></section>';
    $out .= '<section class="cv-grid"><div><h2>Sello de tiempo</h2><p>' . $e($view['genTimeUtc']) . '<br>' . $e($view['genTimeAst']) . '<br><small>Fuente: ' . $e($view['tsa']) . '</small></p>';
    $out .= '<h2>Huella de la constancia</h2><p class="mono">' . $e($view['fingerprint']) . '</p></div><div class="cv-seal"><div id="cv-seal">' . $view['sealSvg'] . '</div><small>Sello visual generado desde el registro: compáralo con el impreso.</small></div></section>';
    if ($view['visibility'] === 'public') {
        $a = $view['asset'];
        $out .= '<section id="cv-asset" data-digest="' . $e($a['digest']) . '" data-files="' . $e(json_encode(array_column($a['files'] ?? [], 'sha512'))) . '"><h2>Activo</h2><dl><dt>Titular</dt><dd>' . $e($view['holder']) . '</dd><dt>Activo</dt><dd>' . $e($a['name']) . ' · ' . $e($a['type']) . ' · v' . $e($a['version']) . '</dd><dt>' . ($a['merkleRoot'] ? 'Raíz Merkle (SHA-512)' : 'Hash del activo (SHA-512)') . '</dt><dd class="mono">' . $e($a['digest']) . '</dd><dt>Uso de IA</dt><dd>' . $e($view['aiUse']) . '</dd></dl>';
        $p = $view['aiProvenance']; $perFile = $view['aiProvenanceFiles'];
        if ($p || $perFile) {
            $hasPrompt = isset($p['promptDigest']['value']) || array_filter((array)$perFile, fn($f) => isset($f['promptDigest']['value']));
            $out .= '<div class="cv-ai" id="cv-ai"' . (isset($p['promptDigest']['value']) ? ' data-prompt="' . $e($p['promptDigest']['value']) . '"' : '') . '><h2>Procedencia de IA</h2><p><small>Declarada por el titular y firmada dentro de la constancia: no se puede cambiar después de emitida.</small></p>';
            if ($p) {
                $out .= '<dl>';
                if (isset($p['generator'])) $out .= '<dt>Modelo o herramienta</dt><dd>' . $e($p['generator']) . '</dd>';
                if (isset($p['humanContribution'])) $out .= '<dt>Aporte humano</dt><dd>' . $e($p['humanContribution']) . '</dd>';
                if (isset($p['promptDigest']['value'])) $out .= '<dt>Huella del prompt (SHA-512)</dt><dd class="mono">' . $e($p['promptDigest']['value']) . '</dd>';
                $out .= '</dl>';
            }
            if ($perFile) {
                // Lote de creaciones: one row per file, tied to its SHA-512 in the Merkle manifest so a dropped file finds its row.
                $hashes = array_column($view['asset']['files'] ?? [], 'sha512', 'path');
                $out .= '<h3>Por archivo del lote</h3><ul class="cv-ai-files">';
                foreach ($perFile as $f) {
                    $out .= '<li class="cv-ai-file" data-sha512="' . $e($hashes[$f['path']] ?? '') . '"' . (isset($f['promptDigest']['value']) ? ' data-prompt="' . $e($f['promptDigest']['value']) . '"' : '') . ' data-path="' . $e($f['path']) . '"><b>' . $e($f['path']) . '</b>';
                    if (isset($f['generator'])) $out .= '<span>Modelo: ' . $e($f['generator']) . '</span>';
                    if (isset($f['humanContribution'])) $out .= '<span>Aporte humano: ' . $e($f['humanContribution']) . '</span>';
                    if (isset($f['promptDigest']['value'])) $out .= '<span class="mono">Prompt SHA-512 ' . $e(substr($f['promptDigest']['value'], 0, 32)) . '…</span>';
                    $out .= '</li>';
                }
                $out .= '</ul>';
            }
            if ($hasPrompt) $out .= '<label class="cv-prompt">¿Tienes el prompt? Pégalo para comprobarlo (no sale de tu navegador):<textarea id="cv-prompt-text" rows="3"></textarea></label><p id="cv-prompt-result" role="status"></p>';
            $out .= '</div>';
        }
        $out .= '<div class="cv-drop" id="cv-drop" tabindex="0" role="button" aria-label="Elegir el archivo del activo para comprobar su huella"><p>Arrastra aquí el archivo del activo (o pulsa para elegirlo): su SHA-512 se calcula en tu navegador y no se sube.</p><input type="file" id="cv-file" tabindex="-1" aria-label="Archivo del activo"></div><p id="cv-result" role="status"></p></section>';
        $n = $e($view['number']); $domain = $e($view['domain']);
        require_once __DIR__ . '/constancia-ots.php';
        $ots = constanciaOtsProof(constanciaDb(), $view['number']);
        $out .= '<p class="cv-downloads"><a class="cv-download" href="/api/constancia/public/' . $n . '.jsonld" download>Descargar procedencia (JSON-LD firmado)</a><a class="cv-download cv-download--ghost" href="/api/constancia/public/' . $n . '.cod" download>Descargar paquete .cod</a>'
            . ($ots ? '<a class="cv-download cv-download--ghost" href="/api/constancia/public/' . $n . '.ots" download>Anclaje en Bitcoin (.ots)</a>' : '') . '</p>';
        require_once __DIR__ . '/constancia-content-credential.php';
        $out .= constanciaContentCredentialBlock($view);
        if ($ots) {
            $height = $ots['status'] === 'complete' && $ots['bitcoin_height'] !== null ? (int)$ots['bitcoin_height'] : null;
            $out .= '<p class="cv-ots' . ($height !== null ? ' cv-ots--done' : '') . '" id="cv-ots">' . ($height !== null
                ? '<b>Confirmada en Bitcoin, bloque <a href="https://mempool.space/block/' . $height . '" target="_blank" rel="noopener">' . number_format($height, 0, ',', '.') . '</a>.</b> La credencial firmada existía antes de ese bloque: lo prueba cualquiera con <code>ots verify ' . $n . '.credential.jsonld.ots</code>.'
                : '<b>Anclaje en Bitcoin en curso (OpenTimestamps).</b> Solo un SHA-256 de la credencial firmada se envió a los calendarios públicos; Bitcoin la confirma en unas horas. Verifícala con <code>ots verify ' . $n . '.credential.jsonld.ots</code> junto al JSON-LD.') . '</p>';
        }
        $out .= '<details class="cv-offline"><summary>Cómo verificarlo sin esta plataforma</summary><ol>'
            . '<li><b>Guarda la prueba.</b> El JSON-LD es la credencial W3C tal como se firmó (incluye la procedencia de IA); el <code>.cod</code> añade el sello de tiempo RFC 3161 y el libro.</li>'
            . '<li><b>Clave del emisor.</b> Descarga <code>https://' . $domain . '/.well-known/did.json</code> (guárdalo: es la clave pública que firma).</li>'
            . '<li><b>Firma.</b> Quita <code>proof</code>, canonicaliza con JCS (RFC 8785) y verifica la firma Ed25519 <code>eddsa-jcs-2022</code> (W3C Data Integrity) con la clave de <code>proof.verificationMethod</code>. Cualquier biblioteca de credenciales verificables lo hace.</li>'
            . '<li><b>Archivo.</b> Calcula el SHA-512 del archivo y compáralo con <code>credentialSubject.asset.digest.value</code> (o con su hoja del manifiesto Merkle).</li>'
            . '<li><b>Hora.</b> Dentro del <code>.cod</code>: <code>openssl ts -verify -in timestamp.tsr -digest &lt;huella&gt; -CAfile &lt;CA de la TSA&gt;</code>, donde la huella es el SHA-512 de la credencial firmada canonicalizada.</li>'
            . '<li><b>Anclaje en Bitcoin:</b> con el cliente de OpenTimestamps, <code>ots upgrade</code> y <code>ots verify ' . $n . '.credential.jsonld.ots</code> (junto al JSON-LD descargado).</li>'
            . '<li><b>Todo en un paso:</b> <code>hcod verify ' . $n . ' --cod ' . $n . '.cod --asset archivo --prompt prompt.txt</code> (código de salida 0 solo si todo pasa).</li>'
            . '</ol></details>';
    } else {
        $out .= '<p class="cv-private">Constancia privada: solo se muestran estado, sello y comprobaciones.</p>';
    }
    $badgeUrl = 'https://' . constanciaDomain() . '/badge/' . $view['number'] . '.svg';
    $snippet = '<a href="' . constanciaVerifyUrl($view['number']) . '" target="_blank" rel="noopener"><img src="' . $badgeUrl . '" alt="Constancia ' . $view['number'] . ' verificable en Hashcod" height="20"></a>';
    $out .= '<details class="cv-offline cv-embed"><summary>Muéstralo en tu web</summary><p>Pega este código en tu página: la insignia muestra el estado actual (vigente o revocada) y enlaza a esta verificación. No incluye datos del titular.</p>'
        . '<p class="cv-embed-preview"><img src="/badge/' . $e($view['number']) . '.svg" alt="Vista previa de la insignia" height="20"></p>'
        . '<textarea id="cv-embed-code" rows="3" readonly aria-label="Código HTML de la insignia para tu web">' . $e($snippet) . '</textarea><button type="button" class="cv-download cv-download--ghost" id="cv-embed-copy">Copiar código</button></details>';
    $out .= '<p class="cv-cli">Desde la terminal: <code>hcod verify ' . $e($view['number']) . '</code> · <a href="/verificar-lote">Verificar varias a la vez</a> · <a href="/integraciones">Integrar en tus sistemas</a> · <a href="/transparencia">Transparencia</a></p></main><script src="/components/sha512-stream.js?v=1"></script><script src="/components/constancia-verify.js?v=4"></script></body></html>';
    echo $out;
}
