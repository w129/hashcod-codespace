<?php
declare(strict_types=1);
/**
 * /api/hashcod-file-text — «hashcod ver "archivo"» de Hashcod Command (docs/HASHCOD_COMMAND.md).
 *   POST (cuerpo = los bytes del archivo, cabecera X-Hashcod-File-Name = su nombre codificado con encodeURIComponent)
 *   → {ok, markdown, format, title, pages, words, warnings, truncated, review}  (review: huella SHA-256 y lo que se ve sin ejecutarlo)
 * El navegador ya abrió el archivo con su código de acceso (HashcodFileVaultTotp.preview); aquí solo se convierte a texto
 * con hashcod-docmd (opencriptg-web/cmd/docmd, el conversor sin conexión de OpencriptG). Nada se guarda: ni en disco, ni en la
 * base de datos, ni en registros. Solo cuentas con sesión, desde la misma página, con límite de tamaño y de frecuencia.
 */
require_once __DIR__ . '/security.php';
require_once __DIR__ . '/platform-auth-lib.php';
if (!function_exists('mldsaOriginAllowed')) require_once __DIR__ . '/mldsa-access.php';

const HFT_MAX_BYTES = 20 * 1024 * 1024;      // lo que se acepta del navegador
const HFT_MAX_MARKDOWN = 1024 * 1024;        // lo que se devuelve (la consola pagina; el resto se avisa como recortado)
const HFT_TIMEOUT = 30;

function hftJson(array $payload, int $status = 200): void {
    http_response_code($status);
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store, private');
    header('X-Content-Type-Options: nosniff');
    echo json_encode($payload, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_INVALID_UTF8_SUBSTITUTE);
    exit;
}

/** Ejecuta hashcod-docmd con los bytes por stdin; devuelve su JSON decodificado o null. */
function hftConvert(string $bin, string $name, string $data): ?array {
    $proc = proc_open([$bin, $name], [0 => ['pipe', 'r'], 1 => ['pipe', 'w'], 2 => ['pipe', 'w']], $pipes, sys_get_temp_dir(), ['PATH' => '/usr/bin:/bin']);
    if (!is_resource($proc)) return null;
    foreach ($pipes as $p) stream_set_blocking($p, false);
    $out = ''; $offset = 0; $deadline = microtime(true) + HFT_TIMEOUT;
    while (true) {
        if ($offset < strlen($data)) {
            $n = @fwrite($pipes[0], substr($data, $offset, 65536));
            if ($n === false) { $offset = strlen($data); } else { $offset += $n; }
            if ($offset >= strlen($data)) { fclose($pipes[0]); $pipes[0] = null; }
        }
        $chunk = stream_get_contents($pipes[1]);
        if (is_string($chunk)) $out .= $chunk;
        stream_get_contents($pipes[2]);   // descartado: nunca se registra el contenido
        if (strlen($out) > 48 * 1024 * 1024) break;   // salida desbocada: se corta (el JSON queda inválido → error)
        $status = proc_get_status($proc);
        if (!$status['running']) { $tail = stream_get_contents($pipes[1]); if (is_string($tail)) $out .= $tail; break; }
        if (microtime(true) > $deadline) break;
        $r = [$pipes[1]]; $w = $pipes[0] ? [$pipes[0]] : null; $e = null;
        @stream_select($r, $w, $e, 0, 50000);
    }
    foreach ($pipes as $p) if (is_resource($p)) fclose($p);
    $status = proc_get_status($proc);
    if ($status['running']) proc_terminate($proc, 9);
    proc_close($proc);
    $res = json_decode($out, true);
    return is_array($res) ? $res : null;
}

/** La revisión de internal/filereview (huella, nombre frente a contenido, señales de un script), solo con campos acotados. */
function hftReview(mixed $r): ?array {
    if (!is_array($r) || !is_string($r['sha256'] ?? null) || preg_match('/^[0-9a-f]{64}$/D', $r['sha256']) !== 1) return null;
    $list = fn($v) => array_slice(array_values(array_map(fn($x) => mb_substr($x, 0, 300), array_filter(is_array($v) ? $v : [], 'is_string'))), 0, 20);
    return ['sha256' => $r['sha256'], 'kind' => mb_substr((string)($r['kind'] ?? ''), 0, 60), 'script' => !empty($r['script']),
        'notes' => $list($r['notes'] ?? null), 'signs' => $list($r['signs'] ?? null), 'notable' => !empty($r['notable'])];
}

