<?php
declare(strict_types=1);
require_once __DIR__ . '/shared-state.php';

// "Se accedió a tu cuenta desde otra ventana": a lightweight, per-account "last login at" marker, written
// on every successful sign-in (platform-auth-api.php) and read by every open, signed-in window (polled
// from PlatformPeriod.jsx). A window remembers (in its own sessionStorage, never shared across windows
// or tabs) the newest login time it has already seen for this account; when a poll reports one newer
// than that, a different window just signed in, and the alert shows once.
//
// Independent of the optional admin-key-gated hashcod_logins history (admin-sessions-lib.php): this
// needs no Supabase admin call at all, so it works whether or not that service key is configured.
const SESSION_ALERT_TTL = 30 * 86400;

function sessionAlertDir(): string {
    $dir = __DIR__ . '/data_storage/platform-session-alert';
    if (!is_dir($dir)) @mkdir($dir, 0700, true);
    @chmod($dir, 0700);
    return $dir;
}
function sessionAlertFile(string $uid): string { return sessionAlertDir() . '/' . $uid . '.txt'; }

/** Records "this account just signed in, right now" — called right after a login succeeds. */
function sessionAlertNote(string $uid): void {
    $now = (string)time();
    if (sharedStateConfigured() && sharedStateSetEx('session-alert', $uid, $now, SESSION_ALERT_TTL) === true) return;
    @file_put_contents(sessionAlertFile($uid), $now, LOCK_EX);
}

/** @return int|null the most recent login time on file for this account, or null if none is recorded. */
function sessionAlertLatest(string $uid): ?int {
    if (sharedStateConfigured()) {
        $v = sharedStateGet('session-alert', $uid);
        if (is_string($v) && is_numeric($v)) return (int)$v;
    }
    $raw = @file_get_contents(sessionAlertFile($uid));
    return is_string($raw) && is_numeric($raw) ? (int)$raw : null;
}
