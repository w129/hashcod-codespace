<?php
declare(strict_types=1);

require_once __DIR__ . '/constancia-hsc-coin.php';

function constanciaHscNetworkEvent(array $entry, string $id): array {
    $event = ['id' => $id, 'to' => $entry['to'], 'units' => $entry['units']];
    if (isset($entry['consensus'])) $event['consensus'] = $entry['consensus'];
    if ($entry['event'] === 'hsc-coin-minted') {
        $event += ['type' => 'mint', 'mint' => hash('sha256', "hsc-mint-v1\n" . $entry['number'] . "\n" . $entry['issuanceHash'])];
    } else {
        $event += ['type' => 'pay', 'from' => $entry['from'], 'previous' => $entry['previousPayment'],
            'signature' => $entry['signature'], 'publicKey' => $entry['publicKey']];
    }
    return $event;
}

/** A scoped, signed replica of the coin journal. Private PSOT records stay on the issuer. */
function constanciaHscNetworkSnapshot(PDO $pdo, ?array $proposal = null, ?array $candidate = null): array {
    if (!($pair = constanciaIssuerKeypair())) throw new RuntimeException('Missing issuer signing key');
    $type = constanciaHscCoinField($pdo, 'event');
    $query = $pdo->query("SELECT entry_hash, entry_json FROM ledger
        WHERE $type IN ('hsc-coin-minted','hsc-coin-paid') ORDER BY seq ASC LIMIT 20001");
    $events = [];
    foreach ($query as $row) {
        if (count($events) >= 20000) throw new OverflowException('Snapshot size limit');
        $entry = json_decode($row['entry_json'], true, 32, JSON_THROW_ON_ERROR);
        $events[] = constanciaHscNetworkEvent($entry, $row['entry_hash']);
    }
    if ($proposal !== null) {
        if (count($events) >= 20000) throw new OverflowException('Snapshot size limit');
        $events[] = constanciaHscNetworkEvent($candidate, $proposal['candidate']);
    }
    $payload = constanciaJcs(['format' => 'hashcod-hsc-snapshot-v1', 'network' => constanciaIssuerDid(),
        'keyId' => constanciaKeyId(), 'events' => $events] + ($proposal !== null ? ['proposal' => $proposal] : []));
    $secret = sodium_crypto_sign_secretkey($pair);
    try {
        $signature = sodium_crypto_sign_detached("hashcod-hsc-snapshot-v1\n" . $payload, $secret);
    } finally {
        sodium_memzero($secret);
    }
    $public = hex2bin('302a300506032b6570032100') . sodium_crypto_sign_publickey($pair);
    $pem = "-----BEGIN PUBLIC KEY-----
" . base64_encode($public) . "
-----END PUBLIC KEY-----
";
    return ['payload' => base64_encode($payload), 'signature' => base64_encode($signature), 'issuerPublicKeyPem' => $pem];
}

function constanciaHscReplicaAuthorized(): bool {
    $expected = constanciaEnv('HASHCOD_HSC_REPLICA_TOKEN_SHA256');
    $header = (string)($_SERVER['HTTP_AUTHORIZATION'] ?? '');
    return preg_match('/\A[a-f0-9]{64}\z/', $expected) === 1
        && preg_match('/\ABearer ([A-Za-z0-9_-]{43,128})\z/', $header, $parts) === 1
        && hash_equals($expected, hash('sha256', $parts[1]));
}

function constanciaHscNetworkSendSnapshot(): void {
    try {
        $snapshot = constanciaHscNetworkSnapshot(constanciaDb());
    } catch (OverflowException $error) {
        constanciaJson(['ok' => false, 'error' => 'La réplica alcanzó el límite de exportación.'], 503);
        return;
    }
    header('Content-Disposition: attachment; filename="hsc-snapshot.json"');
    constanciaJson($snapshot);
}
