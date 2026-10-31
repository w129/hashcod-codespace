<?php
declare(strict_types=1);
/**
 * Platform-generated file codes (Files / File vault uploads).
 *
 * The uploader no longer invents the code that protects a file: the platform issues one, and every code
 * it ever issues is different. A code looks like `HC-7KQ4M-P2XRT-9HCVA`: 15 characters from an
 * unambiguous alphabet (no 0/O/1/I/L), ~74 bits of randomness from random_int().
 *
 * "Never repeated" is enforced, not just likely: each issued code is recorded in a registry under an
 * HMAC of the code (the code itself is never stored), with an atomic create-if-absent. A collision —
 * astronomically unlikely — simply draws again. Upload routes then *consume* the code: it must have been
 * issued by this platform and not yet bound to another file; the first upload binds it to that file id
 * (re-sending the same file id is allowed, so a retried upload still works), any other file is refused.
 *
 * Registry: shared state (Redis, cross-instance) with a 10-year TTL when configured, else local marker
 * files created with fopen('x') (atomic on one instance) under data_storage/security/file-codes/.
 */
require_once __DIR__ . '/shared-state.php';
require_once __DIR__ . '/mldsa-access.php';   // one secret for the code registry and uploader contacts, whatever loaded first

const HFC_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
const HFC_GROUPS = 3;
const HFC_GROUP_LEN = 5;
const HFC_TTL = 315360000;               // 10 years: as good as "forever" for a file code
const HFC_ISSUE_TTL = 172800;            // an issued-but-unused code may be bound within 48 h

function hfcSecret(): string {
    if (function_exists('mldsaAccessSecret')) return mldsaAccessSecret();
    if (function_exists('authPepper')) return authPepper();
    $env = getenv('L8_AUTH_PEPPER');
    return is_string($env) && strlen($env) >= 32 ? $env : hash('sha256', __FILE__ . php_uname('n'));
}

function hfcKey(string $code): string {
    return hash_hmac('sha256', 'hashcod-file-code-v1|' . $code, hfcSecret());
}

function hfcDir(string $kind): string {
    $dir = __DIR__ . '/data_storage/security/file-codes/' . $kind;
    if (!is_dir($dir)) @mkdir($dir, 0700, true);
    return $dir;
}

/** Canonical form, or '' if this is not a platform code. Accepts lowercase, spaces and missing dashes. */
function hfcNormalize(string $raw): string {
    $chars = strtoupper(preg_replace('/[^A-Za-z0-9]/', '', $raw) ?? '');
    if (!str_starts_with($chars, 'HC')) return '';
    $body = substr($chars, 2);
    if (strlen($body) !== HFC_GROUPS * HFC_GROUP_LEN || strspn($body, HFC_ALPHABET) !== strlen($body)) return '';
    return 'HC-' . implode('-', str_split($body, HFC_GROUP_LEN));
}

function hfcDraw(): string {
    $max = strlen(HFC_ALPHABET) - 1;
    $body = '';
    for ($i = 0; $i < HFC_GROUPS * HFC_GROUP_LEN; $i++) $body .= HFC_ALPHABET[random_int(0, $max)];
    return 'HC-' . implode('-', str_split($body, HFC_GROUP_LEN));
}

/** Atomic create-if-absent in the registry. true = created now, false = already there, null = no storage. */
function hfcCreate(string $kind, string $key, string $value, int $ttl): ?bool {
    if (sharedStateConfigured()) {
        $claimed = sharedStateClaim('hfc-' . $kind, $key, $ttl);
        if ($claimed !== null) {
            if ($claimed) sharedStateSetEx('hfc-' . $kind . '-value', $key, $value, $ttl);
            return $claimed;
        }
    }
    $file = hfcDir($kind) . '/' . $key;
    $fh = @fopen($file, 'x');
    if ($fh === false) return is_file($file) ? false : null;
    fwrite($fh, $value);
    fclose($fh);
    return true;
}

function hfcRead(string $kind, string $key): ?string {
    if (sharedStateConfigured()) {
        $v = sharedStateGet('hfc-' . $kind . '-value', $key);
        if ($v !== null) return $v;
        if (sharedStateGet('claim:hfc-' . $kind, $key) !== null) return '';
    }
    $file = hfcDir($kind) . '/' . $key;
    return is_file($file) ? (string)@file_get_contents($file) : null;
}

/** Issues a brand-new code that this platform has never issued before. Returns '' if storage is down. */
function hfcIssue(): string {
    for ($attempt = 0; $attempt < 8; $attempt++) {
        $code = hfcDraw();
        $created = hfcCreate('issued', hfcKey($code), (string)time(), HFC_TTL);
        if ($created === true) return $code;
        if ($created === null) return '';
    }
    return '';
}

/**
 * Binds an issued code to the file being uploaded. Returns 'ok' (bound now, or already bound to this same
 * file id — a retry), 'not_issued' (not a code this platform generated, or older than HFC_ISSUE_TTL and
 * never used), 'taken' (already protects another file) or 'storage'.
 */
function hfcConsume(string $code, string $fileId): string {
    $result = hfcBind($code, $fileId);
    // The uploader's contact details (asked in the upload dialog, admin-only) follow the code to its file.
    if ($result === 'ok' && ($normalized = hfcNormalize($code)) !== '') hucAttach(hfcKey($normalized), $fileId);
    return $result;
}

function hfcBind(string $code, string $fileId): string {
    $code = hfcNormalize($code);
    if ($code === '' || $fileId === '') return 'not_issued';
    $key = hfcKey($code);
    $issuedAt = hfcRead('issued', $key);
    if ($issuedAt === null) return 'not_issued';
    $bound = hfcRead('used', $key);
    if ($bound !== null) return hash_equals($bound, $fileId) ? 'ok' : 'taken';
    if ($issuedAt !== '' && (int)$issuedAt < time() - HFC_ISSUE_TTL) return 'not_issued';
    $created = hfcCreate('used', $key, $fileId, HFC_TTL);
    if ($created === null) return 'storage';
    if ($created === false) return hash_equals((string)hfcRead('used', $key), $fileId) ? 'ok' : 'taken';
    return 'ok';
}

/** The message an upload route answers when hfcConsume() refuses. */
function hfcRefusal(string $result): string {
    return match ($result) {
        'taken' => 'Ese código ya protege otro archivo. Cada archivo recibe un código nuevo generado por la plataforma.',
        'storage' => 'No se pudo registrar el código del archivo. Intenta de nuevo.',
        default => 'Usa el código que genera la plataforma para este archivo.',
    };
}

require_once __DIR__ . '/hashcod-uploader-contact-lib.php';
