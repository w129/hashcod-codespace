<?php
declare(strict_types=1);

require_once dirname(__DIR__) . '/legal-documents.php';

function check(bool $ok, string $message): void
{
    if (!$ok) {
        fwrite(STDERR, "FAIL $message\n");
        exit(1);
    }
}

function pdfPageCount(string $path): int
{
    $raw = (string)file_get_contents($path);
    preg_match_all('#/Type\s*/Page(?!s)#', $raw, $matches);
    return count($matches[0]);
}

foreach (['onapi' => 1, 'mercantil' => 3, 'rnc' => 1] as $id => $pages) {
    $doc = legalDocumentResolve($id);
    check($doc !== null && is_file($doc['path']), "$id pdf missing");
    $head = (string)file_get_contents($doc['path'], false, null, 0, 5);
    check($head === '%PDF-', "$id is not a PDF");
    check(pdfPageCount($doc['path']) === $pages, "$id should have $pages page(s)");
}
check(legalDocumentResolve('../etc/passwd') === null, 'path traversal rejected');
check(legalDocumentResolve('onapi.pdf') === null, 'unknown id rejected');
check(legalDocumentResolve('') === null, 'empty id rejected');

$root = dirname(__DIR__);
$js = (string)file_get_contents($root . '/components/mldsa-access-gate.js');
$css = (string)file_get_contents($root . '/components/mldsa-access-gate.css');
$router = (string)file_get_contents($root . '/router.php');
check(str_contains($js, "file:'/legal/onapi.pdf'"), 'ONAPI url missing');
check(str_contains($js, "file:'/legal/mercantil.pdf'"), 'mercantil url missing');
check(str_contains($js, "file:'/legal/rnc.pdf'"), 'RNC url missing');
check(str_contains($js, '<iframe class="document-viewer-frame"'), 'embedded viewer missing');
check(str_contains($js, 'document-viewer-download'), 'download action missing');
check(str_contains($js, 'document-viewer-fallback'), 'mobile fallback missing');
check(!str_contains($js, 'Vista informativa construida'), 'retyped summary must be gone');
check(str_contains($css, '.document-viewer-frame{'), 'viewer frame css missing');
check(str_contains($css, 'min-height:62dvh'), 'mobile viewer height missing');
check(str_contains($css, 'body:has(#d5DocumentsModal:not([hidden])) .hwm-status{'), 'control pill must not cover the viewer');
check(str_contains($router, 'legalDocumentServe($legalDocMatch[1])'), 'router must serve the three PDFs');

echo "legal documents ok\n";
