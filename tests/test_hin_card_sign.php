<?php
/** HIN card signing/verification: real ML-DSA-87 (Dilithium-5) round-trip, tamper rejection, API glue. */
$_SERVER['HTTP_HOST'] = 'localhost';
define('HIN_CARD_TEST', true);
require_once __DIR__ . '/../hin-card-sign.php';
require_once __DIR__ . '/../hin-card-api.php';
$failed = 0;
function check(bool $ok, string $name): void { global $failed; echo ($ok ? '  [PASS] ' : '  [FAIL] ') . $name . "\n"; if (!$ok) $failed++; }

// A clean sign/activate round trip.
$record = hinCardSign(9, 1.0, 128, 'activo');
check(preg_match('/^[a-f0-9]{24}$/', $record['id']) === 1, 'sign: produces a 24-hex-char id');
check($record['package']['mrn'] === 9 && $record['package']['Ymrn'] === 1.0, 'sign: package carries the requested mrn/Ymrn');
check(($record['package']['capacity']['regions'] ?? null) === 2 * 9 - 5, 'sign: regions follow 2*mrn-5 (NEURAL_ROADMAP.md 1.8)');
check($record['package']['training']['steps'] === 128 && $record['package']['training']['status'] === 'activo', 'sign: steps/status recorded as training metadata');
$sig = $record['package']['signature'];
check(($sig['algorithm'] ?? null) === 'ML-DSA-87', 'sign: algorithm is ML-DSA-87 (Dilithium-5)');
check(strlen((string)base64_decode($sig['signature_b64'] ?? '', true)) === 4627, 'sign: raw signature is 4627 bytes (real ML-DSA-87, not a stub)');
check(hinValidate($record['package']) === null, 'sign: the signed package itself passes hinValidate()');

$loaded = hinCardLoad($record['id']);
check($loaded !== null && hinCardVerifySignature($loaded), 'verify: a freshly signed, unmodified card verifies');

$result = hinCardActivate($record['id']);
check(!empty($result['ok']) && $result['record']['status'] === 'active' && is_int($result['record']['activated_at']), 'activate: a valid card is marked active with a timestamp');
$result2 = hinCardActivate($record['id']);
check(!empty($result2['ok']) && $result2['record']['activated_at'] === $result['record']['activated_at'], 'activate: activating twice is idempotent (timestamp does not change)');

// Tampering must be rejected: changed payload under the original (now-mismatched) signature.
$tamperedMrn = $loaded; $tamperedMrn['package']['mrn'] = 13;
check(!hinCardVerifySignature($tamperedMrn), 'tamper: a changed mrn invalidates the signature');

$tamperedCanonical = $loaded; $tamperedCanonical['canonical'] = str_replace('"mrn":9', '"mrn":10', $tamperedCanonical['canonical']);
check(!hinCardVerifySignature($tamperedCanonical), 'tamper: a changed canonical payload invalidates the signature');

$tamperedSig = $loaded;
$rawSig = (string)base64_decode($tamperedSig['package']['signature']['signature_b64'], true);
$rawSig[0] = chr(ord($rawSig[0]) ^ 0xFF);
$tamperedSig['package']['signature']['signature_b64'] = base64_encode($rawSig);
check(!hinCardVerifySignature($tamperedSig), 'tamper: a flipped signature byte is rejected');

// A card "signed" with a different (attacker-controlled) ML-DSA-87 keypair must never pass, even though
// the signature is cryptographically valid for THAT key -- it is not the platform's own key.
$foreignKeypair = hinCardRunPy(['keygen-json'], '');
check(is_array($foreignKeypair) && !empty($foreignKeypair['ok']), 'setup: can generate a second, unrelated ML-DSA-87 keypair for the forgery check');
$forged = $loaded;
$forgedSigned = hinCardRunPy(['sign-json'], (string)json_encode(['secret_key_b64' => $foreignKeypair['secret_key_b64'], 'message' => $forged['canonical']]));
$forged['package']['signature']['public_key_b64'] = $foreignKeypair['public_key_b64'];
$forged['package']['signature']['signature_b64'] = $forgedSigned['signature_b64'];
check(!hinCardVerifySignature($forged), 'forgery: a card validly signed by a DIFFERENT keypair is still rejected');

check(hinCardActivate('not-a-real-id')['ok'] === false, 'activate: an unknown id is refused, never throws');
check(hinCardActivate(str_repeat('0', 24))['ok'] === false, 'activate: a well-formed but unknown id is refused');

// API glue: sign-card validates input and returns the public fields; activate-card drives the same path.
[$status, $payload] = hinCardHandle(['method' => 'POST', 'route' => 'sign-card', 'headers' => [], 'body' => json_encode(['mrn' => 5, 'Ymrn' => 0.5, 'steps' => 10, 'status' => 'entrenando'])], fn() => true);
check($status === 200 && !empty($payload['ok']) && preg_match('/^[a-f0-9]{24}$/', $payload['id']) === 1, 'api sign-card: valid request signs and returns an id');
[$status2, $payload2] = hinCardHandle(['method' => 'GET', 'route' => 'activate-card', 'headers' => [], 'id' => $payload['id']], fn() => true);
check($status2 === 200 && ($payload2['status'] ?? null) === 'active' && ($payload2['network']['mrn'] ?? null) === 5, 'api activate-card: scanning the returned id activates the same card');

[$badStatus] = hinCardHandle(['method' => 'POST', 'route' => 'sign-card', 'headers' => [], 'body' => json_encode(['mrn' => 99, 'Ymrn' => 1, 'steps' => 1, 'status' => 'activo'])], fn() => true);
check($badStatus === 400, 'api sign-card: mrn outside 3..13 is rejected');
[$badStatus2] = hinCardHandle(['method' => 'POST', 'route' => 'sign-card', 'headers' => [], 'body' => json_encode(['mrn' => 5, 'Ymrn' => 1, 'steps' => 1, 'status' => 'yo-controlo-esto'])], fn() => true);
check($badStatus2 === 400, 'api sign-card: an unknown status value is rejected');
[$notFoundStatus] = hinCardHandle(['method' => 'GET', 'route' => 'activate-card', 'headers' => [], 'id' => str_repeat('a', 24)], fn() => true);
check($notFoundStatus === 404, 'api activate-card: an unknown (but well-formed) id returns 404');
[$rateLimited] = hinCardHandle(['method' => 'POST', 'route' => 'sign-card', 'headers' => [], 'body' => '{}'], fn() => false);
check($rateLimited === 429, 'api sign-card: exceeding the rate limit is refused before touching crypto');

echo $failed === 0 ? "\nALL PASSED\n" : "\n$failed FAILED\n";
exit($failed === 0 ? 0 : 1);
