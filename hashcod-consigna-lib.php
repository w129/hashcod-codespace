<?php
declare(strict_types=1);
/**
 * OpencriptG › Consigna (docs/OPENCRIPTG_CONSIGNA.md): guarda para siempre lo que genera el laboratorio —códigos, firmas, etiquetas,
 * certificados, cualquier resultado— en FileCodeBox (github.com/vastsa/FileCodeBox, LGPL-3.0, sin modificar, en third_party/filecodebox),
 * que corre como programa aparte en 127.0.0.1:8097 dentro del contenedor y nunca se expone. Cada elemento guardado tiene un enlace público
 * firmado (/c/<código>.<firma>, el que lleva el QR): al abrirlo o escanearlo se descarga lo guardado.
 *
 * - Todo va por HTTPS, también el salto interno: FileCodeBox solo sirve TLS en 127.0.0.1:8097 con un certificado propio (EC P-256, para
 *   la IP 127.0.0.1, creado al primer arranque en data_storage/consigna-tls) y la plataforma lo verifica fijándolo como única CA (peer y
 *   host). Una dirección que no sea https:// se rechaza, y los enlaces públicos son siempre https://.
 * - FileCodeBox se configura solo en su primer arranque (consignaSetup): subidas cerradas (solo el administrador de la plataforma),
 *   caducidad «para siempre» como única opción, 95 MB por archivo. Su contraseña de administrador se deriva de la clave de datos de la
 *   plataforma (no se guarda en ningún sitio) y la plataforma inicia sesión por su API.
 * - Sus códigos de recogida son de 5 caracteres (36^5): demasiado cortos para un enlace público permanente. El enlace lleva además una
 *   firma HMAC-SHA-256 de 80 bits (consignaSign) que solo la plataforma sabe calcular: sin ella, /c/ responde 404 sin preguntar a
 *   FileCodeBox.
 * - Para que nada desaparezca aunque el contenedor de Railway se borre en cada despliegue (sin Volume), los datos de FileCodeBox (su base
 *   SQLite y los archivos) se copian cifrados con AES-256-GCM al almacén PostgreSQL compartido (consignaBackupPush): justo después de cada
 *   guardado y, por si acaso, cada minuto. Al arrancar, si su carpeta está vacía, se restauran (consignaBackupPull).
 * - El índice de lo guardado (nombre, herramienta, tamaño, SHA-256, código, fecha) vive en el mismo almacén (espacio «consigna»): un
 *   archivo idéntico (mismo SHA-256) no se guarda dos veces, se devuelve el que ya estaba.
 */

require_once __DIR__ . '/secrets.php';
require_once __DIR__ . '/shared-kv.php';

const CONSIGNA_MAX = 95 * 1024 * 1024;          // lo mismo que admite FileCodeBox aquí (upload_size) y cabe en una copia
const CONSIGNA_CHUNK = 4194304;                  // 4 MB por trozo, como el buzón
const CONSIGNA_TEXT_MAX = 200 * 1024;            // FileCodeBox admite textos de hasta 222 KB
const CONSIGNA_NS = 'consigna';
const CONSIGNA_BK_NS = 'consigna-backup';
const CONSIGNA_BK_MAGIC = "HCCB1\n";
const CONSIGNA_ITEMS_MAX = 20000;

