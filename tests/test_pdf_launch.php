<?php
declare(strict_types=1);
require_once dirname(__DIR__) . '/pdf-launch-lib.php';

function check(bool $condition, string $message): void {
    if (!$condition) throw new RuntimeException($message);
}
function reject(callable $action, int $status): void {
    try { $action(); }
    catch (PdfLaunchError $e) {
        check($e->getCode() === $status, 'Unexpected error status');
        return;
    }
    throw new RuntimeException('Expected input to be rejected');
}
$valid = ['slug' => 'my-document', 'visibility' => 'link', 'expiresIn' => '24', 'download' => '0'];
$options = pdfLaunchOptions($valid);
check($options['download'] === 0 && $options['password_hash'] === null, 'Link options');
check($options['expires_in'] === 24, 'Expiry hours');
reject(fn() => pdfLaunchOptions(array_replace($valid, ['slug' => 'bad/path'])), 400);
reject(fn() => pdfLaunchOptions(array_replace($valid, ['visibility' => 'private'])), 400);
reject(fn() => pdfLaunchOptions(array_replace($valid, ['expiresIn' => '25'])), 400);
reject(fn() => pdfLaunchOptions(array_replace($valid, ['download' => ['1']])), 400);
reject(fn() => pdfLaunchOptions(array_replace($valid, ['visibility' => 'password', 'password' => 'short'])), 400);
$pass = 'correct horse battery staple';
$protected = pdfLaunchOptions(array_replace($valid, ['visibility' => 'password', 'password' => $pass]));
check($protected['password_hash'] !== $pass, 'Password must not be stored as plaintext');
check(pdfLaunchPasswordMatches($pass, $protected['password_hash']), 'Correct password');
check(!pdfLaunchPasswordMatches('different-password', $protected['password_hash']), 'Wrong password');
$long = str_repeat('a', 100);
$longHash = pdfLaunchOptions(array_replace($valid, ['visibility'=>'password','password'=>$long]))['password_hash'];
check(!pdfLaunchPasswordMatches($long . 'b', $longHash), 'Password suffix is authenticated');
check(pdfLaunchHostMatches('docs.p.hashcodcodespace.dev'), 'Exact public host');
check(!pdfLaunchHostMatches('example.p.hashcodcodespace.dev'), 'Other project hosts are isolated');
check(!pdfLaunchHostMatches('docs.p.hashcodcodespace.dev.example.com'), 'Other domains are rejected');
check(pdfLaunchFilename('folder/report.pdf', 'report') === 'report.pdf', 'Safe basename');
check(pdfLaunchFilename("x\r\n.pdf", 'report') === 'report.pdf', 'Invalid filename replaced');

$file = tempnam(sys_get_temp_dir(), 'pdf-launch-test-');
try {
    file_put_contents($file, "%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF\n");
    $document = pdfLaunchInspectFile($file);
    check($document['size'] === filesize($file), 'PDF size preserved');
    check($document['sha256'] === hash_file('sha256', $file), 'PDF hash preserved');
    file_put_contents($file, 'not a pdf');
    reject(fn() => pdfLaunchInspectFile($file), 400);
    $handle = fopen($file, 'wb');
    ftruncate($handle, PDF_LAUNCH_MAX_BYTES + 1);
    fclose($handle);
    reject(fn() => pdfLaunchInspectFile($file), 413);
} finally { unlink($file); }

echo "PDF Launch validation tests passed.\n";
