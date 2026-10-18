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

// Content sanity: the math is the SAME real hinLinearForm() every prior exporter trusted. weights.A is
// deliberately NOT stored (100% derivable from weights.w + neural_graph's edge weights, so storing it
// too would just duplicate data already in the package).
$topo = hinPrepare(hinTopologyBuild(7));
$regions = count($topo['regions']);
check($pkg['manifest']['regions'] === $regions && $pkg['manifest']['mrn'] === 7, 'manifest reports the live mrn/region count');
check(!array_key_exists('A', $pkg['weights']), 'weights.A is NOT stored (it is fully derivable from w + topology, avoids duplication)');
check(count($pkg['weights']['w']) === 7, 'weights.w has one entry per node');
check(count($pkg['weights']['v']) === $regions, 'weights.v has one entry per region');
check(is_float($pkg['weights']['b']) || is_int($pkg['weights']['b']), 'weights.b is a scalar');
check(count($pkg['neural_graph']['nodes']) === 7, 'neural_graph.nodes matches mrn');
check(count($pkg['neural_graph']['regions']) === $regions, 'neural_graph.regions matches the real topology');
check(count($pkg['neural_graph']['ops']) === 4, 'neural_graph.ops documents all four forward-pass steps');
check($pkg['tensor_metadata']['A']['stored'] === false, 'tensor_metadata documents A as derived, not stored');
check($pkg['quantization']['scheme'] === 'none' && $pkg['quantization']['dtype'] === 'float32', 'quantization section is honest about full-precision export (no fake quant)');
check(in_array('TensorFlow.js', $pkg['runtime_requirements']['compatible_with'], true), 'runtime_requirements lists compatible frameworks');

// Reconstruct A from weights.w + neural_graph exactly as the package documents, and verify it reproduces
// hinLinearForm()'s real A matrix -- i.e. the "derive it yourself" instructions in the package are correct,
// not just a plausible-sounding claim.
function reconstructA(array $pkg): array {
    $n = count($pkg['weights']['w']);
    $A = array_fill(0, count($pkg['neural_graph']['regions']), array_fill(0, $n, 0.0));
    foreach ($pkg['neural_graph']['regions'] as $k => $region) {
        foreach ($region['edges'] as $e) {
            $A[$k][$e['from']] += 0.5 * $e['weight'] * $pkg['weights']['w'][$e['from']];
            $A[$k][$e['to']] += 0.5 * $e['weight'] * $pkg['weights']['w'][$e['to']];
        }
    }
    return $A;
}
$state0 = hinDefaultState(7, $regions);
$realA = hinLinearForm($topo, $state0)['A'];
$reconA = reconstructA($pkg);
$aMatches = true;
foreach ($realA as $k => $row) foreach ($row as $i => $val) if (abs($val - $reconA[$k][$i]) > 1e-5) $aMatches = false;
check($aMatches, 'A reconstructed from the package (weights.w + neural_graph) exactly matches hinLinearForm()\'s real A');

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

// REGRESSION: the untrained default state (w=1, v=0.1/region, b=0) makes every region's tanh() and every
// v non-negative, so logit >= 0 and p >= 0.5 for ANY non-negative input -- confirm the exported package
// is explicit about this (manifest.trained=false) so nobody mistakes it for a usable classifier.
check($pkg['manifest']['trained'] === false, 'an untrained package is explicitly marked trained=false');
check($pkg['weights']['trained'] === false, 'weights section is explicitly marked trained=false too');

// A REAL trained/pruned state (the kind /api/hin/train -- hin-train-api.php -- now returns) flows through
// untouched instead of being silently discarded in favor of the untrained default.
$trainedState = ['w' => array_fill(0, 7, 0.3), 'v' => [-0.8, 0.5, -0.2, 0.9, -0.6, 0.1, -0.4, 0.3, 0.2], 'b' => -0.5];
$trainedPkg = hinPackageBuild(7, 1.0, 300, 'activo', $trainedState);
$trainedJson = json_decode(unzipEntries($trainedPkg['zip'])['hin-package.json'], true);
check($trainedJson['manifest']['trained'] === true, 'a package built with a real state is marked trained=true');
check($trainedJson['weights']['v'] === [-0.8, 0.5, -0.2, 0.9, -0.6, 0.1, -0.4, 0.3, 0.2], 'the real trained v values are carried through unchanged');
check($trainedJson['weights']['b'] === -0.5, 'the real trained b value is carried through unchanged');
check(min($trainedJson['weights']['v']) < 0, 'a trained package can carry NEGATIVE v (the untrained default never could)');

