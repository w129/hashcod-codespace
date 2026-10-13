<?php
/**
 * Per-user state (device usage, access keys, text editor, chat, workspace state, durable objects) in the shared PostgreSQL store.
 *
 * These modules keep their state in Supabase when it is configured and, otherwise, in local files of the instance — which other instances
 * (replicas) cannot see. When the shared store is enabled (shared-kv.php) and Supabase is NOT configured, they use this store instead of the
 * local files, with the same JSON/text content, so every replica reads and writes the same state. With Supabase configured, or with neither
 * configured, nothing changes. If the store is enabled but unreachable, reads return null (absent) and writes return false, and the cause is
 * logged; callers keep their existing behaviour for those results.
 */
require_once __DIR__ . '/shared-kv.php';
if (!function_exists('supabaseConfig')) require_once __DIR__ . '/supabase.php';

function l8usEnabled(): bool {
    static $on = null;
    if ($on !== null) return $on;
    if (!sharedKvEnabled()) return $on = false;
    $cfg = function_exists('supabaseConfig') ? supabaseConfig() : [];
    return $on = empty($cfg['configured']);
}

function l8usGet(string $ns, string $key): ?string {
    try { return sharedKvGet($ns, $key); }
    catch (Throwable $e) { error_log('user-state get ' . $ns . ': ' . $e->getMessage()); return null; }
}

function l8usPut(string $ns, string $key, string $value): bool {
    try { sharedKvPut($ns, $key, $value); return true; }
    catch (Throwable $e) { error_log('user-state put ' . $ns . ': ' . $e->getMessage()); return false; }
}

/** Appends one line to a text value (created if missing), keeping only the last $maxLines lines; atomic across instances. */
function l8usAppendLine(string $ns, string $key, string $line, int $maxLines = 2000): bool {
    $line = rtrim($line, "\r\n");
    try {
        $ok = sharedKvUpdate($ns, $key, function (?string $cur) use ($line, $maxLines) {
            $lines = $cur === null || $cur === '' ? [] : explode("\n", $cur);
            $lines[] = $line;
            return ['write', implode("\n", array_slice($lines, -$maxLines))];
        }, true);
        return $ok;
    } catch (Throwable $e) { error_log('user-state append ' . $ns . ': ' . $e->getMessage()); return false; }
}

/** @return string[] keys of the namespace (at most $limit) */
function l8usKeys(string $ns, int $limit = 5000): array {
    try { return sharedKvList($ns, '', $limit); }
    catch (Throwable $e) { error_log('user-state list ' . $ns . ': ' . $e->getMessage()); return []; }
}

/**
 * Like l8usGet, but a value that only exists in this instance's legacy local file (written before the shared store was enabled) is imported
 * into the store once (first writer wins) and returned, so switching the store on does not make existing data disappear.
 */
function l8usGetOrImport(string $ns, string $key, string $legacyPath): ?string {
    $v = l8usGet($ns, $key);
    if ($v !== null || !is_file($legacyPath) || !is_readable($legacyPath)) return $v;
    $raw = @file_get_contents($legacyPath);
    if (!is_string($raw) || trim($raw) === '') return null;
    try { sharedKvInsertOnce($ns, $key, $raw); } catch (Throwable $e) { error_log('user-state import ' . $ns . ': ' . $e->getMessage()); return $raw; }
    return l8usGet($ns, $key) ?? $raw;
}
