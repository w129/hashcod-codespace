<?php
declare(strict_types=1);
/**
 * SignuDoc (github.com/NYLLON-SOFTWARE/SignuDoc, MIT) corre tal cual dentro del contenedor (docs/SIGNUDOC.md): servidor autónomo de
 * Next.js en 127.0.0.1:3100, servido por Caddy en su propio dominio (SIGNUDOC_HOST, por defecto firmar.hashcodcodespace.dev).
 * Aquí se calcula su configuración a partir de la de la plataforma, sin variables nuevas obligatorias:
 *  - base de datos propia «signudoc» en el mismo PostgreSQL de la plataforma (se crea si falta);
 *  - documentos en Supabase Storage (bucket privado «signudoc»), con las credenciales que ya usa la plataforma;
 *  - secretos estables (sesiones, token de la primera configuración) derivados de la clave de datos de la plataforma;
 *  - correo: RESEND_API_KEY si está definida (si no, SignuDoc funciona pero no puede mandar enlaces de firma).
 */
if (!function_exists('secretsDataKey')) require_once __DIR__ . '/secrets.php';

const SIGNUDOC_PORT = 3100;

function signudocDerive(string $label, int $hexLen = 64): string {
    return substr(hash_hmac('sha256', 'signudoc|' . $label . '|v1', secretsDataKey()), 0, $hexLen);
}

function signudocHost(): string {
    $h = strtolower(trim((string)(getenv('SIGNUDOC_HOST') ?: 'firmar.hashcodcodespace.dev')));
    return preg_match('/^[a-z0-9.-]+(:\d+)?$/', $h) ? $h : 'firmar.hashcodcodespace.dev';
}

function signudocAppUrl(): string {
    $u = trim((string)getenv('SIGNUDOC_APP_URL'));
    return $u !== '' ? rtrim($u, '/') : 'https://' . signudocHost();
}

/** El token que pide la primera configuración de SignuDoc (solo lo ve el administrador en OpencriptG). */
function signudocSetupToken(): string {
    $t = trim((string)getenv('SIGNUDOC_SETUP_TOKEN'));
    return $t !== '' ? $t : 'hc-' . signudocDerive('setup', 32);
}

/** URL de la base de datos de SignuDoc: SIGNUDOC_DATABASE_URL o la de la plataforma con la base «signudoc». */
function signudocDatabaseUrl(): string {
    $own = trim((string)getenv('SIGNUDOC_DATABASE_URL'));
    if ($own !== '') return $own;
    foreach (['HASHCOD_STATE_DATABASE_URL', 'HASHCOD_SEAL_DATABASE_URL'] as $name) {
        $v = trim((string)getenv($name));
        if ($v === '' || strtolower($v) === 'off') continue;
        $p = parse_url($v);
        if (!is_array($p) || !in_array($p['scheme'] ?? '', ['postgres', 'postgresql'], true)) continue;
        $auth = isset($p['user']) ? rawurlencode(rawurldecode($p['user'])) . (isset($p['pass']) ? ':' . rawurlencode(rawurldecode($p['pass'])) : '') . '@' : '';
        return 'postgres://' . $auth . $p['host'] . (isset($p['port']) ? ':' . $p['port'] : '') . '/signudoc' . (isset($p['query']) ? '?' . $p['query'] : '');
    }
    return '';
}

/** Crea la base «signudoc» si falta (conectándose a la base de la plataforma). Devuelve '' si todo bien o el motivo. */
function signudocEnsureDatabase(): string {
    if (trim((string)getenv('SIGNUDOC_DATABASE_URL')) !== '') return '';
    foreach (['HASHCOD_STATE_DATABASE_URL', 'HASHCOD_SEAL_DATABASE_URL'] as $name) {
        $v = trim((string)getenv($name));
        if ($v === '' || strtolower($v) === 'off') continue;
        require_once __DIR__ . '/constancia-db.php';
        try {
            $c = constanciaPgParse($v);
            $pdo = new PDO($c['dsn'], $c['user'], $c['pass'], [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION, PDO::ATTR_TIMEOUT => 10]);
            if ($pdo->query("SELECT 1 FROM pg_database WHERE datname = 'signudoc'")->fetchColumn() === false) $pdo->exec('CREATE DATABASE signudoc');
            return '';
        } catch (Throwable $e) {
            return 'no se pudo preparar la base de datos de SignuDoc: ' . $e->getMessage();
        }
    }
    return 'no hay PostgreSQL configurado (HASHCOD_STATE_DATABASE_URL / HASHCOD_SEAL_DATABASE_URL)';
}