$method = strtoupper((string)($_SERVER['REQUEST_METHOD'] ?? 'GET'));
try {
    securityBootstrap('api');
    if ($method !== 'POST') hftJson(['ok' => false, 'error' => 'Método no permitido.'], 405);
    $session = hashcodAuthSession();
    if ($session === null) hftJson(['ok' => false, 'code' => 'signin_required', 'error' => 'Inicia sesión para ver tus archivos.'], 401);
    if (!mldsaOriginAllowed() || strcasecmp((string)($_SERVER['HTTP_X_REQUESTED_WITH'] ?? ''), 'XMLHttpRequest') !== 0) hftJson(['ok' => false, 'error' => 'Same-origin request required.'], 403);
    $rate = securityRateAllowSliding('file-text', 30, 60, (string)$session['uid']);
    if (empty($rate['allowed'])) hftJson(['ok' => false, 'error' => 'Demasiadas consultas seguidas. Espera un momento.'], 429);

    $name = rawurldecode((string)($_SERVER['HTTP_X_HASHCOD_FILE_NAME'] ?? ''));
    $name = basename(str_replace('\\', '/', $name));
    if ($name === '' || strlen($name) > 255 || preg_match('/[\x00-\x1f\x7f]/', $name) || !mb_check_encoding($name, 'UTF-8')) hftJson(['ok' => false, 'error' => 'Nombre de archivo no válido.'], 400);
    $declared = (int)($_SERVER['CONTENT_LENGTH'] ?? 0);
    if ($declared > HFT_MAX_BYTES) hftJson(['ok' => false, 'error' => 'El archivo supera 20 MB: descárgalo para abrirlo.'], 413);
    $data = (string)file_get_contents('php://input', false, null, 0, HFT_MAX_BYTES + 1);
    if (strlen($data) > HFT_MAX_BYTES) hftJson(['ok' => false, 'error' => 'El archivo supera 20 MB: descárgalo para abrirlo.'], 413);
    if ($data === '') hftJson(['ok' => false, 'error' => 'El archivo está vacío.'], 422);

    $bin = (string)(getenv('HASHCOD_DOCMD_BIN') ?: '/usr/local/bin/hashcod-docmd');
    if (!is_file($bin) || !is_executable($bin)) hftJson(['ok' => false, 'error' => 'El conversor no está disponible ahora. Intenta de nuevo más tarde.'], 503);
    @set_time_limit(HFT_TIMEOUT + 10);
    $res = hftConvert($bin, $name, $data);
    unset($data);
    if ($res === null) hftJson(['ok' => false, 'error' => 'No se pudo convertir el archivo a tiempo.'], 504);
    $err = is_string($res['error'] ?? null) && $res['error'] !== '' ? mb_substr($res['error'], 0, 300) : 'No se pudo leer el archivo.';
    if (empty($res['ok'])) hftJson(['ok' => false, 'error' => mb_strtoupper(mb_substr($err, 0, 1)) . mb_substr($err, 1) . (str_ends_with($err, '.') ? '' : '.'), 'review' => hftReview($res['review'] ?? null)], 422);

    $md = is_string($res['markdown'] ?? null) ? $res['markdown'] : '';
    $truncated = strlen($md) > HFT_MAX_MARKDOWN;
    if ($truncated) $md = mb_strcut($md, 0, HFT_MAX_MARKDOWN, 'UTF-8');
    $warnings = array_values(array_filter(is_array($res['warnings'] ?? null) ? $res['warnings'] : [], 'is_string'));
    hftJson([
        'ok' => true,
        'markdown' => $md,
        'format' => mb_substr((string)($res['format'] ?? ''), 0, 60),
        'title' => mb_substr((string)($res['title'] ?? ''), 0, 200),
        'pages' => max(0, (int)($res['pages'] ?? 0)),
        'words' => max(0, (int)($res['words'] ?? 0)),
        'warnings' => array_slice(array_map(fn($w) => mb_substr($w, 0, 200), $warnings), 0, 5),
        'truncated' => $truncated,
        'review' => hftReview($res['review'] ?? null),
    ]);
} catch (Throwable $e) {
    error_log('[file-text] ' . get_class($e));
    hftJson(['ok' => false, 'error' => 'El conversor no está disponible ahora. Intenta de nuevo.'], 503);
}
