<?php
declare(strict_types=1);
require_once dirname(__DIR__) . '/pdf-launch-lib.php';

// Only run against a disposable loopback PostgreSQL test instance.
$port = filter_var(getenv('PDF_LAUNCH_TEST_PORT') ?: '5432', FILTER_VALIDATE_INT,
    ['options' => ['min_range' => 1, 'max_range' => 65535]]);
if ($port === false || getenv('PDF_LAUNCH_TEST_DB') !== 'postgres') {
    fwrite(STDERR, "Set PDF_LAUNCH_TEST_DB=postgres for a disposable localhost test instance.\n");
    exit(2);
}
$pdo = new PDO('pgsql:host=127.0.0.1;port=' . $port . ';dbname=postgres',
    getenv('PDF_LAUNCH_TEST_USER') ?: 'postgres', null, [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION]);
$schema = 'pdf_launch_test_' . bin2hex(random_bytes(8));
$pdo->exec('CREATE SCHEMA ' . $schema);
$file = tempnam(sys_get_temp_dir(), 'pdf-launch-pg-');

function verifyPg(bool $ok, string $message): void {
    if (!$ok) throw new RuntimeException($message);
}
try {
    $pdo->exec('SET search_path TO ' . $schema);
    $pdo->exec('CREATE TABLE schema_meta (k TEXT PRIMARY KEY, v TEXT NOT NULL)');
    pdfLaunchEnsureSchema($pdo);
    pdfLaunchEnsureSchema($pdo);
    $binary = "%PDF-1.4\n" . str_repeat('fixture', 160000) . "\n%%EOF\n";
    file_put_contents($file, $binary);
    $owner = '11111111-1111-1111-1111-111111111111';
    $other = '22222222-2222-2222-2222-222222222222';
    $config = ['slug'=>'test-pdf', 'visibility'=>'password', 'password'=>'test-only-secret',
        'expiresIn'=>'24', 'download'=>'0'];
    $item = pdfLaunchCreate($pdo, $owner, pdfLaunchOptions($config), 'Prueba.pdf', $file);
    verifyPg($item['sha256'] === hash('sha256', $binary), 'Published exact bytes');
    verifyPg(count(pdfLaunchList($pdo, $owner)) === 1 && pdfLaunchList($pdo, $other) === [], 'Owner-only list');
    $row = pdfLaunchFind($pdo, $item['id'], $item['slug']);
    verifyPg(is_array($row) && pdfLaunchPasswordMatches($config['password'], $row['password_hash']), 'Password verified');
    verifyPg(!pdfLaunchPasswordMatches('not-the-secret', $row['password_hash']), 'Wrong password denied');
    $stream = pdfLaunchRead($pdo, $row);
    verifyPg(stream_get_contents($stream) === $binary, 'Multi-chunk PDF reconstruction');
    fclose($stream);
    try {
        pdfLaunchRevoke($pdo, $other, $item['id']);
        throw new RuntimeException('Revocation allowed for different owner');
    } catch (PdfLaunchError $error) {
        verifyPg($error->getCode() === 404, 'Other user cannot revoke');
    }
    verifyPg(pdfLaunchRevoke($pdo, $owner, $item['id'])['status'] === 'revoked', 'Owner can revoke');
    verifyPg(pdfLaunchFind($pdo, $item['id'], $item['slug']) === null, 'Revoked link unavailable');
    verifyPg((int)$pdo->query('SELECT COUNT(*) FROM hc_pdf_launch_part')->fetchColumn() === 0, 'Revocation removed copy');
    $normal = pdfLaunchCreate($pdo, $owner, pdfLaunchOptions(array_replace($config, ['visibility'=>'link'])), 'Prueba.pdf', $file);
    $pdo->prepare('UPDATE hc_pdf_launch SET expires_at = ? WHERE id = ?')->execute([time() - 1, $normal['id']]);
    verifyPg(pdfLaunchFind($pdo, $normal['id'], $normal['slug']) === null, 'Expired link unavailable');
    pdfLaunchSweep($pdo, time());
    verifyPg((int)$pdo->query('SELECT COUNT(*) FROM hc_pdf_launch_part')->fetchColumn() === 0, 'Expiry cleanup removed copy');
    verifyPg(pdfLaunchRateAllowed($pdo, 'test', $other, 1, 60), 'First request allowed');
    verifyPg(!pdfLaunchRateAllowed($pdo, 'test', $other, 1, 60), 'Rate limit enforced');
    echo "PDF Launch PostgreSQL tests passed.\n";
} finally {
    if (is_string($file)) unlink($file);
    if ($pdo->inTransaction()) $pdo->rollBack();
    $pdo->exec('DROP SCHEMA ' . $schema . ' CASCADE');
}