function consignaBase(): string {
    $u = rtrim(trim((string)getenv('HASHCOD_CONSIGNA_URL')) ?: 'https://127.0.0.1:8097', '/');
    if (!str_starts_with(strtolower($u), 'https://')) throw new RuntimeException('consigna_https_only: ' . $u);   // nada por HTTP
    return $u;
}
function consignaTlsDir(): string { $d = trim((string)getenv('HASHCOD_CONSIGNA_TLS_DIR')); return rtrim($d !== '' ? $d : __DIR__ . '/data_storage/consigna-tls', '/'); }
/** TLS del salto interno: solo HTTPS, verificando el certificado de FileCodeBox contra el suyo propio (fijado) y su host. */
function consignaTlsOptions(): array {
    $cert = consignaTlsDir() . '/cert.pem';
    if (!is_readable($cert)) throw new RuntimeException('consigna_tls_missing: ' . $cert);
    static $pins = [];
    if (!isset($pins[$cert])) {
        // fijado de la clave pública (sha256 de su SubjectPublicKeyInfo): solo se acepta exactamente el servidor con esta clave
        $pub = openssl_pkey_get_public((string)file_get_contents($cert));
        $pem = $pub ? (string)(openssl_pkey_get_details($pub)['key'] ?? '') : '';
        $der = base64_decode(preg_replace('/-----[^-]+-----|\s+/', '', $pem) ?? '', true);
        if (!$der) throw new RuntimeException('consigna_tls_invalid: ' . $cert);
        $pins[$cert] = 'sha256//' . base64_encode(hash('sha256', $der, true));
    }
    return [CURLOPT_PROTOCOLS => CURLPROTO_HTTPS, CURLOPT_REDIR_PROTOCOLS => CURLPROTO_HTTPS, CURLOPT_SSL_VERIFYPEER => true, CURLOPT_SSL_VERIFYHOST => 2,
        CURLOPT_CAINFO => $cert, CURLOPT_PINNEDPUBLICKEY => $pins[$cert], CURLOPT_SSLVERSION => CURL_SSLVERSION_TLSv1_2];
}
/** Crea el certificado de FileCodeBox (EC P-256, 127.0.0.1, 10 años) si no existe. Devuelve true si queda listo. */
function consignaTlsEnsure(): bool {
    $dir = consignaTlsDir();
    if (is_readable("$dir/cert.pem") && is_readable("$dir/key.pem")) return true;
    @mkdir($dir, 0700, true);
    $cmd = ['openssl', 'req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1', '-nodes', '-days', '3650', '-subj', '/CN=127.0.0.1',
        '-addext', 'subjectAltName=IP:127.0.0.1', '-addext', 'basicConstraints=critical,CA:TRUE', '-keyout', "$dir/key.pem", '-out', "$dir/cert.pem"];
    $p = proc_open($cmd, [1 => ['file', '/dev/null', 'w'], 2 => ['file', '/dev/null', 'w']], $pipes);
    $ok = is_resource($p) && proc_close($p) === 0;
    @chmod("$dir/key.pem", 0600);
    return $ok && is_readable("$dir/cert.pem");
}
function consignaDataDir(): string { $d = trim((string)getenv('HASHCOD_CONSIGNA_DATA')); return rtrim($d !== '' ? $d : __DIR__ . '/data_storage/filecodebox', '/'); }
function consignaKey(string $purpose): string { return hash_hmac('sha256', 'consigna|' . $purpose . '|v1', secretsDataKey(), true); }
function consignaAdminPassword(): string {
    $env = trim((string)getenv('HASHCOD_CONSIGNA_ADMIN_PASSWORD'));
    return $env !== '' ? $env : bin2hex(consignaKey('filecodebox-admin'));
}

/** HTTPS a FileCodeBox (solo 127.0.0.1, nunca por el proxy, certificado fijado). Devuelve [status, cuerpo, cabeceras]. */
function consignaHttp(string $method, string $path, array $opts = []): array {
    $ch = curl_init(consignaBase() . $path);
    $headers = [];
    curl_setopt_array($ch, consignaTlsOptions());
    curl_setopt_array($ch, [CURLOPT_CUSTOMREQUEST => $method, CURLOPT_RETURNTRANSFER => true, CURLOPT_PROXY => '', CURLOPT_NOPROXY => '*',
        CURLOPT_CONNECTTIMEOUT => 5, CURLOPT_TIMEOUT => (int)($opts['timeout'] ?? 60), CURLOPT_HTTPHEADER => $opts['headers'] ?? [],
        CURLOPT_HEADERFUNCTION => function ($c, $line) use (&$headers) { $p = strpos($line, ':'); if ($p !== false) $headers[strtolower(trim(substr($line, 0, $p)))] = trim(substr($line, $p + 1)); return strlen($line); }]);
    if (array_key_exists('body', $opts)) curl_setopt($ch, CURLOPT_POSTFIELDS, $opts['body']);
    $body = curl_exec($ch);
    $status = (int)curl_getinfo($ch, CURLINFO_RESPONSE_CODE);
    $err = curl_error($ch);
    curl_close($ch);
    if ($body === false) throw new RuntimeException('consigna_unreachable: ' . $err);
    return [$status, (string)$body, $headers];
}

