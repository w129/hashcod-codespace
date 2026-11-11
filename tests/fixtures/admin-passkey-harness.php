<?php
/**
 * Test harness: the real passkey functions of admin-passkey-lib.php behind a JSON stdin/stdout call, so a browser test can hand
 * them what a real authenticator produced. {op: register-options | register | challenge | assert | list, purpose?, bind?, ...}.
 */
require_once __DIR__ . '/../../admin-device.php';
$in = json_decode((string)stream_get_contents(STDIN), true) ?: [];
$ip = '38.196.115.7';
$f = static fn(string $k): string => is_string($in[$k] ?? null) ? adminBase64UrlDecode($in[$k]) : '';
$ids = array_map(fn($r) => $r['id'], adminPasskeyAll());
switch ($in['op'] ?? '') {
    case 'register-options': $out = ['ok' => true, 'excludeCredentials' => $ids, 'user' => ['id' => adminBase64UrlEncode('admin'), 'name' => 'admin', 'displayName' => 'Admin'], 'rp' => ['id' => adminPasskeyRpId(), 'name' => 'Test']] + adminPasskeyChallenge('register', $ip); break;
    case 'register': $reason = adminPasskeyRegister((string)($in['token'] ?? ''), $f('clientDataJSON'), $f('attestationObject'), (string)($in['label'] ?? ''), $ip); $out = ['ok' => $reason === '', 'reason' => $reason, 'dual' => true, 'reenter' => false]; break;
    case 'challenge': $purpose = (string)($in['purpose'] ?? 'entry'); $out = ['ok' => true, 'required' => true, 'allowCredentials' => $ids] + adminPasskeyChallenge($purpose, $ip, is_array($in['bind'] ?? null) ? $in['bind'] : []); break;
    case 'assert': $out = adminPasskeyAssert((string)($in['purpose'] ?? 'entry'), (string)($in['token'] ?? ''), (string)($in['id'] ?? ''), $f('clientDataJSON'), $f('authenticatorData'), $f('signature'), $ip); break;
    case 'list': $out = ['ok' => true, 'passkeys' => array_map(fn($r) => ['id' => $r['id'], 'label' => $r['label'], 'signCount' => (int)$r['sign_count']], adminPasskeyAll())]; break;
    default: $out = ['ok' => false, 'reason' => 'op'];
}
echo json_encode($out);
