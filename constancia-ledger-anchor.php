<?php
/**
 * Public anchoring of the constancia ledger.
 *
 * The append-only ledger proves order only to whoever trusts this server. Here its head (count, last hash) is
 * signed with the issuer key (eddsa-jcs-2022, same proof as the credentials) and time-stamped by independent
 * RFC 3161 authorities. Anyone can then check, WITHOUT this server: (1) the signature against did.json,
 * (2) the TSA token over the head fingerprint, and later (3) that a newer head extends an older one when they hold
 * the ledger rows. The head carries no holder or asset data, only counts and hashes.
 *
 * Anchors are appended after every issuance/revocation (best effort) and by `php scripts/ledger-anchor.php` (cron).
 */
require_once __DIR__ . '/constancia-lib.php';

function constanciaAnchorSchema(PDO $pdo): void {
    if (constanciaIsPg($pdo)) return;   // PostgreSQL: created with the rest of the schema (constancia-db.php)
    $pdo->exec('CREATE TABLE IF NOT EXISTS ledger_anchors (id INTEGER PRIMARY KEY AUTOINCREMENT, ledger_seq INTEGER NOT NULL, head_hash TEXT NOT NULL,
        head_json TEXT NOT NULL, fingerprint TEXT NOT NULL, anchors_json TEXT NOT NULL, tsr_primary BLOB NOT NULL, tsr_external BLOB, created_at INTEGER NOT NULL)');
    $pdo->exec('CREATE TRIGGER IF NOT EXISTS ledger_anchors_no_update BEFORE UPDATE ON ledger_anchors BEGIN SELECT RAISE(ABORT, "anchors are append-only"); END;
        CREATE TRIGGER IF NOT EXISTS ledger_anchors_no_delete BEFORE DELETE ON ledger_anchors BEGIN SELECT RAISE(ABORT, "anchors are append-only"); END;');
    // One anchor per ledger position, even with concurrent writers (skipped, not fatal, if an older database already holds duplicates).
    try { $pdo->exec('CREATE UNIQUE INDEX IF NOT EXISTS ledger_anchors_position ON ledger_anchors (ledger_seq, head_hash)'); }
    catch (Throwable $e) { error_log('constancia anchors: ' . $e->getMessage()); }
}

/** Unsigned head document, or null while the ledger is empty. */
function constanciaLedgerHeadDocument(PDO $pdo): ?array {
    $row = $pdo->query('SELECT seq, entry_hash FROM ledger ORDER BY seq DESC LIMIT 1')->fetch();
    if (!$row) return null;
    return ['@context' => ['https://www.w3.org/ns/credentials/v2'], 'type' => ['HashcodLedgerHead'], 'issuer' => constanciaIssuerDid(),
        'validFrom' => gmdate('Y-m-d\TH:i:s\Z'),
        'ledger' => ['version' => 1, 'count' => (int)$pdo->query('SELECT COUNT(*) FROM ledger')->fetchColumn(), 'seq' => (int)$row['seq'],
            'headHash' => (string)$row['entry_hash'], 'genesis' => str_repeat('0', 64), 'hash' => 'sha256(prev || JCS(entry))']];
}

/**
 * Signs and time-stamps the current head unless that exact ledger position is already anchored.
 * $stamper(url, digestHex) defaults to the real TSA client and is injectable for tests.
 * @return array|null the stored anchor row, or null when the ledger is empty
 */
function constanciaLedgerAnchor(PDO $pdo, ?string $pair = null, ?callable $stamper = null): ?array {
    constanciaAnchorSchema($pdo);
    $doc = constanciaLedgerHeadDocument($pdo);
    if ($doc === null) return null;
    $existing = $pdo->prepare('SELECT * FROM ledger_anchors WHERE ledger_seq = ? AND head_hash = ? ORDER BY id DESC LIMIT 1');
    $existing->execute([$doc['ledger']['seq'], $doc['ledger']['headHash']]);
    if ($found = constanciaRowOut($pdo, $existing->fetch())) return $found;

    $pair = $pair ?? constanciaIssuerKeypair();
    if ($pair === null) throw new RuntimeException('issuer_not_configured');
    $primaryUrl = constanciaTsaUrl();
    if ($primaryUrl === '') throw new RuntimeException('tsa_not_configured');
    $stamper = $stamper ?? 'constanciaTsaStamp';

    $signed = constanciaSignCredential($doc, $pair);
    $fingerprint = constanciaFingerprint($signed);
    $primary = $stamper($primaryUrl, $fingerprint);
    $anchors = [['role' => 'primary', 'protocol' => 'rfc3161', 'url' => $primary['url'], 'tsa' => $primary['tsa'], 'genTime' => $primary['genTime'], 'status' => 'ok']];
    $external = null;
    if (($url2 = constanciaTsa2Url()) !== '') {
        try { $external = $stamper($url2, $fingerprint); $anchors[] = ['role' => 'external', 'protocol' => 'rfc3161', 'url' => $external['url'], 'tsa' => $external['tsa'], 'genTime' => $external['genTime'], 'status' => 'ok']; }
        catch (Throwable $e) { $anchors[] = ['role' => 'external', 'protocol' => 'rfc3161', 'url' => $url2, 'status' => 'failed', 'reason' => $e->getMessage()]; }
    }
    $pdo->prepare('INSERT INTO ledger_anchors (ledger_seq, head_hash, head_json, fingerprint, anchors_json, tsr_primary, tsr_external, created_at) VALUES (?,?,?,?,?,?,?,?) ON CONFLICT DO NOTHING')
        ->execute([$doc['ledger']['seq'], $doc['ledger']['headHash'], constanciaJcs($signed), $fingerprint, constanciaJcs($anchors), constanciaBlobIn($pdo, $primary['reply']), constanciaBlobIn($pdo, $external['reply'] ?? null), time()]);
    $existing->execute([$doc['ledger']['seq'], $doc['ledger']['headHash']]);
    return constanciaRowOut($pdo, $existing->fetch()) ?: null;
}

/** Never throws: issuance and revocation must not fail because an anchor could not be made; the cron catches up. */
function constanciaLedgerAnchorQuietly(PDO $pdo): void {
    try { constanciaLedgerAnchor($pdo); }
    catch (Throwable $e) { error_log('constancia ledger anchor: ' . $e->getMessage()); }
}

/** Anchors after the response is sent (inline under the CLI, e.g. tests and cron), like the certificate mirror. */
function constanciaAnchorLater(): void {
    if (PHP_SAPI !== 'cli') { if (!function_exists('hashcodAfter')) require_once __DIR__ . '/backend-runtime.php'; hashcodAfter(fn() => constanciaLedgerAnchorQuietly(constanciaDb())); return; }
    constanciaLedgerAnchorQuietly(constanciaDb());
}

/** Public JSON for the latest anchor (no private data), or null. */
function constanciaLedgerAnchorPublic(PDO $pdo): ?array {
    constanciaAnchorSchema($pdo);
    $row = constanciaRowOut($pdo, $pdo->query('SELECT * FROM ledger_anchors ORDER BY id DESC LIMIT 1')->fetch());
    if (!$row) return null;
    $out = ['head' => json_decode($row['head_json'], true), 'fingerprint' => $row['fingerprint'], 'fingerprintAlg' => 'sha512(JCS(head))',
        'anchors' => json_decode($row['anchors_json'], true), 'timestampTokens' => ['primary' => base64_encode($row['tsr_primary'])],
        'did' => 'https://' . constanciaDomain() . '/.well-known/did.json', 'anchoredAt' => gmdate('Y-m-d\TH:i:s\Z', (int)$row['created_at'])];
    if ($row['tsr_external'] !== null) $out['timestampTokens']['external'] = base64_encode($row['tsr_external']);
    return $out;
}

/**
 * Offline verification of a published anchor. $did is the did.json document, $caFile the TSA CA bundle (optional).
 * @return array{ok:bool,checks:array<string,bool|string>}
 */
function constanciaLedgerAnchorVerify(array $published, array $did, ?string $caFile = null): array {
    $checks = [];
    $head = is_array($published['head'] ?? null) ? $published['head'] : [];
    $checks['signature'] = constanciaVerifySignature($head, $did)[0];
    $checks['type'] = in_array('HashcodLedgerHead', (array)($head['type'] ?? []), true);
    $fingerprint = $head ? constanciaFingerprint($head) : '';
    $checks['fingerprint'] = $fingerprint !== '' && hash_equals($fingerprint, (string)($published['fingerprint'] ?? ''));
    $tokens = is_array($published['timestampTokens'] ?? null) ? $published['timestampTokens'] : [];
    $anyTsa = false;
    foreach (['primary', 'external'] as $role) {
        if (!isset($tokens[$role])) continue;
        $reply = base64_decode((string)$tokens[$role], true);
        $r = is_string($reply) ? constanciaTsaVerify($reply, $fingerprint, $caFile) : ['ok' => false, 'chain' => false];
        $checks['tsa_' . $role] = $r['ok'] && $r['chain'];
        $checks['tsa_' . $role . '_time'] = (string)($r['genTime'] ?? '');
        $anyTsa = $anyTsa || ($r['ok'] && $r['chain']);
    }
    $checks['timestamped'] = $anyTsa;
    $ok = $checks['signature'] && $checks['type'] && $checks['fingerprint'] && $checks['timestamped'];
    return ['ok' => $ok, 'checks' => $checks];
}

/** True when the ledger rows contain the published head at its position (needs the ledger, e.g. an auditor's copy). */
function constanciaLedgerContainsHead(PDO $pdo, array $head): bool {
    $l = $head['ledger'] ?? [];
    $st = $pdo->prepare('SELECT entry_hash FROM ledger WHERE seq = ?');
    $st->execute([(int)($l['seq'] ?? 0)]);
    $hash = $st->fetchColumn();
    return is_string($hash) && hash_equals($hash, (string)($l['headHash'] ?? '')) && constanciaLedgerCheck($pdo) === null;
}
