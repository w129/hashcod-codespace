<?php
/**
 * GET /api/hin/export-model?format={tfjs|torch|torch-src|onnx|tflite}&mrn=N&Ymrn=Y&steps=S&status=ST
 * Streams a HIN network in a standard ML framework format. Read-only, no server-side state changes --
 * same idiom as hin-c-export-api.php, just dispatching to the format-specific exporters.
 *   torch/onnx/tflite -> the single binary file directly (.pt / .onnx / .tflite)
 *   tfjs/torch-src -> a .zip (model.json+weights.bin, or the inspectable .py module + weights.json)
 * Runs behind the normal platform-period guard like the rest of /api/* (router.php).
 */
require_once __DIR__ . '/hin-export-lib.php';
require_once __DIR__ . '/hin-tfjs-export.php';
require_once __DIR__ . '/hin-torch-export.php';
require_once __DIR__ . '/hin-onnx-export.php';
require_once __DIR__ . '/hin-tflite-export.php';
if (!defined('HIN_MODEL_EXPORT_TEST')) require_once __DIR__ . '/security.php';

const HIN_MODEL_EXPORT_FORMATS = ['tfjs', 'torch', 'torch-src', 'onnx', 'tflite'];

/** Zips $files (['published/name' => bytes]) into a string, using a temp file (ZipArchive needs a real path). */
function hinModelExportZip(array $files): string {
    $tmp = tempnam(sys_get_temp_dir(), 'hinzip_');
    $zip = new ZipArchive();
    if ($zip->open($tmp, ZipArchive::OVERWRITE) !== true) { @unlink($tmp); throw new RuntimeException('hin_export_zip_open_failed'); }
    foreach ($files as $name => $bytes) $zip->addFromString($name, $bytes);
    $zip->close();
    $data = (string)file_get_contents($tmp);
    @unlink($tmp);
    return $data;
}

/**
 * @param array $req method, format, mrn, Ymrn, steps, status (all raw query-string strings)
 * @param callable $rate fn(string $bucket, int $limit, int $windowSec): bool  (false = limit exceeded)
 * @return array [int status, string contentType, string body, ?string filename]
 */
function hinModelExportHandle(array $req, callable $rate): array {
    if (strtoupper($req['method'] ?? 'GET') !== 'GET') {
        return [405, 'application/json', json_encode(['ok' => false, 'error' => 'method']), null];
    }
    $format = (string)($req['format'] ?? '');
    if (!in_array($format, HIN_MODEL_EXPORT_FORMATS, true)) {
        return [400, 'application/json', json_encode(['ok' => false, 'error' => 'invalid_format']), null];
    }
    if (!$rate('hin_model_export', 20, 3600)) {
        return [429, 'application/json', json_encode(['ok' => false, 'error' => 'rate_limited']), null];
    }
    $mrn = (int)($req['mrn'] ?? 0);
    $y = (float)($req['Ymrn'] ?? ($req['y'] ?? 0));
    $steps = max(0, min(10_000_000, (int)($req['steps'] ?? 0)));
    $status = hinExportSafeStatus((string)($req['status'] ?? 'sin entrenar'));
    $base = hinFileName($mrn, $y);

    try {
        switch ($format) {
            case 'tfjs':
                $out = hinExportTfjs($mrn, $y, ['steps' => $steps, 'status' => $status]);
                $zip = hinModelExportZip(['model.json' => $out['modelJson'], 'weights.bin' => $out['weightsBin']]);
                return [200, 'application/zip', $zip, $base . '-tfjs.zip'];
            case 'torch':
                return [200, 'application/octet-stream', hinExportTorchScript($mrn, $y), $base . '.pt'];
            case 'torch-src':
                $out = hinExportTorch($mrn, $y, ['steps' => $steps, 'status' => $status]);
                $zip = hinModelExportZip(['hin_model.py' => $out['moduleSource'], 'weights.json' => $out['weightsJson']]);
                return [200, 'application/zip', $zip, $base . '-pytorch-src.zip'];
            case 'onnx':
                return [200, 'application/octet-stream', hinExportOnnx($mrn, $y), $base . '.onnx'];
            case 'tflite':
                return [200, 'application/octet-stream', hinExportTflite($mrn, $y), $base . '.tflite'];
        }
    } catch (Throwable $e) {
        return [400, 'application/json', json_encode(['ok' => false, 'error' => 'invalid_network']), null];
    }
    return [404, 'application/json', json_encode(['ok' => false, 'error' => 'route']), null]; // unreachable
}

if (!defined('HIN_MODEL_EXPORT_TEST')) {
    $ip = securityClientIp();
    if (securityIpIsBanned($ip)) { http_response_code(403); header('Content-Type: application/json'); echo '{"ok":false}'; exit; }
    [$status, $contentType, $body, $filename] = hinModelExportHandle(
        ['method' => $_SERVER['REQUEST_METHOD'] ?? 'GET', 'format' => $_GET['format'] ?? '', 'mrn' => $_GET['mrn'] ?? '', 'Ymrn' => $_GET['Ymrn'] ?? '', 'steps' => $_GET['steps'] ?? '', 'status' => $_GET['status'] ?? ''],
        fn(string $b, int $l, int $w) => securityRateAllowSliding($b, $l, $w, $ip)['allowed']
    );
    http_response_code($status);
    header('Content-Type: ' . $contentType);
    header('Cache-Control: no-store');
    header('X-Content-Type-Options: nosniff');
    if ($filename !== null) header('Content-Disposition: attachment; filename="' . $filename . '"');
    echo $body;
    exit;
}
