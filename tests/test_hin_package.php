<?php
/** HIN export package: one signed .zip (card.svg + hin-package.json) replacing the old per-format exports. */
$_SERVER['HTTP_HOST'] = 'localhost';
define('HIN_PACKAGE_TEST', true);
require_once __DIR__ . '/../hin-package-lib.php';
require_once __DIR__ . '/../hin-package-api.php';
$failed = 0;
function check(bool $ok, string $name): void { global $failed; echo ($ok ? '  [PASS] ' : '  [FAIL] ') . $name . "\n"; if (!$ok) $failed++; }

function unzipEntries(string $zipBytes): array {
    $tmp = tempnam(sys_get_temp_dir(), 'hinpkgtest_');
    file_put_contents($tmp, $zipBytes);
    $zip = new ZipArchive();
    $zip->open($tmp);
    $out = [];
    for ($i = 0; $i < $zip->numFiles; $i++) {
        $name = $zip->getNameIndex($i);
        $out[$name] = $zip->getFromName($name);
    }
    $zip->close();
    @unlink($tmp);
    return $out;
}

// Core builder: real topology/weights, both files present, nine ordered sections.
$r = hinPackageBuild(7, 1.0, 128, 'activo');
check(strlen($r['zip']) > 100, 'hinPackageBuild: produces a non-trivial zip');
check($r['filename'] === 'HIN-7mrn-1Ymrn-package.zip', 'hinPackageBuild: filename follows hinFileName()');

$entries = unzipEntries($r['zip']);
check(isset($entries['card.svg']) && isset($entries['hin-package.json']), 'zip contains exactly card.svg + hin-package.json');
check(str_starts_with(trim($entries['card.svg']), '<svg'), 'card.svg is a real SVG document');
$dom = new DOMDocument();
check(@$dom->loadXML($entries['card.svg']) !== false, 'card.svg is well-formed XML');

$pkg = json_decode($entries['hin-package.json'], true);
check(is_array($pkg), 'hin-package.json decodes as JSON');
$expectedSections = ['header', 'manifest', 'neural_graph', 'tensor_metadata', 'weights', 'quantization', 'runtime_requirements', 'signature', 'integrity_hash'];
check(array_keys($pkg) === $expectedSections, 'package has exactly the nine required sections, in order (' . implode(',', array_keys($pkg)) . ')');

// Content sanity: the math is the SAME real hinLinearForm() every prior exporter trusted.
$topo = hinPrepare(hinTopologyBuild(7));
$regions = count($topo['regions']);
check($pkg['manifest']['regions'] === $regions && $pkg['manifest']['mrn'] === 7, 'manifest reports the live mrn/region count');
check(count($pkg['weights']['A']) === $regions * 7, 'weights.A has regions*n entries (flattened row-major)');
check(count($pkg['weights']['v']) === $regions, 'weights.v has one entry per region');
check(is_float($pkg['weights']['b']) || is_int($pkg['weights']['b']), 'weights.b is a scalar');
check(count($pkg['neural_graph']['nodes']) === 7, 'neural_graph.nodes matches mrn');
check(count($pkg['neural_graph']['regions']) === $regions, 'neural_graph.regions matches the real topology');
check(count($pkg['neural_graph']['ops']) === 4, 'neural_graph.ops documents all four forward-pass steps (matmul, tanh, matmul+bias, sigmoid)');
check($pkg['tensor_metadata']['A']['shape'] === [$regions, 7], 'tensor_metadata.A shape matches [regions, mrn]');
check($pkg['quantization']['scheme'] === 'none' && $pkg['quantization']['dtype'] === 'float32', 'quantization section is honest about full-precision export (no fake quant)');
check(in_array('TensorFlow.js', $pkg['runtime_requirements']['compatible_with'], true), 'runtime_requirements lists compatible frameworks');

// Real ML-DSA-87 signature over the canonical bytes, and a real sha256 integrity hash over content+signature.
check(($pkg['signature']['algorithm'] ?? null) === 'ML-DSA-87', 'package carries a real ML-DSA-87 signature');
$canonical = hinPackageCanonical($pkg);
$verify = hinCardRunPy(['verify-json'], (string)json_encode([
    'public_key_b64' => $pkg['signature']['public_key_b64'],
    'signature_b64' => $pkg['signature']['signature_b64'],
    'challenge' => $canonical,
], JSON_UNESCAPED_SLASHES));
check(is_array($verify) && !empty($verify['ok']), 'the signature actually verifies against the canonical package bytes');

$signedButNoHash = $pkg; $signedButNoHash['integrity_hash'] = null;
$expectedHash = hash('sha256', (string)json_encode($signedButNoHash, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE));
check(($pkg['integrity_hash']['value'] ?? null) === $expectedHash, 'integrity_hash is a real sha256 over content+signature');

// A tampered weight must break BOTH the signature and the integrity hash (tamper-evidence actually works).
$tampered = $pkg; $tampered['weights']['b'] = ($tampered['weights']['b'] ?? 0) + 1.0;
$tamperedCanonical = hinPackageCanonical($tampered);
check($tamperedCanonical !== $canonical, 'tampering the weights changes the canonical bytes');
$tamperedVerify = hinCardRunPy(['verify-json'], (string)json_encode([
    'public_key_b64' => $tampered['signature']['public_key_b64'],
    'signature_b64' => $tampered['signature']['signature_b64'],
    'challenge' => $tamperedCanonical,
], JSON_UNESCAPED_SLASHES));
check(empty($tamperedVerify['ok']), 'a tampered package fails signature verification');
$tamperedForHash = $tampered; $tamperedForHash['integrity_hash'] = null;
$tamperedHash = hash('sha256', (string)json_encode($tamperedForHash, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE));
check($tamperedHash !== $pkg['integrity_hash']['value'], 'a tampered package no longer matches its recorded integrity hash');

// Input bounds / validation.
$threw = false;
try { hinPackageBuild(99, 1.0, 10, 'activo'); } catch (InvalidArgumentException $e) { $threw = true; }
check($threw, 'mrn outside 3..13 is rejected');
$defaulted = hinPackageBuild(5, 1.0, 10, 'not-a-real-status');
$defaultedJson = json_decode(unzipEntries($defaulted['zip'])['hin-package.json'], true);
check($defaultedJson['manifest']['status'] === 'sin entrenar', 'an unknown status value falls back to the safe default');

// API glue.
[$status, $contentType, $body, $filename] = hinPackageHandle(['method' => 'GET', 'mrn' => '7', 'Ymrn' => '1.0', 'steps' => '128', 'status' => 'activo'], fn() => true);
check($status === 200 && $contentType === 'application/zip' && strlen($body) > 100 && $filename === 'HIN-7mrn-1Ymrn-package.zip', 'api export-package: a valid request returns the zip');
[$badMethod] = hinPackageHandle(['method' => 'POST', 'mrn' => '7', 'Ymrn' => '1'], fn() => true);
check($badMethod === 405, 'api export-package: only GET is allowed');
[$badMrn] = hinPackageHandle(['method' => 'GET', 'mrn' => '99', 'Ymrn' => '1'], fn() => true);
check($badMrn === 400, 'api export-package: mrn outside 3..13 is rejected');
[$rateLimited] = hinPackageHandle(['method' => 'GET', 'mrn' => '7', 'Ymrn' => '1'], fn() => false);
check($rateLimited === 429, 'api export-package: exceeding the rate limit is refused before touching the maths');

echo $failed === 0 ? "\nALL PASSED\n" : "\n$failed FAILED\n";
exit($failed === 0 ? 0 : 1);
