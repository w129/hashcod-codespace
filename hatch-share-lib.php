<?php
declare(strict_types=1);
require_once __DIR__ . '/shared-state.php';
require_once __DIR__ . '/hatch-share-tust.php';

// Hatch Command "share a tablet": a Hashcod Pro account names a code pane and gets a public link
// (https://<host>/<slug>) that shows a snapshot of that code to anyone who opens it, no account needed.
// Slugs are first-come-first-served and never overwritten. Same Redis-or-file durability pattern as
// platform-raas-lib.php: Redis when configured (REDIS_URL), a local JSON file otherwise.

const HATCH_SHARE_TTL = 63072000; // ~2 years; Redis SET requires a TTL, so this is the share's lifetime
const HATCH_SHARE_MAX_CODE_BYTES = 80000;
const HATCH_SHARE_MAX_FILENAME = 120;
const HATCH_SHARE_MAX_LABEL = 80;
const HATCH_SHARE_RESERVED_SLUGS = ['review-scientific-article'];

function hatchShareSlugValid(string $slug): bool {
    return (bool)preg_match('/^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$/', $slug);
}

function hatchShareDir(): string {
    $dir = __DIR__ . '/data_storage/hatch-share';
    if (!is_dir($dir)) @mkdir($dir, 0700, true);
    @chmod($dir, 0700);
    return $dir;
}
function hatchShareFile(string $slug): string { return hatchShareDir() . '/' . $slug . '.json'; }

/**
 * @param array $payload {code, oldCode, lang, filename, label, ownerUid, createdAt}
 * @return 'created'|'taken'|'invalid'|'error'
 */
function hatchShareCreate(string $slug, array $payload): string {
    if (!hatchShareSlugValid($slug)) return 'invalid';
    if (in_array($slug, HATCH_SHARE_RESERVED_SLUGS, true)) return 'taken';
    if (array_key_exists('files', $payload) || ($payload['kind'] ?? null) === 'tust') {
        $payload = hatchShareTustPayload($payload);
        if ($payload === null) return 'invalid';
    } else {
        $code = (string)($payload['code'] ?? '');
        if ($code === '' || strlen($code) > HATCH_SHARE_MAX_CODE_BYTES) return 'invalid';
        if (strlen((string)($payload['oldCode'] ?? '')) > HATCH_SHARE_MAX_CODE_BYTES) return 'invalid';
        if (strlen((string)($payload['filename'] ?? '')) > HATCH_SHARE_MAX_FILENAME) return 'invalid';
        if (strlen((string)($payload['label'] ?? '')) > HATCH_SHARE_MAX_LABEL) return 'invalid';
    }

    $json = json_encode($payload, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
    if ($json === false) return 'error';

    if (sharedStateConfigured()) {
        $claimed = sharedStateClaim('hatch-share-slug', $slug, HATCH_SHARE_TTL);
        if ($claimed === true) {
            $stored = sharedStateSetEx('hatch-share-data', $slug, $json, HATCH_SHARE_TTL);
            if ($stored === true) return 'created';
            sharedStateDel('hatch-share-slug', $slug); // data write failed: free the slug rather than leave it stuck
            return 'error';
        }
        if ($claimed === false) return 'taken';
        // A configured cloud store must remain authoritative: a local fallback cannot be read
        // by hatchShareGet (or by the other replica) while Redis is configured.
        return 'error';
    }

    $fh = @fopen(hatchShareFile($slug), 'x');
    if ($fh === false) return is_file(hatchShareFile($slug)) ? 'taken' : 'error';
    $complete = false;
    try {
        $complete = fwrite($fh, $json) === strlen($json) && fflush($fh);
        return $complete ? 'created' : 'error';
    } finally {
        fclose($fh);
        if (!$complete) @unlink(hatchShareFile($slug));
    }
}

function hatchShareGet(string $slug): ?array {
    if (!hatchShareSlugValid($slug)) return null;
    if (sharedStateConfigured()) {
        $raw = sharedStateGet('hatch-share-data', $slug);
        if ($raw !== null) {
            $data = json_decode($raw, true);
            return is_array($data) ? $data : null;
        }
        return null;
    }
    $raw = @file_get_contents(hatchShareFile($slug));
    if (!is_string($raw) || $raw === '') return null;
    $data = json_decode($raw, true);
    return is_array($data) ? $data : null;
}