/** ¿Responde FileCodeBox? */
function consignaUp(): bool { try { return consignaHttp('GET', '/health', ['timeout' => 4])[0] === 200; } catch (Throwable) { return false; } }

/**
 * Primer arranque de FileCodeBox: su asistente de configuración, por la API (solo escucha en 127.0.0.1, así que nadie más puede
 * reclamarlo). Si ya está configurado, no cambia nada. Devuelve true si queda configurado.
 */
function consignaSetup(): bool {
    $pw = consignaAdminPassword();
    [$st, $body] = consignaHttp('POST', '/setup', ['headers' => ['Content-Type: application/json', 'Accept: application/json'], 'body' => json_encode([
        'admin_password' => $pw, 'confirm_password' => $pw, 'site_name' => 'OpencriptG · Consigna', 'open_upload' => false,
        'expire_style' => ['forever'], 'code_generate_type' => 'secret', 'upload_size_value' => 95, 'upload_size_unit' => 'MB',
        'save_time_value' => 0, 'save_time_unit' => 'day', 'upload_count' => 1000, 'upload_minute' => 1, 'error_count' => 60, 'error_minute' => 1,
        'allowed_file_types' => '*', 'enable_chunk' => false])]);
    $j = json_decode($body, true);
    if ($st === 200 && !empty($j['detail']['ok'])) return true;
    return $st === 303 || $st === 307 || consignaToken(true) !== '';   // ya estaba configurado
}

/** Sesión de administrador de FileCodeBox (JWT), guardada en la memoria del proceso y en un archivo temporal hasta que caduca. */
function consignaToken(bool $fresh = false): string {
    static $mem = null;
    $cache = sys_get_temp_dir() . '/hashcod-consigna-' . substr(hash('sha256', consignaBase()), 0, 12) . '.token';
    if (!$fresh) {
        if (is_array($mem) && $mem['exp'] > time() + 60) return $mem['token'];
        $c = is_readable($cache) ? json_decode((string)@file_get_contents($cache), true) : null;
        if (is_array($c) && ($c['exp'] ?? 0) > time() + 60 && is_string($c['token'] ?? null)) { $mem = $c; return $c['token']; }
    }
    [$st, $body] = consignaHttp('POST', '/admin/login', ['headers' => ['Content-Type: application/json'], 'body' => json_encode(['password' => consignaAdminPassword()]), 'timeout' => 20]);
    $j = json_decode($body, true);
    $token = (string)($j['detail']['token'] ?? '');
    if ($st !== 200 || $token === '') return '';
    $mem = ['token' => $token, 'exp' => (int)($j['detail']['expires_at'] ?? (time() + 3600))];
    $um = umask(0077); @file_put_contents($cache, json_encode($mem), LOCK_EX); umask($um); @chmod($cache, 0600);   // nunca legible por otros, ni un instante
    return $token;
}

/** Sube a FileCodeBox (archivo o texto) con caducidad «para siempre». Devuelve su código de recogida. */
function consignaShare(?string $file, string $name, ?string $text = null): string {
    for ($try = 0; $try < 2; $try++) {
        $token = consignaToken($try > 0);
        if ($token === '' && $try === 0 && consignaSetup()) $token = consignaToken(true);
        if ($token === '') throw new RuntimeException('consigna_login');
        $fields = ['expire_value' => '1', 'expire_style' => 'forever'];
        if ($text !== null) { $path = '/share/text/'; $fields['text'] = $text; }
        else { $path = '/share/file/'; $fields['file'] = new CURLFile((string)$file, 'application/octet-stream', $name); }
        [$st, $body] = consignaHttp('POST', $path, ['headers' => ['Authorization: Bearer ' . $token], 'body' => $fields, 'timeout' => 300]);
        $j = json_decode($body, true);
        $code = (string)($j['detail']['code'] ?? '');
        if ($st === 200 && preg_match('/^[A-Z0-9]{4,12}$/', $code)) return $code;
        if ($st !== 401 && $st !== 403) throw new RuntimeException('consigna_share: HTTP ' . $st . ' ' . substr($body, 0, 160));
    }
    throw new RuntimeException('consigna_login');
}

