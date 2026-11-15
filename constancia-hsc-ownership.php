<?php
declare(strict_types=1);

function constanciaHscAddress($value): bool {
    return is_string($value) && preg_match('/\Ahsc1-[a-f0-9]{64}\z/', $value) === 1;
}

/** One ledger is authoritative for both issuance and wallet ownership. */
function constanciaHscOwner(PDO $pdo, string $number): ?array {
    $field = static fn(string $key): string => constanciaIsPg($pdo)
        ? "(entry_json::jsonb ->> '$key')" : "json_extract(entry_json, '$.$key')";
    $event = $field('event');
    $asset = $field('number');
    $st = $pdo->prepare("SELECT seq, prev_hash, entry_hash, entry_json FROM ledger
        WHERE $event IN ('hsc-assigned', 'hsc-transferred') AND $asset = ? ORDER BY seq DESC LIMIT 1");
    $st->execute([$number]);
    $row = $st->fetch(PDO::FETCH_ASSOC);
    if (!$row) return null;

    $entry = json_decode($row['entry_json'], true);
    if (!is_array($entry) || !constanciaHscAddress($entry['to'] ?? null)
        || !hash_equals($row['entry_hash'], constanciaLedgerHash($row['prev_hash'], $entry))) {
        throw new RuntimeException('Invalid HSC ownership event');
    }
    return ['address' => $entry['to'], 'hash' => $row['entry_hash'], 'previousHash' => $row['prev_hash'],
        'sequence' => (int)$row['seq'], 'event' => $entry, 'canonicalEvent' => $row['entry_json']];
}

function constanciaHscTransferMessage(string $network, string $number, string $previous, string $from, string $to): string {
    return implode("\n", ['hashcod-hsc-transfer-v1', $network, $number, $previous, $from, $to]);
}

function constanciaHscTransferAuthorized(array $body, array $event): bool {
    $public = $body['publicKey'] ?? null;
    $signature = $body['signature'] ?? null;
    if (!is_string($public) || strlen($public) !== 44 || !is_string($signature) || strlen($signature) !== 88) return false;
    $key = base64_decode($public, true);
    $sig = base64_decode($signature, true);
    if ($key === false || strlen($key) !== 32 || $sig === false || strlen($sig) !== 64
        || base64_encode($key) !== $public || base64_encode($sig) !== $signature
        || !hash_equals($event['from'], 'hsc1-' . hash('sha256', $key))) return false;
    return sodium_crypto_sign_verify_detached($sig, constanciaHscTransferMessage(
        $event['network'], $event['number'], $event['previousOwnership'], $event['from'], $event['to']
    ), $key);
}

function constanciaHscCommitOwnership(PDO $pdo, string $number, array $body): array {
    $action = $body['action'] ?? null;
    $to = $body['to'] ?? null;
    if (!in_array($action, ['assign', 'transfer'], true) || !constanciaHscAddress($to)) {
        throw new InvalidArgumentException('Indica una dirección HSC válida.', 422);
    }

    constanciaBegin($pdo);
    try {
        $st = $pdo->prepare('SELECT status, ledger_hash FROM constancias WHERE number = ?');
        $st->execute([$number]);
        $record = $st->fetch(PDO::FETCH_ASSOC);
        if (!$record) throw new InvalidArgumentException('Constancia no encontrada.', 404);
        if ($record['status'] !== 'vigente') throw new InvalidArgumentException('La constancia debe estar vigente.', 409);

        $current = constanciaHscOwner($pdo, $number);
        $event = ['event' => 'hsc-assigned', 'number' => $number, 'network' => constanciaIssuerDid(),
            'issuanceHash' => $record['ledger_hash'], 'to' => $to, 'at' => gmdate('Y-m-d\TH:i:s\Z')];
        if ($action === 'assign') {
            if ($current !== null) throw new InvalidArgumentException('Este HSC ya tiene una billetera asignada.', 409);
        } else {
            if ($current === null || ($body['previousOwnership'] ?? null) !== $current['hash']) {
                throw new InvalidArgumentException('La titularidad cambió. Consulta el HSC y vuelve a firmar.', 409);
            }
            if ($to === $current['address']) throw new InvalidArgumentException('Elige una billetera distinta.', 422);
            $event['event'] = 'hsc-transferred';
            $event['from'] = $current['address'];
            $event['previousOwnership'] = $current['hash'];
            if (!constanciaHscTransferAuthorized($body, $event)) {
                throw new InvalidArgumentException('La firma debe ser de la billetera titular.', 422);
            }
            $event['publicKey'] = $body['publicKey'];
            $event['signature'] = $body['signature'];
        }
        constanciaLedgerAppend($pdo, $event);
        $ownership = constanciaHscOwner($pdo, $number);
        if ($ownership === null) throw new RuntimeException('Missing appended ownership event');
        $pdo->exec('COMMIT');
        return $ownership;
    } catch (Throwable $error) {
        $pdo->exec('ROLLBACK');
        throw $error;
    }
}
