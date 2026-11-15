<?php
declare(strict_types=1);

/** One native HSC per PSOT. Its proof is the original issuance event. */
function constanciaHscRecord(PDO $pdo, array $row): ?array {
    if (($row['visibility'] ?? null) !== 'public') return null;
    $number = (string)$row['number'];
    $hash = (string)$row['ledger_hash'];
    if (!preg_match('/^HC-\d{4}-\d{6}$/D', $number) || !constanciaIsHex($hash, 64)) return null;

    $st = $pdo->prepare('SELECT seq, entry_json, prev_hash, entry_hash FROM ledger WHERE entry_hash = ? LIMIT 1');
    $st->execute([$hash]);
    $issued = $st->fetch(PDO::FETCH_ASSOC);
    if (!$issued) return null;

    $entry = json_decode($issued['entry_json'], true);
    if (!is_array($entry) || ($entry['event'] ?? null) !== 'issued'
        || ($entry['number'] ?? null) !== $number || ($entry['fingerprint'] ?? null) !== $row['fingerprint']
        || !hash_equals($hash, constanciaLedgerHash($issued['prev_hash'], $entry))) return null;

    return [
        'schema' => 'hashcod-hsc-v1',
        'symbol' => 'HSC',
        'id' => $number,
        'status' => $row['status'],
        'issuer' => constanciaIssuerDid(),
        'assetSha512' => $row['digest'],
        'credentialSha512' => $row['fingerprint'],
        'issuedAt' => $entry['genTime'],
        'issuance' => [
            'sequence' => (int)$issued['seq'],
            'previousHash' => $issued['prev_hash'],
            'entryHash' => $issued['entry_hash'],
            'canonicalEvent' => constanciaJcs($entry),
        ],
        'links' => [
            'record' => '/api/constancia/public/hsc/' . $number,
            'verify' => constanciaVerifyUrl($number),
            'credential' => '/api/constancia/public/' . $number . '.jsonld',
            'ledgerHead' => '/api/constancia/ledger-head',
        ],
    ];
}
