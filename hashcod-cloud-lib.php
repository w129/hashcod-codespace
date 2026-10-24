<?php
declare(strict_types=1);
require_once __DIR__ . '/hashcod-cloud-s3.php';
require_once __DIR__ . '/platform-period-lib.php';

/**
 * Hashcod Cloud: upload any file type, store it under the visitor's own signed identity (the same
 * platform-period token every other per-account feature this session uses — platform-visits-lib.php,
 * platform-raas-lib.php), and never delete it — there is no delete endpoint anywhere in this file or
 * its API. The bucket itself (hashcod-cloud-s3.php) is the only source of truth for what exists: no
 * separate index to go stale or get wiped on a redeploy, since filename/size/type ride in the S3 key
 * and object metadata, and listing always asks the bucket directly.
 *
 * Free to open and browse for everyone; only hcloudCanUpload() (real, paid Hashcod Pro) can add files —
 * once stored, a file stays retrievable by its owner even if their subscription later lapses.
 */

function hcloudOwnerId(): ?string {
    $token = (string)(platformPeriodData()['token'] ?? '');
    return $token !== '' ? hash('sha256', $token) : null;
}

function hcloudCanUpload(): bool { return platformPeriodActive() && platformProActive(); }

function hcloudPrefix(string $ownerId): string { return 'users/' . $ownerId . '/'; }

/** Object key: users/{owner}/{unix-ms}-{random}-{sanitized filename}. The visible filename rides in the key itself. */
function hcloudBuildKey(string $ownerId, string $filename): string {
    $safe = preg_replace('/[^\w.\-]+/u', '_', $filename);
    $safe = trim((string)$safe, '._') ?: 'archivo';
    if (strlen($safe) > 180) $safe = substr($safe, 0, 180);
    $stamp = (string)(int)(microtime(true) * 1000);
    $rand = bin2hex(random_bytes(6));
    return hcloudPrefix($ownerId) . $stamp . '-' . $rand . '-' . $safe;
}

/** Recovers the original filename from an object key (reverses hcloudBuildKey's naming). */
function hcloudKeyFilename(string $key): string {
    $base = basename($key);
    $parts = explode('-', $base, 3);
    return $parts[2] ?? $base;
}

/** @return array{key:string,filename:string,size:int,lastModified:string}[] every object this owner has stored, newest first. */
function hcloudListOwned(array $cfg, string $ownerId): array {
    $items = hcloudList($cfg, hcloudPrefix($ownerId));
    $out = [];
    foreach ($items as $it) {
        $out[] = ['key' => $it['key'], 'filename' => hcloudKeyFilename($it['key']), 'size' => $it['size'], 'lastModified' => $it['lastModified']];
    }
    usort($out, fn($a, $b) => strcmp($b['lastModified'], $a['lastModified']));
    return $out;
}

/** True only if $key belongs to $ownerId's own prefix — the one authorization check every read/download needs. */
function hcloudOwnsKey(string $ownerId, string $key): bool {
    $prefix = hcloudPrefix($ownerId);
    return strncmp($key, $prefix, strlen($prefix)) === 0 && strpos($key, '..') === false;
}