/* ---------- enlace público firmado (el del QR) ---------- */

function consignaB32(string $bin): string {
    $alpha = 'abcdefghijklmnopqrstuvwxyz234567'; $bits = ''; $out = '';
    foreach (str_split($bin) as $ch) $bits .= str_pad(decbin(ord($ch)), 8, '0', STR_PAD_LEFT);
    foreach (str_split($bits, 5) as $chunk) $out .= $alpha[bindec(str_pad($chunk, 5, '0'))];
    return $out;
}
/** 80 bits de HMAC-SHA-256 del código: 16 caracteres base32. */
function consignaSign(string $code): string { return consignaB32(substr(hash_hmac('sha256', 'consigna-link|' . $code, consignaKey('link'), true), 0, 10)); }
function consignaPublicPath(string $code): string { return '/c/' . $code . '.' . consignaSign($code); }
/** URL absoluta del enlace, siempre https://: HASHCOD_PUBLIC_ORIGIN (si es https) o el host desde el que se usa el panel. */
function consignaPublicUrl(string $code): string {
    $origin = rtrim(trim((string)getenv('HASHCOD_PUBLIC_ORIGIN')), '/');
    if (!preg_match('#^https://[a-z0-9.-]{1,120}(:\d{1,5})?$#i', $origin)) {
        $host = strtolower((string)($_SERVER['HTTP_HOST'] ?? ''));
        if (!preg_match('/^[a-z0-9.-]{1,120}(:\d{1,5})?$/', $host)) $host = 'hashcodcodespace.dev';
        $origin = 'https://' . $host;
    }
    return $origin . consignaPublicPath($code);
}

/* ---------- índice de lo guardado ---------- */

function consignaItemsFile(): string { return __DIR__ . '/data_storage/consigna/items.json'; }

/** @return array<int, array> lo guardado, del más antiguo al más nuevo. */
function consignaItems(): array {
    if (sharedKvEnabled()) { $raw = sharedKvGet(CONSIGNA_NS, 'items'); }
    else { $raw = is_readable(consignaItemsFile()) ? (string)file_get_contents(consignaItemsFile()) : null; }
    $list = $raw ? json_decode($raw, true) : [];
    return is_array($list) ? array_values(array_filter($list, 'is_array')) : [];
}

/** Añade un elemento al índice si su SHA-256 no está; devuelve [elemento, ya_estaba]. */
function consignaItemsAdd(array $item): array {
    $found = null;
    $apply = function (array $list) use ($item, &$found): array {
        foreach ($list as $it) if (($it['sha256'] ?? '') === $item['sha256'] && ($it['kind'] ?? '') === $item['kind']) { $found = $it; return $list; }
        $list[] = $item;
        return array_slice($list, -CONSIGNA_ITEMS_MAX);
    };
    if (sharedKvEnabled()) {
        sharedKvUpdate(CONSIGNA_NS, 'items', function (?string $cur) use ($apply) {
            $list = $cur ? (json_decode($cur, true) ?: []) : [];
            return ['write', json_encode($apply($list), JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES)];
        }, true);
    } else {
        $f = consignaItemsFile(); @mkdir(dirname($f), 0700, true);
        $h = fopen($f, 'c+'); flock($h, LOCK_EX);
        $list = json_decode((string)stream_get_contents($h), true) ?: [];
        $list = $apply($list);
        ftruncate($h, 0); rewind($h); fwrite($h, json_encode($list, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES)); fflush($h); flock($h, LOCK_UN); fclose($h);
    }
    return [$found ?? $item, $found !== null];
}

