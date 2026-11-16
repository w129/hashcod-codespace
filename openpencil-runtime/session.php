<?php
declare(strict_types=1);

const OPENPENCIL_COOKIE = '__Host-hashcod-openpencil';

function openPencilOrigin(string $name): string
{
    $value = (string)getenv($name);
    return preg_match('~^https://(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$~D', $value) ? $value : '';
}

function openPencilConfigured(): bool
{
    $platform = openPencilOrigin('HASHCOD_OPENPENCIL_PLATFORM_ORIGIN');
    $editor = openPencilOrigin('HASHCOD_OPENPENCIL_EDITOR_ORIGIN');
    return $platform !== '' && $editor !== '' && str_ends_with($editor, '.' . substr($platform, 8))
        && strlen((string)getenv('HASHCOD_OPENPENCIL_SESSION_KEY')) >= 32;
}

function openPencilSignature(string $purpose, string $body): string
{
    return hash_hmac('sha256', $purpose . ':' . $body, (string)getenv('HASHCOD_OPENPENCIL_SESSION_KEY'));
}

function openPencilPass(string $purpose, string $uid, int $expires): string
{
    $body = $expires . '.' . bin2hex($uid);
    return $body . '.' . openPencilSignature($purpose, $body);
}

function openPencilVerifiedUid(string $purpose, string $pass, int $maxLifetime): ?string
{
    if (!openPencilConfigured()
        || !preg_match('/^(\d{10})\.([a-f0-9]{2,160})\.([a-f0-9]{64})$/D', $pass, $parts)
        || strlen($parts[2]) % 2 !== 0
        || (int)$parts[1] < time() || (int)$parts[1] > time() + $maxLifetime
        || !hash_equals(openPencilSignature($purpose, $parts[1] . '.' . $parts[2]), $parts[3])) {
        return null;
    }
    return hex2bin($parts[2]);
}
