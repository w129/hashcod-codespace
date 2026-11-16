<?php
declare(strict_types=1);
// Real ML-DSA-87 regression: run with pqcrypto available on python3 PATH.
$dir = sys_get_temp_dir() . '/hashcod-sentinel-' . bin2hex(random_bytes(6));
define('HASHCOD_SENTINEL_TEST_DIR', $dir);
require_once dirname(__DIR__, 2) . '/rotating-sentinel-lib.php';
function checkSentinel(bool $ok, string $name): void {
    if (!$ok) throw new RuntimeException('FAIL ' . $name);
    echo "PASS $name\n";
}
try {
    $generated = hinCardRunPy(['keygen-json'], '');
    checkSentinel(is_array($generated) && !empty($generated['ok']), 'real ML-DSA-87 key generation');
    putenv('L8_ROTATING_SENTINEL_MLDSA87_KEYPAIR_JSON=' . json_encode([
        'public_key_b64' => $generated['public_key_b64'],
        'secret_key_b64' => $generated['secret_key_b64'],
    ]));
    checkSentinel(rotatingSentinelPulse(0, 2000000000), 'first backend signature');
    checkSentinel(!rotatingSentinelPulse(1, 2000000001), 'global duplicate slot suppressed');
    checkSentinel(rotatingSentinelPulse(1, 2000000002), 'changed phrase gets a new signature');
    $state = json_decode((string)file_get_contents($dir . '/events.json'), true);
    checkSentinel(count($state['events']) === 2, 'only two persisted signatures');
    checkSentinel($state['events'][1]['signature']['bytes'] === 4627, 'ML-DSA-87 signature is 4627 bytes');
    checkSentinel(rotatingSentinelVerifyRecord($state['events'][0])
        && rotatingSentinelVerifyRecord($state['events'][1]), 'real signatures verify');
    checkSentinel($state['events'][1]['message']['previous_hash']
        === $state['events'][0]['record_sha256'], 'hash-chain continuity');
    $state['events'][1]['message']['index'] = 5;
    checkSentinel(!rotatingSentinelVerifyRecord($state['events'][1]), 'tampered record rejected');
    checkSentinel(!rotatingSentinelPulse(1, 2000000000), 'older slot rejected');
    $beforeFailure = (string)file_get_contents($dir . '/events.json');
    putenv('HASHCOD_SENTINEL_TEST_FAIL_WRITE=1');
    try {
        rotatingSentinelPulse(2, 2000000004);
        throw new RuntimeException('failed-write test unexpectedly persisted');
    } catch (RuntimeException $expected) {
        checkSentinel($expected->getMessage() === 'sentinel_test_injected_failure', 'failed write injected before atomic replace');
    } finally {
        putenv('HASHCOD_SENTINEL_TEST_FAIL_WRITE');
    }
    checkSentinel(hash_equals($beforeFailure, (string)file_get_contents($dir . '/events.json')),
        'failed write preserved previous audit ledger');
    checkSentinel(rotatingSentinelPulse(2, 2000000004), 'recovered from failed atomic write');
    $afterRecovery = json_decode((string)file_get_contents($dir . '/events.json'), true);
    checkSentinel(count($afterRecovery['events']) === 3
        && rotatingSentinelVerifyRecord($afterRecovery['events'][2]), 'recovered ledger verifies correctly');
    try { rotatingSentinelPulse(12, 2000000004); throw new RuntimeException('out-of-range index accepted'); }
    catch (InvalidArgumentException $expected) { echo "PASS invalid index rejected\n"; }
    $js = file_get_contents(dirname(__DIR__, 2) . '/components/react-bits-rotating-text.js');
    checkSentinel(str_contains($js, '/api/rotating-sentinel/pulse')
        && !str_contains($js, 'signature_b64'), 'browser sends only a pulse, no signature');
    $html = file_get_contents(dirname(__DIR__, 2) . '/mldsa-access.php');
    foreach (rotatingSentinelTexts() as $word) {
        checkSentinel(str_contains($html, $word), 'source headline includes ' . $word);
    }
    echo "PASS rotating sentinel security regression\n";
} finally {
    foreach (glob($dir . '/*') ?: [] as $file) @unlink($file);
    @unlink($dir . '/.ledger.lock');
    @rmdir($dir);
    putenv('L8_ROTATING_SENTINEL_MLDSA87_KEYPAIR_JSON');
}