/** Un duplicado que llega desde otro origen (otra ruta del laboratorio, otro código del historial): se anota en el que ya estaba. */
function consignaItemsAlias(string $code, string $source): array {
    $out = null;
    $apply = function (array $list) use ($code, $source, &$out): array {
        foreach ($list as $i => $it) {
            if (($it['code'] ?? '') !== $code) continue;
            $also = array_values(array_unique(array_filter(array_merge((array)($it['also'] ?? []), [$source]), fn($x) => is_string($x) && $x !== '' && $x !== ($it['source'] ?? ''))));
            $list[$i]['also'] = array_slice($also, -50);
            $out = $list[$i];
        }
        return $list;
    };
    if ($source === '') return [];
    if (sharedKvEnabled()) {
        sharedKvUpdate(CONSIGNA_NS, 'items', function (?string $cur) use ($apply) { return ['write', json_encode($apply($cur ? (json_decode($cur, true) ?: []) : []), JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES)]; }, true);
    } else {
        $f = consignaItemsFile(); @mkdir(dirname($f), 0700, true);
        $h = fopen($f, 'c+'); flock($h, LOCK_EX);
        $list = $apply(json_decode((string)stream_get_contents($h), true) ?: []);
        ftruncate($h, 0); rewind($h); fwrite($h, json_encode($list, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES)); fflush($h); flock($h, LOCK_UN); fclose($h);
    }
    return $out ?? [];
}

function consignaFindBySha(string $sha, string $kind): ?array {
    foreach (consignaItems() as $it) if (($it['sha256'] ?? '') === $sha && ($it['kind'] ?? '') === $kind) return $it;
    return null;
}

/** Lo que se devuelve al panel: el elemento y su enlace público. */
function consignaView(array $it): array { return $it + ['url' => consignaPublicUrl((string)$it['code']), 'path' => consignaPublicPath((string)$it['code'])]; }

function consignaCleanName(string $name): string {
    $n = trim(preg_replace('/[\x00-\x1f\x7f\/\\\\:*?"<>|]+/u', '_', basename($name)) ?? '');
    $n = mb_substr($n, 0, 160);
    return $n === '' || $n === '.' || $n === '..' ? 'archivo' : $n;
}
function consignaCleanTool(string $tool): string { return mb_substr(trim(preg_replace('/[\x00-\x1f\x7f]/u', ' ', $tool) ?? ''), 0, 60) ?: 'OpencriptG'; }

/* ---------- subida por trozos desde OpencriptG ---------- */

function consignaUploadDir(): string { $d = sys_get_temp_dir() . '/hashcod-consigna-up'; @mkdir($d, 0700, true); return $d; }

/** @return array{0:string,1:string} [id de subida, error] */
function consignaUploadBegin(array $meta): array {
    $size = (int)($meta['size'] ?? -1);
    if ($size <= 0 || $size > CONSIGNA_MAX) return ['', $size > CONSIGNA_MAX ? 'El archivo supera 95 MB.' : 'Archivo vacío.'];
    foreach (glob(consignaUploadDir() . '/*') ?: [] as $old) if (filemtime($old) < time() - 7200) @unlink($old);
    $id = bin2hex(random_bytes(16));
    file_put_contents(consignaUploadDir() . "/$id.json", json_encode(['name' => consignaCleanName((string)($meta['name'] ?? '')), 'tool' => consignaCleanTool((string)($meta['tool'] ?? '')),
        'source' => mb_substr((string)($meta['source'] ?? ''), 0, 300), 'size' => $size, 'next' => 0]));
    touch(consignaUploadDir() . "/$id.part");
    return [$id, ''];
}

function consignaUploadChunk(string $id, int $n, string $bytes): string {
    if (!preg_match('/^[a-f0-9]{32}$/', $id) || !is_file(consignaUploadDir() . "/$id.json")) return 'Subida no encontrada.';
    $meta = json_decode((string)file_get_contents(consignaUploadDir() . "/$id.json"), true);
    $part = consignaUploadDir() . "/$id.part";
    if ($n !== (int)$meta['next']) return $n < (int)$meta['next'] ? '' : 'Trozo fuera de orden.';   // un reintento del mismo trozo pasa
    if (strlen($bytes) === 0 || strlen($bytes) > CONSIGNA_CHUNK || filesize($part) + strlen($bytes) > (int)$meta['size']) return 'Trozo no válido.';
    file_put_contents($part, $bytes, FILE_APPEND | LOCK_EX);
    $meta['next'] = $n + 1;
    file_put_contents(consignaUploadDir() . "/$id.json", json_encode($meta));
    return '';
}

