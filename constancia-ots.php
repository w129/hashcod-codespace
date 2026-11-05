<?php
declare(strict_types=1);
/**
 * OpenTimestamps anchoring: every constancia's signed credential (the exact JSON-LD bytes) is timestamped on the
 * public OpenTimestamps calendars, which commit it into a Bitcoin transaction within hours. Only a SHA-256 leaves
 * the server. The resulting .ots proof verifies with the standard client:
 *     ots verify HC-YYYY-NNNNNN.credential.jsonld.ots      (next to HC-YYYY-NNNNNN.credential.jsonld)
 * Calendars: HASHCOD_OTS_CALENDARS (comma-separated https URLs, "off" disables). Under the CLI nothing is sent unless
 * that variable is set explicitly (tests use a local calendar; scripts/constancia-ots-stamp.php sets the defaults).
 */
require_once __DIR__ . '/constancia-lib.php';

const CONSTANCIA_OTS_DEFAULT_CALENDARS = ['https://alice.btc.calendar.opentimestamps.org', 'https://bob.btc.calendar.opentimestamps.org'];
const CONSTANCIA_OTS_MAGIC = "\x00OpenTimestamps\x00\x00Proof\x00\xbf\x89\xe2\xe8\x84\xe8\x92\x94";

function constanciaOtsCalendars(): array {
    $raw = trim((string)getenv('HASHCOD_OTS_CALENDARS'));
    if ($raw === 'off') return [];
    if ($raw === '') return PHP_SAPI === 'cli' ? [] : CONSTANCIA_OTS_DEFAULT_CALENDARS;
    $test = getenv('APP_ENV') === 'test';
    return array_values(array_filter(array_map('trim', explode(',', $raw)), fn($u) => str_starts_with($u, 'https://') || ($test && str_starts_with($u, 'http://127.0.0.1:'))));
}

function constanciaOtsSchema(PDO $pdo): void {
    static $done = [];
    if (isset($done[spl_object_id($pdo)])) return;
    $pdo->exec('CREATE TABLE IF NOT EXISTS ots_proofs (number TEXT PRIMARY KEY, sha256 TEXT NOT NULL, proof_b64 TEXT NOT NULL, calendars TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT \'pending\', created_at BIGINT NOT NULL, updated_at BIGINT NOT NULL)');
    $done[spl_object_id($pdo)] = true;
}

/** The exact bytes that are timestamped: the signed credential as served by the JSON-LD endpoint. */
function constanciaOtsCredentialBytes(PDO $pdo, string $number): ?string {
    $st = $pdo->prepare('SELECT cod FROM constancias WHERE number = ?');
    $st->execute([$number]);
    $row = constanciaRowOut($pdo, $st->fetch(PDO::FETCH_ASSOC) ?: null);
    $bytes = $row ? (string)((constanciaReadCod((string)$row['cod']) ?? [])['credential.json'] ?? '') : '';
    return $bytes !== '' ? $bytes : null;
}

/** Builds a detached .ots file: magic, version 1, file-hash op SHA-256, digest, then the calendars' timestamps as forks. */
function constanciaOtsBuild(string $sha256Raw, array $calendarTimestamps): string {
    $body = '';
    $last = count($calendarTimestamps) - 1;
    foreach (array_values($calendarTimestamps) as $i => $ts) $body .= ($i < $last ? "\xff" : '') . $ts;
    return CONSTANCIA_OTS_MAGIC . "\x01" . "\x08" . $sha256Raw . $body;
}

/** Submits one constancia to the calendars and stores the proof. Returns the number of calendars that answered. */
function constanciaOtsStamp(PDO $pdo, string $number, ?array $calendars = null): int {
    constanciaOtsSchema($pdo);
    $calendars ??= constanciaOtsCalendars();
    if (!$calendars) return 0;
    $bytes = constanciaOtsCredentialBytes($pdo, $number);
    if ($bytes === null) return 0;
    $digest = hash('sha256', $bytes, true);
    $answers = []; $used = [];
    foreach ($calendars as $cal) {
        $ch = curl_init(rtrim($cal, '/') . '/digest');
        curl_setopt_array($ch, [CURLOPT_POST => true, CURLOPT_POSTFIELDS => $digest, CURLOPT_RETURNTRANSFER => true, CURLOPT_FOLLOWLOCATION => false,
            CURLOPT_CONNECTTIMEOUT => 5, CURLOPT_TIMEOUT => 15, CURLOPT_HTTPHEADER => ['Accept: application/vnd.opentimestamps.v1', 'Content-Type: application/x-www-form-urlencoded', 'User-Agent: Hashcod-Constancias/1']]);
        $resp = curl_exec($ch); $code = (int)curl_getinfo($ch, CURLINFO_RESPONSE_CODE);
        curl_close($ch);
        // A calendar timestamp is small (a few hundred bytes); anything else is not trusted.
        if ($code === 200 && is_string($resp) && strlen($resp) > 8 && strlen($resp) < 10000) { $answers[] = $resp; $used[] = $cal; }
    }
    if (!$answers) return 0;
    $proof = constanciaOtsBuild($digest, $answers);
    $now = time();
    $pdo->prepare('DELETE FROM ots_proofs WHERE number = ?')->execute([$number]);
    $pdo->prepare("INSERT INTO ots_proofs (number, sha256, proof_b64, calendars, status, created_at, updated_at) VALUES (?,?,?,?, 'pending', ?, ?)")
        ->execute([$number, bin2hex($digest), base64_encode($proof), json_encode($used), $now, $now]);
    return count($answers);
}

function constanciaOtsProof(PDO $pdo, string $number): ?array {
    constanciaOtsSchema($pdo);
    $st = $pdo->prepare('SELECT number, sha256, proof_b64, calendars, status, created_at, updated_at FROM ots_proofs WHERE number = ?');
    $st->execute([$number]);
    $row = $st->fetch(PDO::FETCH_ASSOC);
    return $row ? $row + ['proof' => base64_decode((string)$row['proof_b64'], true) ?: ''] : null;
}

/** After the response (inline under the CLI only when calendars are configured explicitly). Never blocks sealing. */
function constanciaOtsLater(string $number): void {
    if (!constanciaOtsCalendars()) return;
    $run = function () use ($number) {
        try { constanciaOtsStamp(constanciaDb(), $number); } catch (Throwable $e) { error_log('constancia ots: ' . $e->getMessage()); }
    };
    if (PHP_SAPI === 'cli') { $run(); return; }
    if (!function_exists('hashcodAfter')) require_once __DIR__ . '/backend-runtime.php';
    hashcodAfter($run);
}

function constanciaOtsSend(array $proof): void {
    header('Content-Type: application/vnd.opentimestamps.v1');
    header('Content-Disposition: attachment; filename="' . $proof['number'] . '.credential.jsonld.ots"');
    header('Content-Length: ' . strlen($proof['proof']));
    header('Access-Control-Allow-Origin: *');
    header('X-Content-Type-Options: nosniff');
    echo $proof['proof'];
}
