<?php
declare(strict_types=1);
if (!defined('HCS_LIBRARY_ONLY')) define('HCS_LIBRARY_ONLY', true);
require_once __DIR__ . '/hashcod-shared-cloud.php';
require_once __DIR__ . '/platform-period-lib.php';
require_once __DIR__ . '/pdf-launch-lib.php';

function pdfLaunchOwnerServe(): void {
    $method = strtoupper((string)($_SERVER['REQUEST_METHOD'] ?? 'GET'));
    try {
        if (!in_array($method, ['GET','POST'], true)) {
            header('Allow: GET, POST');
            pdfLaunchFail(405, 'Método no permitido.');
        }
        $site = strtolower((string)($_SERVER['HTTP_SEC_FETCH_SITE'] ?? ''));
        if ($site === 'cross-site' || $site === 'same-site'
            || !mldsaOriginAllowed() || (empty($_SERVER['HTTP_ORIGIN']) && $site !== 'same-origin')) {
            pdfLaunchFail(403, 'Origen no autorizado.');
        }
        securityBootstrap('api');
        // Do not expose owner listings or mutation endpoints through CORS.
        header_remove('Access-Control-Allow-Origin');
        header_remove('Access-Control-Allow-Credentials');
        $session = hashcodAuthSession();
        $uid = $session['uid'] ?? null;
        if (!is_string($uid) || !preg_match('/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/D', $uid)
            || !empty($session['guestUntil'])) {
            pdfLaunchFail(401, 'Inicia sesión con tu cuenta para publicar documentos.');
        }
        $rate = securityRateAllowSliding('pdf_launch_owner_ip', 60, 60);
        if (empty($rate['allowed'])) pdfLaunchFail(429, 'Demasiados intentos. Espera un momento.');
        $pdo = pdfLaunchDb();
        if ($method === 'GET') {
            if (!pdfLaunchRateAllowed($pdo, 'list', $uid, 120, 60)) pdfLaunchFail(429, 'Demasiadas consultas. Espera un momento.');
            hcsJson(['ok'=>true, 'publications'=>pdfLaunchList($pdo, $uid)]);
        }

        $length = (int)($_SERVER['CONTENT_LENGTH'] ?? 0);
        if ($length > PDF_LAUNCH_MAX_BYTES + 1048576) pdfLaunchFail(413, 'El PDF supera el límite de 25 MiB.');
        $type = strtolower(trim(explode(';', (string)($_SERVER['CONTENT_TYPE'] ?? ''))[0]));
        if ($type === 'multipart/form-data' || $type === 'application/x-www-form-urlencoded') {
            $body = $_POST;
        } elseif ($type === 'application/json' && $length <= 16384) {
            $body = hcsBody();
        } else {
            pdfLaunchFail(400, 'Envía los datos de publicación como formulario.');
        }
        $action = pdfLaunchField($body, 'action');
        if ($action === 'create') {
            // A lapsed subscription can still list and revoke its publications.
            // Only creating a new publication requires current Toolbook access.
            platformPeriodGuard(true);
            if (pdfLaunchField($body, 'confirm') !== '1') {
                pdfLaunchFail(400, 'Confirma que deseas publicar una copia del PDF.');
            }
            if ($type !== 'multipart/form-data' || array_diff(array_keys($_FILES), ['file'])) {
                pdfLaunchFail(400, 'Selecciona un PDF para continuar.');
            }
            if (!pdfLaunchRateAllowed($pdo, 'create', $uid, 24, 3600)) pdfLaunchFail(429, 'Demasiadas publicaciones. Espera unos minutos.');
            $file = $_FILES['file'] ?? null;
            if (!is_array($file)) pdfLaunchFail(400, 'No se recibió el PDF.');
            if (in_array($file['error'] ?? null, [UPLOAD_ERR_INI_SIZE, UPLOAD_ERR_FORM_SIZE], true)) {
                pdfLaunchFail(413, 'El PDF supera el límite de 25 MiB.');
            }
            $path = $file['tmp_name'] ?? null;
            if (($file['error'] ?? null) !== UPLOAD_ERR_OK || !is_string($path) || !is_uploaded_file($path)) {
                pdfLaunchFail(400, 'El PDF no se recibió completo.');
            }
            $options = pdfLaunchOptions($body);
            $filename = is_string($file['name'] ?? null) ? $file['name'] : '';
            $view = pdfLaunchCreate($pdo, $uid, $options, $filename, $path);
            hcsJson(['ok'=>true, 'publication'=>$view], 201);
        }
        if ($action === 'revoke') {
            if (!pdfLaunchRateAllowed($pdo, 'revoke', $uid, 60, 60)) pdfLaunchFail(429, 'Demasiados intentos. Espera un momento.');
            hcsJson(['ok'=>true, 'publication'=>pdfLaunchRevoke($pdo, $uid, pdfLaunchField($body, 'id'))]);
        }
        pdfLaunchFail(400, 'Acción no válida.');
    } catch (PdfLaunchError $error) {
        if ($error->getCode() === 429) header('Retry-After: 60');
        hcsJson(['ok'=>false, 'error'=>$error->getMessage()], $error->getCode());
    } catch (Throwable $error) {
        // The exception text could contain data from the uploaded document or database credentials.
        error_log('[pdf-launch] request failed: ' . get_class($error));
        hcsJson(['ok'=>false, 'error'=>'No se pudo completar la publicación. Intenta de nuevo.'], 503);
    }
}

pdfLaunchOwnerServe();
