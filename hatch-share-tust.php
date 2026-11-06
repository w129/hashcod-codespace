<?php
declare(strict_types=1);

const HATCH_TUST_MAX_FILES = 58;
const HATCH_TUST_MAX_CODE_BYTES = 80000;

function hatchTustTextValid(mixed $value, int $maxBytes, bool $allowEmpty = true): bool {
    return is_string($value) && ($allowEmpty || $value !== '') && strlen($value) <= $maxBytes
        && preg_match('//u', $value) === 1 && preg_match('/[\x00-\x1f\x7f]/', $value) === 0;
}

/** Return only the selected, bounded source snapshots; never coerce malformed fields. */
function hatchShareTustFiles(mixed $incoming): ?array {
    if (!is_array($incoming) || !array_is_list($incoming) || count($incoming) < 1 || count($incoming) > HATCH_TUST_MAX_FILES) return null;
    $files = []; $seen = []; $totalBytes = 0;
    foreach ($incoming as $file) {
        if (!is_array($file) || array_diff(array_keys($file), ['id', 'filename', 'label', 'lang', 'code']) !== []) return null;
        if (!hatchTustTextValid($file['id'] ?? null, 40, false) || preg_match('/^[a-zA-Z0-9][a-zA-Z0-9_-]*$/D', $file['id']) !== 1) return null;
        if (isset($seen['id:' . $file['id']])) return null;
        if (!hatchTustTextValid($file['filename'] ?? null, 120, false)
            || preg_match('~[\\\\/]~', $file['filename']) === 1 || in_array($file['filename'], ['.', '..'], true)) return null;
        if (!hatchTustTextValid($file['label'] ?? null, 80) || !hatchTustTextValid($file['lang'] ?? null, 40)) return null;
        if (!is_string($file['code'] ?? null) || preg_match('//u', $file['code']) !== 1) return null;
        $totalBytes += strlen($file['code']);
        if ($totalBytes > HATCH_TUST_MAX_CODE_BYTES) return null;
        $seen['id:' . $file['id']] = true;
        $files[] = ['id' => $file['id'], 'filename' => $file['filename'], 'label' => $file['label'], 'lang' => $file['lang'], 'code' => $file['code']];
    }
    return $files;
}

/** Normalize server metadata as well, so direct storage callers cannot persist an unbounded stack. */
function hatchShareTustPayload(array $payload): ?array {
    if (($payload['kind'] ?? null) !== 'tust' || ($payload['version'] ?? null) !== 1) return null;
    $files = hatchShareTustFiles($payload['files'] ?? null);
    if ($files === null || !hatchTustTextValid($payload['label'] ?? null, 80, false)) return null;
    if (!hatchTustTextValid($payload['createdAt'] ?? null, 40)) return null;
    $owner = $payload['ownerUid'] ?? null;
    if ($owner !== null && (!is_string($owner) || preg_match('/^[a-f0-9]{64}$/D', $owner) !== 1)) return null;
    return ['version' => 1, 'kind' => 'tust', 'files' => $files, 'label' => $payload['label'], 'ownerUid' => $owner, 'createdAt' => $payload['createdAt']];
}
