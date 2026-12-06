<?php
declare(strict_types=1);

/**
 * Public legal certificates shown in Documents → Documents.
 * The evidence manifest names the issuer PDFs, which were never committed.
 * These files are those certificates' published pages (the scans already on the privacy page),
 * so the viewer shows the real pages instead of a retyped summary.
 */
function legalDocumentCatalog(): array
{
    return [
        'onapi' => [
            'file' => 'onapi-marca-hashcod.pdf',
            'download' => 'ONAPI-HASHCOD-marca-mixta.pdf',
        ],
        'mercantil' => [
            'file' => 'registro-mercantil.pdf',
            'download' => 'Registro-Mercantil-DIKTATCART.pdf',
        ],
        'rnc' => [
            'file' => 'rnc.pdf',
            'download' => 'RNC-DGII.pdf',
        ],
    ];
}

function legalDocumentResolve(string $id): ?array
{
    $catalog = legalDocumentCatalog();
    if (!isset($catalog[$id])) {
        return null;
    }
    $path = __DIR__ . '/legal-evidence/' . $catalog[$id]['file'];
    if (!is_file($path)) {
        return null;
    }
    return [
        'path' => $path,
        'download' => $catalog[$id]['download'],
    ];
}

function legalDocumentServe(string $id): void
{
    $method = $_SERVER['REQUEST_METHOD'] ?? 'GET';
    $doc = in_array($method, ['GET', 'HEAD'], true) ? legalDocumentResolve($id) : null;
    if ($doc === null) {
        http_response_code(404);
        header('Content-Type: text/plain; charset=utf-8');
        header('Cache-Control: no-store');
        echo "Not Found\n";
        return;
    }
    $download = isset($_GET['download']) && $_GET['download'] === '1';
    header('Content-Type: application/pdf');
    header('Content-Length: ' . (string)filesize($doc['path']));
    header('Content-Disposition: ' . ($download ? 'attachment' : 'inline') . '; filename="' . $doc['download'] . '"');
    header('Cache-Control: public, max-age=3600');
    header('X-Content-Type-Options: nosniff');
    header('X-Frame-Options: SAMEORIGIN');
    header("Content-Security-Policy: default-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'");
    if ($method === 'GET') {
        readfile($doc['path']);
    }
}