/** Termina la subida: si ya estaba guardado (mismo SHA-256), devuelve ese; si no, lo guarda en FileCodeBox y lo copia. */
function consignaUploadFinish(string $id): array {
    if (!preg_match('/^[a-f0-9]{32}$/', $id) || !is_file(consignaUploadDir() . "/$id.json")) return [null, 'Subida no encontrada.', false];
    $meta = json_decode((string)file_get_contents(consignaUploadDir() . "/$id.json"), true);
    $part = consignaUploadDir() . "/$id.part";
    clearstatcache(true, $part);
    try {
        if (filesize($part) !== (int)$meta['size']) return [null, 'El archivo llegó incompleto.', false];
        $sha = hash_file('sha256', $part);
        if ($dup = consignaFindBySha($sha, 'file')) return [consignaItemsAlias((string)$dup['code'], (string)$meta['source']) ?: $dup, '', true];
        $code = consignaShare($part, $meta['name']);
        [$item, $was] = consignaItemsAdd(['code' => $code, 'kind' => 'file', 'name' => $meta['name'], 'tool' => $meta['tool'], 'source' => $meta['source'],
            'size' => (int)$meta['size'], 'sha256' => $sha, 'at' => gmdate('c')]);
        consignaBackupPush();
        return [$item, '', $was];
    } finally { @unlink($part); @unlink(consignaUploadDir() . "/$id.json"); }
}

/** Guarda un texto (un código, una clave pública, una firma en Base64…) como .txt. */
function consignaSaveText(string $text, string $name, string $tool, string $source = ''): array {
    $text = str_replace("\r\n", "\n", $text);
    if ($text === '' || strlen($text) > CONSIGNA_TEXT_MAX || !mb_check_encoding($text, 'UTF-8')) return [null, 'El texto está vacío o supera 200 KB.', false];
    $sha = hash('sha256', $text);
    if ($dup = consignaFindBySha($sha, 'text')) return [consignaItemsAlias((string)$dup['code'], mb_substr($source, 0, 300)) ?: $dup, '', true];
    $code = consignaShare(null, '', $text);
    [$item, $was] = consignaItemsAdd(['code' => $code, 'kind' => 'text', 'name' => consignaCleanName($name ?: 'codigo.txt'), 'tool' => consignaCleanTool($tool),
        'source' => mb_substr($source, 0, 300), 'size' => strlen($text), 'sha256' => $sha, 'at' => gmdate('c')]);
    consignaBackupPush();
    return [$item, '', $was];
}

/* ---------- descarga pública (/c/<código>.<firma>) ---------- */

/** Atiende /c/<código>.<firma>: comprueba la firma y entrega lo guardado tal cual lo sirve FileCodeBox. */
function consignaServe(string $code, string $sig): void {
    header('X-Content-Type-Options: nosniff');
    header('Referrer-Policy: no-referrer');
    header('Cache-Control: private, no-store');
    if (!hash_equals(consignaSign($code), $sig)) { consignaNotFound(); return; }
    $method = $_SERVER['REQUEST_METHOD'] ?? 'GET';
    if (!in_array($method, ['GET', 'HEAD'], true)) { http_response_code(405); header('Allow: GET, HEAD'); return; }
    require_once __DIR__ . '/raas-debt-lib.php'; raasDebtNoDownload();   // con deuda RaaS no se descarga nada
    $status = 0; $headers = []; $started = false; $buffer = '';
    try { $ch = curl_init(consignaBase() . '/share/select/?code=' . rawurlencode($code)); curl_setopt_array($ch, consignaTlsOptions()); }
    catch (Throwable) { http_response_code(503); header('Content-Type: text/plain; charset=utf-8'); echo "La consigna no está disponible ahora.\n"; return; }
    curl_setopt_array($ch, [CURLOPT_PROXY => '', CURLOPT_NOPROXY => '*', CURLOPT_CONNECTTIMEOUT => 5, CURLOPT_TIMEOUT => 600,
        CURLOPT_HEADERFUNCTION => function ($c, $line) use (&$headers, &$status) {
            if (preg_match('#^HTTP/\S+\s+(\d{3})#', $line, $m)) { $status = (int)$m[1]; $headers = []; }
            $p = strpos($line, ':'); if ($p !== false) $headers[strtolower(trim(substr($line, 0, $p)))] = trim(substr($line, $p + 1));
            return strlen($line);
        },
        CURLOPT_WRITEFUNCTION => function ($c, $data) use (&$headers, &$status, &$started, &$buffer, $method) {
            if (!$started) {
                // FileCodeBox responde 200 con JSON {"code":404} si no existe: solo lo que trae Content-Disposition es un archivo
                if ($status !== 200 || stripos($headers['content-disposition'] ?? '', 'attachment') === false) { $buffer .= $data; return strlen($data); }
                $started = true;
                header('Content-Type: ' . (preg_match('#^[\w.+-]+/[\w.+-]+(;\s*charset=[\w-]+)?$#i', $headers['content-type'] ?? '') ? $headers['content-type'] : 'application/octet-stream'));
                header('Content-Disposition: ' . preg_replace('/[\r\n]/', '', $headers['content-disposition']));
                if (isset($headers['content-length']) && ctype_digit($headers['content-length'])) header('Content-Length: ' . $headers['content-length']);
                header("Content-Security-Policy: default-src 'none'; sandbox");
                if ($method === 'HEAD') return -1;
            }
            echo $data; flush();
            return strlen($data);
        }]);
    $ok = curl_exec($ch);
    curl_close($ch);
    if (!$started) {
        if ($ok === false && $status === 0) { http_response_code(503); header('Content-Type: text/plain; charset=utf-8'); echo "La consigna no está disponible ahora. Intenta de nuevo en un momento.\n"; return; }
        consignaNotFound();
    }
}

