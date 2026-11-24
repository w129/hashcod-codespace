<?php
declare(strict_types=1);
require_once __DIR__ . '/pdf-launch-lib.php';

function pdfLaunchPublicHeaders(): void {
    header_remove('Set-Cookie');
    header_remove('Access-Control-Allow-Origin');
    header_remove('Access-Control-Allow-Credentials');
    header('Cache-Control: private, no-store, max-age=0');
    header('X-Content-Type-Options: nosniff');
    header('X-Robots-Tag: noindex, nofollow, noarchive');
    header('Referrer-Policy: no-referrer');
    header('Cross-Origin-Resource-Policy: same-origin');
    header('Cross-Origin-Opener-Policy: same-origin');
    header('Origin-Agent-Cluster: ?1');
    header('Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=()');
    header('X-Frame-Options: DENY');
    header("Content-Security-Policy: default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'");
}

function pdfLaunchPublicPage(int $status, string $heading, string $message): never {
    pdfLaunchPublicHeaders();
    http_response_code($status);
    header('Content-Type: text/html; charset=utf-8');
    if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'HEAD') {
        $safeTitle = htmlspecialchars($heading, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8');
        $safeMessage = htmlspecialchars($message, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8');
        echo '<!doctype html><html lang="es"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'
            . '<title>' . $safeTitle . '</title><style>body{margin:0;background:#f6f6f6;color:#181818;font:16px system-ui}main{max-width:420px;margin:12vh auto;padding:28px;background:#fff;border:1px solid #ddd;border-radius:14px}h1{font-size:22px}</style>'
            . '<main><h1>' . $safeTitle . '</h1><p>' . $safeMessage . '</p></main></html>';
    }
    exit;
}

function pdfLaunchPasswordPage(array $row, bool $retry = false, bool $preferDownload = false): never {
    pdfLaunchPublicHeaders();
    http_response_code($retry ? 403 : 200);
    header('Content-Type: text/html; charset=utf-8');
    if (($_SERVER['REQUEST_METHOD'] ?? '') === 'HEAD') exit;
    $action = '/d/' . $row['id'] . '/' . $row['slug'] . '.pdf';
    $download = (int)$row['download'] === 1;
    $label = $preferDownload && $download ? 'Descargar PDF' : 'Abrir PDF';
    $disposition = $preferDownload && $download ? 'download' : 'inline';
    $second = $download && !$preferDownload ? '<button type="submit" name="disposition" value="download" class="secondary">Descargar PDF</button>' : '';
    echo '<!doctype html><html lang="es"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Documento protegido · Hashcod</title>'
        . '<style>body{margin:0;background:#f6f6f6;color:#181818;font:16px system-ui}main{max-width:420px;margin:12vh auto;padding:28px;background:#fff;border:1px solid #ddd;border-radius:14px}h1{font-size:22px;margin-top:0}label,input,button{display:block;box-sizing:border-box;width:100%}input,button{font:inherit;padding:12px;border:1px solid #aaa;border-radius:8px;margin:10px 0 16px}button{background:#181818;color:white;cursor:pointer}.secondary{background:white;color:#181818}.warning{color:#8b201b}</style><main>'
        . '<h1>Documento protegido</h1><p>Escribe la contraseña que te compartieron para abrir el PDF.</p>'
        . ($retry ? '<p class="warning" role="alert">La contraseña no es correcta.</p>' : '')
        . '<form method="post" action="' . htmlspecialchars($action, ENT_QUOTES, 'UTF-8') . '">'
        . '<label for="password">Contraseña</label><input type="password" id="password" name="password" autocomplete="current-password" required maxlength="128">'
        . '<button type="submit" name="disposition" value="' . $disposition . '">' . $label . '</button>' . $second . '</form></main></html>';
    exit;
}

function pdfLaunchPublicSameOrigin(): bool {
    $origin = (string)($_SERVER['HTTP_ORIGIN'] ?? '');
    $site = strtolower((string)($_SERVER['HTTP_SEC_FETCH_SITE'] ?? ''));
    if ($site === 'same-site' || $site === 'cross-site') return false;
    if ($origin === 'https://' . PDF_LAUNCH_HOST) return true;
    // A same-origin form with a no-referrer policy can serialize Origin as null.
    return $site === 'same-origin' && in_array($origin, ['', 'null'], true);
}

/** Dedicated public hostname. Call before all ordinary platform routes. */
function pdfLaunchPublicServe(): bool {
    if (!pdfLaunchHostMatches((string)($_SERVER['HTTP_HOST'] ?? ''))) return false;
    $_COOKIE = [];
    require_once __DIR__ . '/security.php';
    $method = strtoupper((string)($_SERVER['REQUEST_METHOD'] ?? 'GET'));
    try {
        if (!in_array($method, ['GET','HEAD','POST'], true)) {
            header('Allow: GET, HEAD, POST');
            pdfLaunchFail(405, 'Método no permitido.');
        }
        $path = parse_url((string)($_SERVER['REQUEST_URI'] ?? ''), PHP_URL_PATH);
        if (!is_string($path) || !preg_match('#^/d/([a-f0-9]{32})/([a-z0-9-]{3,64})\.pdf$#D', $path, $match)
            || !pdfLaunchValidSlug($match[2])) {
            pdfLaunchFail(404, 'El documento no está disponible.');
        }
        $rate = securityRateAllowSliding('pdf_launch_public_ip', 120, 60);
        if (empty($rate['allowed'])) pdfLaunchFail(429, 'Demasiadas consultas. Intenta en un momento.');
        $pdo = pdfLaunchDb();
        $row = pdfLaunchFind($pdo, $match[1], $match[2]);
        if ($row === null) pdfLaunchFail(404, 'El documento no está disponible.');

        $requested = false;
        if (isset($_GET['download'])) {
            if ($_GET['download'] !== '1') pdfLaunchFail(400, 'Solicitud no válida.');
            $requested = true;
        }
        if ($method === 'POST') {
            if ($row['visibility'] !== 'password') pdfLaunchFail(405, 'Método no permitido.');
            if (!pdfLaunchPublicSameOrigin()) pdfLaunchFail(403, 'Abre el enlace original para continuar.');
            $type = strtolower(trim(explode(';', (string)($_SERVER['CONTENT_TYPE'] ?? ''))[0]));
            if ($type !== 'application/x-www-form-urlencoded' || (int)($_SERVER['CONTENT_LENGTH'] ?? 0) > 4096) {
                pdfLaunchFail(400, 'Solicitud no válida.');
            }
            $disposition = $_POST['disposition'] ?? 'inline';
            if (!in_array($disposition, ['inline','download'], true)) pdfLaunchFail(400, 'Solicitud no válida.');
            $requested = $disposition === 'download';
        }
        if ($requested && (int)$row['download'] !== 1) {
            pdfLaunchFail(403, 'El propietario no habilitó el enlace de descarga.');
        }

        if ($row['visibility'] === 'password') {
            if ($method !== 'POST') pdfLaunchPasswordPage($row, false, $requested);
            $visitor = securityClientIp();
            $allowed = pdfLaunchRateAllowed($pdo, 'password_ip', $row['id'] . '|' . $visitor, 8, 900);
            if (!$allowed || !pdfLaunchRateAllowed($pdo, 'password_document', $row['id'], 50, 900)) {
                header('Retry-After: 900');
                pdfLaunchFail(429, 'Demasiados intentos. Intenta más tarde.');
            }
            $password = $_POST['password'] ?? null;
            if (!is_string($password) || !pdfLaunchPasswordMatches($password, $row['password_hash'])) {
                pdfLaunchPasswordPage($row, true, $requested);
            }
        }

        // Verify the complete snapshot before headers; concurrent revocation is
        // checked again under a row lock in pdfLaunchRead().
        $stream = $method === 'HEAD' ? null : pdfLaunchRead($pdo, $row);
        pdfLaunchPublicHeaders();
        http_response_code(200);
        $fallback = $row['slug'] . '.pdf';
        header('Content-Type: application/pdf');
        header('Content-Length: ' . (int)$row['byte_size']);
        header('Accept-Ranges: none');
        header('Content-Disposition: ' . ($requested ? 'attachment' : 'inline') . '; filename="' . $fallback
            . '"; filename*=UTF-8\'\'' . rawurlencode($row['name']));
        if (is_resource($stream)) {
            fpassthru($stream);
            fclose($stream);
        }
        exit;
    } catch (PdfLaunchError $error) {
        if ($error->getCode() === 429 && !headers_sent() && !in_array('Retry-After: 900', headers_list(), true)) header('Retry-After: 60');
        pdfLaunchPublicPage($error->getCode(), 'No se pudo abrir el PDF', $error->getMessage());
    } catch (Throwable $error) {
        error_log('[pdf-launch] public request failed: ' . get_class($error));
        pdfLaunchPublicPage(503, 'Servicio no disponible', 'Intenta abrir el documento en unos minutos.');
    }
}
