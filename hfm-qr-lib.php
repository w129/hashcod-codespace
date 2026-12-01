<?php
declare(strict_types=1);
require_once __DIR__ . '/shared-state.php';
const HFM_QR_TTL = 20;
const HFM_QR_MAX = 262144;
function hfmQrTokenValid(string $token): bool { return preg_match('/^[a-f0-9]{48}$/D', $token) === 1; }
function hfmQrIssue(string $name, string $doc, bool $dark): ?array {
    $token = bin2hex(random_bytes(24));
    $now = (int)floor(microtime(true)*1000);
    $expires = $now + HFM_QR_TTL * 1000;
    $payload = json_encode(['name'=>$name,'doc'=>$doc,'dark'=>$dark,'expiresAt'=>$expires], JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_THROW_ON_ERROR);
    if (sharedStateSetEx('hfm-qr', hash('sha256',$token), $payload, HFM_QR_TTL) !== true) return null;
    return ['token'=>$token,'expiresAt'=>$expires,'serverNow'=>(int)floor(microtime(true)*1000)];
}
function hfmQrRead(string $token): ?array {
    if (!hfmQrTokenValid($token)) return null;
    $raw = sharedStateGet('hfm-qr', hash('sha256',$token));
    $data = is_string($raw) ? json_decode($raw,true) : null;
    if (!is_array($data) || ($data['expiresAt'] ?? 0) <= (int)floor(microtime(true)*1000)) return null;
    return $data;
}