function consignaNotFound(): void {
    http_response_code(404);
    header('Content-Type: text/html; charset=utf-8');
    header("Content-Security-Policy: default-src 'none'; style-src 'unsafe-inline'");
    echo '<!doctype html><html lang="es"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>No encontrado · Hashcod</title>'
        . '<body style="margin:0;min-height:100vh;display:grid;place-items:center;background:#fafafa;color:#171717;font:15px/1.5 system-ui,sans-serif">'
        . '<main style="max-width:420px;padding:28px;border:1px solid #e5e5e5;border-radius:16px;background:#fff;text-align:center">'
        . '<h1 style="font-size:19px;margin:0 0 8px">Este enlace no existe</h1><p style="margin:0;color:#525252">Revisa que el QR o el enlace estén completos. '
        . 'Lo guardado en la consigna de OpencriptG no caduca: si el enlace es correcto, vuelve a intentarlo.</p></main></body></html>';
}

/* ---------- copia persistente (sin Volume en Railway) ---------- */

function consignaBkEncrypt(string $plain): string {
    $iv = random_bytes(12); $tag = '';
    $ct = openssl_encrypt($plain, 'aes-256-gcm', consignaKey('backup'), OPENSSL_RAW_DATA, $iv, $tag, CONSIGNA_BK_MAGIC, 16);
    if ($ct === false) throw new RuntimeException('no se pudo cifrar');
    return CONSIGNA_BK_MAGIC . $iv . $tag . $ct;
}
function consignaBkDecrypt(string $blob): string {
    $m = strlen(CONSIGNA_BK_MAGIC);
    if (strlen($blob) < $m + 28 || substr($blob, 0, $m) !== CONSIGNA_BK_MAGIC) throw new RuntimeException('formato de copia desconocido');
    $p = openssl_decrypt(substr($blob, $m + 28), 'aes-256-gcm', consignaKey('backup'), OPENSSL_RAW_DATA, substr($blob, $m, 12), substr($blob, $m + 12, 16), CONSIGNA_BK_MAGIC);
    if ($p === false) throw new RuntimeException('la copia no se pudo descifrar (¿cambió la clave de datos de la plataforma?)');
    return $p;
}
function consignaBkPut(string $key, string $plain): void { sharedKvPut(CONSIGNA_BK_NS, $key, base64_encode(consignaBkEncrypt($plain))); }
function consignaBkGet(string $key): ?string { $v = sharedKvGet(CONSIGNA_BK_NS, $key); return $v === null ? null : consignaBkDecrypt((string)base64_decode($v, true)); }

/**
 * Copia los datos de FileCodeBox al almacén compartido: la base (una copia coherente con VACUUM INTO, aunque esté en uso) si cambió, y
 * cada archivo nuevo o cambiado una sola vez (manifiesto con tamaño y fecha). Devuelve un resumen. Sin almacén compartido, no hace nada.
 */