// A malformed/out-of-shape state must be rejected, never silently coerced into a signed package.
$threw = false;
try { hinPackageBuild(7, 1.0, 10, 'activo', ['w' => [1, 2], 'v' => [1], 'b' => 0]); } catch (InvalidArgumentException $e) { $threw = true; }
check($threw, 'a state with the wrong shape (wrong w/v length) is rejected');
$threw = false;
try { hinPackageBuild(7, 1.0, 10, 'activo', ['w' => array_fill(0, 7, 999), 'v' => array_fill(0, $regions, 0), 'b' => 0]); } catch (InvalidArgumentException $e) { $threw = true; }
check($threw, 'a state with out-of-range values (beyond hinClip($y)) is rejected');

// Input bounds / validation.
$threw = false;
try { hinPackageBuild(99, 1.0, 10, 'activo'); } catch (InvalidArgumentException $e) { $threw = true; }
check($threw, 'mrn outside 3..13 is rejected');
$defaulted = hinPackageBuild(5, 1.0, 10, 'not-a-real-status');
$defaultedJson = json_decode(unzipEntries($defaulted['zip'])['hin-package.json'], true);
check($defaultedJson['manifest']['status'] === 'sin entrenar', 'an unknown status value falls back to the safe default');

// API glue (POST with a JSON body -- state travels in the body, not the query string).
function pkgReq(array $body, array $headers = []): array {
    return ['method' => 'POST', 'headers' => $headers, 'body' => (string)json_encode($body)];
}
[$status, $contentType, $body, $filename] = hinPackageHandle(pkgReq(['mrn' => 7, 'Ymrn' => 1.0, 'steps' => 128, 'status' => 'activo']), fn() => true);
check($status === 200 && $contentType === 'application/zip' && strlen($body) > 100 && $filename === 'HIN-7mrn-1Ymrn-package.zip', 'api export-package: a valid request returns the zip');

[$withState] = hinPackageHandle(pkgReq(['mrn' => 7, 'Ymrn' => 1.0, 'steps' => 300, 'status' => 'activo', 'state' => $trainedState]), fn() => true);
check($withState === 200, 'api export-package: a valid request WITH a real trained state also succeeds');

[$badMethod] = hinPackageHandle(['method' => 'GET', 'headers' => [], 'body' => '{}'], fn() => true);
check($badMethod === 405, 'api export-package: only POST is allowed');
[$badOrigin] = hinPackageHandle(['method' => 'POST', 'headers' => ['sec-fetch-site' => 'cross-site'], 'body' => '{}'], fn() => true);
check($badOrigin === 403, 'api export-package: a cross-site request is rejected');
[$badJson] = hinPackageHandle(['method' => 'POST', 'headers' => [], 'body' => 'not json'], fn() => true);
check($badJson === 400, 'api export-package: malformed JSON is rejected');
[$badMrn] = hinPackageHandle(pkgReq(['mrn' => 99, 'Ymrn' => 1]), fn() => true);
check($badMrn === 400, 'api export-package: mrn outside 3..13 is rejected');
[$badState] = hinPackageHandle(pkgReq(['mrn' => 7, 'Ymrn' => 1, 'state' => ['w' => [1], 'v' => [1], 'b' => 0]]), fn() => true);
check($badState === 400, 'api export-package: a malformed state is rejected');
[$rateLimited] = hinPackageHandle(pkgReq(['mrn' => 7, 'Ymrn' => 1]), fn() => false);
check($rateLimited === 429, 'api export-package: exceeding the rate limit is refused before touching the maths');

echo $failed === 0 ? "\nALL PASSED\n" : "\n$failed FAILED\n";
exit($failed === 0 ? 0 : 1);
