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
    return array_values(array_filter(array_map('trim', explode(',', $raw)), fn($u) => str_starts_with($u, 'https://')));   // HTTPS only, also in tests
}

function constanciaOtsSchema(PDO $pdo): void {
    static $done = [];
    if (isset($done[spl_object_id($pdo)])) return;
    $pdo->exec('CREATE TABLE IF NOT EXISTS ots_proofs (number TEXT PRIMARY KEY, sha256 TEXT NOT NULL, proof_b64 TEXT NOT NULL, calendars TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT \'pending\', created_at BIGINT NOT NULL, updated_at BIGINT NOT NULL)');
    try { $pdo->exec('ALTER TABLE ots_proofs ADD COLUMN bitcoin_height BIGINT'); } catch (Throwable) { /* already there */ }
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
        curl_setopt_array($ch, [CURLOPT_POST => true, CURLOPT_POSTFIELDS => $digest, CURLOPT_RETURNTRANSFER => true, CURLOPT_FOLLOWLOCATION => false, CURLOPT_PROTOCOLS => CURLPROTO_HTTPS,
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
    $st = $pdo->prepare('SELECT number, sha256, proof_b64, calendars, status, bitcoin_height, created_at, updated_at FROM ots_proofs WHERE number = ?');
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

/* ---------- upgrade: parse the proof, ask the calendars for the Bitcoin attestation, merge ---------- */
// Format as in python-opentimestamps (core/timestamp.py, op.py, notary.py): a node is a list of items, every item
// but the last prefixed by 0xff; an item is either 0x00 + attestation (8-byte tag + varbytes payload) or an op
// (0xf0 append / 0xf1 prepend with varbytes argument; 0x08 sha256, 0x02 sha1, 0x03 ripemd160) followed by its node.

const CONSTANCIA_OTS_PENDING = "\x83\xdf\xe3\x0d\x2e\xf9\x0c\x8e";
const CONSTANCIA_OTS_BITCOIN = "\x05\x88\x96\x0d\x73\xd7\x19\x01";

final class ConstanciaOtsReader {
    public int $pos = 0;
    public function __construct(public string $b) {}
    public function byte(): string { if ($this->pos >= strlen($this->b)) throw new RuntimeException('ots: truncated'); return $this->b[$this->pos++]; }
    public function bytes(int $n): string { if ($n < 0 || $this->pos + $n > strlen($this->b)) throw new RuntimeException('ots: truncated'); $s = substr($this->b, $this->pos, $n); $this->pos += $n; return $s; }
    public function varuint(): int { $v = 0; $shift = 0; do { $c = ord($this->byte()); $v |= ($c & 0x7f) << $shift; $shift += 7; if ($shift > 56) throw new RuntimeException('ots: varuint'); } while ($c & 0x80); return $v; }
    public function varbytes(int $max = 8192): string { $n = $this->varuint(); if ($n > $max) throw new RuntimeException('ots: too long'); return $this->bytes($n); }
}

function constanciaOtsVaruint(int $v): string { $s = ''; do { $c = $v & 0x7f; $v >>= 7; $s .= chr($c | ($v ? 0x80 : 0)); } while ($v); return $s; }
function constanciaOtsVarbytes(string $b): string { return constanciaOtsVaruint(strlen($b)) . $b; }

function constanciaOtsApply(string $tag, ?string $arg, string $msg): ?string {
    return match ($tag) {
        "\xf0" => $msg . $arg, "\xf1" => $arg . $msg,
        "\x08" => hash('sha256', $msg, true), "\x02" => hash('sha1', $msg, true), "\x03" => hash('ripemd160', $msg, true),
        "\xf2" => strrev($msg), "\xf3" => bin2hex($msg),
        default => null,   // e.g. keccak256: not computable here, the branch is kept as is
    };
}

/** Parses one node. $msg is the message the node commits to (null below an op we cannot compute). */
function constanciaOtsParse(ConstanciaOtsReader $r, ?string $msg, int $depth = 0): array {
    if ($depth > 256) throw new RuntimeException('ots: too deep');
    $node = ['msg' => $msg, 'atts' => [], 'ops' => []];
    $item = function (string $tag) use ($r, $msg, $depth, &$node) {
        if ($tag === "\x00") { $t = $r->bytes(8); $node['atts'][] = [$t, $r->varbytes()]; return; }
        $arg = in_array($tag, ["\xf0", "\xf1"], true) ? $r->varbytes(4096) : null;
        if ($arg === null && !in_array($tag, ["\x08", "\x02", "\x03", "\xf2", "\xf3", "\x67"], true)) throw new RuntimeException('ots: unknown op');
        $node['ops'][] = [$tag, $arg, constanciaOtsParse($r, $msg === null ? null : constanciaOtsApply($tag, $arg, $msg), $depth + 1)];
    };
    $tag = $r->byte();
    while ($tag === "\xff") { $item($r->byte()); $tag = $r->byte(); }
    $item($tag);
    return $node;
}

function constanciaOtsSerialize(array $node): string {
    $items = [];
    foreach ($node['atts'] as [$t, $p]) $items[] = "\x00" . $t . constanciaOtsVarbytes($p);
    foreach ($node['ops'] as [$tag, $arg, $child]) $items[] = $tag . ($arg === null ? '' : constanciaOtsVarbytes($arg)) . constanciaOtsSerialize($child);
    $out = ''; $last = count($items) - 1;
    foreach ($items as $i => $s) $out .= ($i < $last ? "\xff" : '') . $s;
    return $out;
}

function constanciaOtsBitcoinHeights(array $node): array {
    $h = [];
    foreach ($node['atts'] as [$t, $p]) if ($t === CONSTANCIA_OTS_BITCOIN) { $r = new ConstanciaOtsReader($p); $h[] = $r->varuint(); }
    foreach ($node['ops'] as [, , $child]) $h = array_merge($h, constanciaOtsBitcoinHeights($child));
    return $h;
}

/** Only calendars we stamp with (or configured ones) are ever contacted: the URI inside a proof is not trusted. */
function constanciaOtsTrustedCalendar(string $uri): bool {
    $allowed = array_merge(CONSTANCIA_OTS_DEFAULT_CALENDARS, constanciaOtsCalendars());
    return in_array(rtrim($uri, '/'), array_map(fn($u) => rtrim($u, '/'), $allowed), true);
}

/** Walks the tree; for each pending attestation asks its calendar for the upgraded timestamp and merges it. */
function constanciaOtsUpgradeNode(array &$node, callable $fetch, int &$merged): void {
    foreach ($node['atts'] as [$t, $p]) {
        if ($t !== CONSTANCIA_OTS_PENDING || $node['msg'] === null) continue;
        $uri = (new ConstanciaOtsReader($p))->varbytes(1000);
        if (!constanciaOtsTrustedCalendar($uri)) continue;
        $answer = $fetch(rtrim($uri, '/') . '/timestamp/' . bin2hex($node['msg']));
        if (!is_string($answer) || $answer === '') continue;
        try { $upgrade = constanciaOtsParse(new ConstanciaOtsReader($answer), $node['msg']); } catch (Throwable) { continue; }
        if (!constanciaOtsBitcoinHeights($upgrade)) continue;   // only merge what actually completes the proof
        foreach ($upgrade['atts'] as $a) if (!in_array($a, $node['atts'], true)) $node['atts'][] = $a;
        foreach ($upgrade['ops'] as $o) $node['ops'][] = $o;
        $merged++;
    }
    foreach ($node['ops'] as $i => $op) constanciaOtsUpgradeNode($node['ops'][$i][2], $fetch, $merged);
}

function constanciaOtsHttpGet(string $url): ?string {
    $ch = curl_init($url);
    curl_setopt_array($ch, [CURLOPT_RETURNTRANSFER => true, CURLOPT_FOLLOWLOCATION => false, CURLOPT_PROTOCOLS => CURLPROTO_HTTPS, CURLOPT_CONNECTTIMEOUT => 5, CURLOPT_TIMEOUT => 15,
        CURLOPT_HTTPHEADER => ['Accept: application/vnd.opentimestamps.v1', 'User-Agent: Hashcod-Constancias/1']]);
    $body = curl_exec($ch); $code = (int)curl_getinfo($ch, CURLINFO_RESPONSE_CODE);
    curl_close($ch);
    return $code === 200 && is_string($body) && strlen($body) < 20000 ? $body : null;   // 404 = not in a block yet
}

/** Upgrades one stored proof. Returns the Bitcoin block height once complete, null while still pending. */
function constanciaOtsUpgrade(PDO $pdo, string $number, ?callable $fetch = null): ?int {
    $proof = constanciaOtsProof($pdo, $number);
    if (!$proof) return null;
    if ($proof['status'] === 'complete' && $proof['bitcoin_height'] !== null) return (int)$proof['bitcoin_height'];
    $bin = $proof['proof'];
    $head = strlen(CONSTANCIA_OTS_MAGIC) + 2;   // magic, version, file-hash op (sha256)
    if (!str_starts_with($bin, CONSTANCIA_OTS_MAGIC . "\x01\x08")) return null;
    $digest = substr($bin, $head, 32);
    $root = constanciaOtsParse(new ConstanciaOtsReader(substr($bin, $head + 32)), $digest);
    $merged = 0;
    constanciaOtsUpgradeNode($root, $fetch ?? 'constanciaOtsHttpGet', $merged);
    $heights = constanciaOtsBitcoinHeights($root);
    if (!$heights) return null;
    $height = min($heights);
    $pdo->prepare("UPDATE ots_proofs SET proof_b64 = ?, status = 'complete', bitcoin_height = ?, updated_at = ? WHERE number = ?")
        ->execute([base64_encode(substr($bin, 0, $head + 32) . constanciaOtsSerialize($root)), $height, time(), $number]);
    return $height;
}

/** Proofs still pending whose last check is older than $minAge seconds (the oldest first). */
function constanciaOtsPendingDue(PDO $pdo, int $minAge = 3600, int $limit = 200): array {
    constanciaOtsSchema($pdo);
    $st = $pdo->prepare("SELECT number FROM ots_proofs WHERE status = 'pending' AND updated_at <= ? ORDER BY updated_at LIMIT " . max(1, min(500, $limit)));
    $st->execute([time() - $minAge]);
    return $st->fetchAll(PDO::FETCH_COLUMN);
}

/** Checks the given pending proofs after the response (bumping updated_at first so concurrent views do not repeat it). */
function constanciaOtsUpgradeLater(array $numbers): void {
    if (!$numbers) return;
    $pdo = constanciaDb();
    $bump = $pdo->prepare("UPDATE ots_proofs SET updated_at = ? WHERE number = ? AND status = 'pending'");
    foreach ($numbers as $n) $bump->execute([time(), $n]);
    $run = function () use ($numbers) {
        foreach ($numbers as $n) { try { constanciaOtsUpgrade(constanciaDb(), $n); } catch (Throwable $e) { error_log('constancia ots upgrade: ' . $e->getMessage()); } }
    };
    if (PHP_SAPI === 'cli') { $run(); return; }
    if (!function_exists('hashcodAfter')) require_once __DIR__ . '/backend-runtime.php';
    hashcodAfter($run);
}