function consignaBackupPush(): array {
    if (!sharedKvEnabled()) return ['ok' => false, 'reason' => 'sin almacén compartido'];
    $dir = consignaDataDir();
    $db = $dir . '/filecodebox.db';
    if (!is_file($db)) return ['ok' => false, 'reason' => 'sin base de FileCodeBox'];
    $lock = fopen($dir . '/.consigna-backup.lock', 'c');
    if (!$lock || !flock($lock, LOCK_EX)) return ['ok' => false, 'reason' => 'ocupado'];
    try {
        $manifest = json_decode((string)(consignaBkGet('manifest') ?? '{}'), true) ?: [];
        $files = [];
        $root = $dir . '/share/data';
        if (is_dir($root)) {
            $it = new RecursiveIteratorIterator(new RecursiveDirectoryIterator($root, FilesystemIterator::SKIP_DOTS));
            foreach ($it as $f) if ($f->isFile()) $files[substr($f->getPathname(), strlen($dir) + 1)] = $f;
        }
        $sent = 0;
        foreach ($files as $rel => $f) {
            $sig = $f->getSize() . ':' . $f->getMTime();
            if (($manifest[$rel]['sig'] ?? '') === $sig) continue;
            if ($f->getSize() > CONSIGNA_MAX) { error_log('[consigna] demasiado grande para la copia: ' . $rel); continue; }
            $key = 'f:' . hash('sha256', $rel);
            consignaBkPut($key, (string)file_get_contents($f->getPathname()));
            $manifest[$rel] = ['sig' => $sig, 'key' => $key];
            $sent++;
        }
        $tmp = $dir . '/.consigna-backup.db';
        @unlink($tmp);
        $pdo = new PDO('sqlite:' . $db);
        $pdo->exec('VACUUM INTO ' . $pdo->quote($tmp));
        $pdo = null;
        $dbBytes = (string)file_get_contents($tmp);
        @unlink($tmp);
        $dbHash = hash('sha256', $dbBytes);
        $dbSent = false;
        if (($manifest['@db'] ?? '') !== $dbHash) { consignaBkPut('db', $dbBytes); $manifest['@db'] = $dbHash; $dbSent = true; }
        if ($sent || $dbSent) consignaBkPut('manifest', json_encode($manifest, JSON_UNESCAPED_SLASHES));
        return ['ok' => true, 'files' => $sent, 'db' => $dbSent];
    } finally { flock($lock, LOCK_UN); fclose($lock); }
}

/** Al arrancar, antes que FileCodeBox: si su carpeta no tiene base, la restaura (base y archivos) desde la copia. */
function consignaBackupPull(): array {
    if (!sharedKvEnabled()) return ['ok' => false, 'reason' => 'sin almacén compartido'];
    $dir = consignaDataDir();
    if (is_file($dir . '/filecodebox.db')) return ['ok' => true, 'restored' => 0, 'reason' => 'ya hay datos'];
    $db = consignaBkGet('db');
    if ($db === null) return ['ok' => true, 'restored' => 0, 'reason' => 'sin copia todavía'];
    $manifest = json_decode((string)(consignaBkGet('manifest') ?? '{}'), true) ?: [];
    @mkdir($dir, 0700, true);
    $n = 0;
    foreach ($manifest as $rel => $m) {
        if ($rel === '@db' || !is_array($m) || !preg_match('#^share/data/[^\0]+$#', $rel) || str_contains($rel, '..')) continue;
        $bytes = consignaBkGet((string)$m['key']);
        if ($bytes === null) { error_log('[consigna] falta en la copia: ' . $rel); continue; }
        @mkdir(dirname($dir . '/' . $rel), 0700, true);
        file_put_contents($dir . '/' . $rel, $bytes);
        $mtime = (int)(explode(':', (string)($m['sig'] ?? ''))[1] ?? 0);
        if ($mtime > 0) @touch($dir . '/' . $rel, $mtime);   // misma firma que en el manifiesto: no se vuelve a copiar
        $n++;
    }
    file_put_contents($dir . '/filecodebox.db', $db);
    return ['ok' => true, 'restored' => $n, 'db' => true];
}