/** Credenciales de Supabase Storage para SignuDoc: [url, clave de servicio] o null. */
function signudocSupabase(): ?array {
    $url = trim((string)getenv('SIGNUDOC_SUPABASE_URL')); $key = trim((string)getenv('SIGNUDOC_SUPABASE_KEY'));
    if ($url !== '' && $key !== '') return [$url, $key];
    if (!function_exists('hashcodAuthConfig')) require_once __DIR__ . '/platform-auth-lib.php';
    $c = function_exists('supabaseConfig') ? supabaseConfig() : [];
    if (!empty($c['configured']) && (string)($c['secret_key'] ?? '') !== '') return [(string)$c['url'], (string)$c['secret_key']];
    $url = (string)hashcodAuthConfig()['url']; $key = hashcodAuthAdminKey();
    return $url !== '' && $key !== '' ? [$url, $key] : null;
}

/** Variables de entorno para arrancar SignuDoc. [variables, avisos] */
function signudocEnv(): array {
    $warn = [];
    $db = signudocDatabaseUrl();
    if ($db === '') return [[], ['no hay PostgreSQL configurado: SignuDoc no arranca']];
    $env = [
        'NODE_ENV' => 'production', 'NEXT_TELEMETRY_DISABLED' => '1', 'HOSTNAME' => '127.0.0.1', 'PORT' => (string)SIGNUDOC_PORT,
        'DATABASE_URL' => $db,
        'APP_URL' => signudocAppUrl(),
        'BETTER_AUTH_SECRET' => trim((string)getenv('SIGNUDOC_AUTH_SECRET')) ?: signudocDerive('auth'),
        'SETUP_TOKEN' => signudocSetupToken(),
    ];
    $sb = signudocSupabase();
    if ($sb !== null) {
        $env += ['STORAGE_DRIVER' => 'supabase', 'SIGNUDOC_SUPABASE_URL' => $sb[0], 'SIGNUDOC_SUPABASE_KEY' => $sb[1], 'SIGNUDOC_SUPABASE_BUCKET' => trim((string)getenv('SIGNUDOC_SUPABASE_BUCKET')) ?: 'signudoc'];
    } else {
        $env += ['STORAGE_DRIVER' => 'local', 'STORAGE_LOCAL_DIR' => __DIR__ . '/data_storage/signudoc'];
        $warn[] = 'sin credenciales de Supabase: los documentos se guardan en el disco del contenedor, que se borra en cada despliegue';
    }
    if (trim((string)getenv('RESEND_API_KEY')) === '') $warn[] = 'sin RESEND_API_KEY: SignuDoc no puede enviar enlaces de firma por correo';
    return [$env, $warn];
}

/** Estado para el panel (OpencriptG): en marcha, primera configuración pendiente, correo, almacenamiento. */
function signudocStatus(): array {
    $ping = function (string $path, bool $follow = false): array {
        $ch = curl_init('http://127.0.0.1:' . SIGNUDOC_PORT . $path);
        curl_setopt_array($ch, [CURLOPT_RETURNTRANSFER => true, CURLOPT_HEADER => true, CURLOPT_NOBODY => true, CURLOPT_FOLLOWLOCATION => $follow, CURLOPT_CONNECTTIMEOUT => 2, CURLOPT_TIMEOUT => 4,
            CURLOPT_HTTPHEADER => ['Host: ' . signudocHost(), 'X-Forwarded-Proto: https']]);
        $raw = curl_exec($ch);
        $st = (int)curl_getinfo($ch, CURLINFO_RESPONSE_CODE);
        curl_close($ch);
        $loc = is_string($raw) && preg_match('/^location:\s*(\S+)/mi', $raw, $m) ? $m[1] : '';
        return [$st, $loc];
    };
    [$api] = $ping('/api/v1/openapi.json');
    [$root, $loc] = $ping('/');
    return [
        'ok' => true,
        'installed' => is_file('/opt/signudoc/server.js'),
        'running' => $api === 200,
        'setupPending' => $api === 200 && str_contains($loc, '/setup'),
        'url' => signudocAppUrl(),
        'host' => signudocHost(),
        'setupToken' => signudocSetupToken(),
        'email' => trim((string)getenv('RESEND_API_KEY')) !== '',
        'storage' => signudocSupabase() !== null ? 'supabase' : 'local',
    ];
}
