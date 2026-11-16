<?php
declare(strict_types=1);

require_once __DIR__ . '/constancia-hsc-ownership.php';

const CONSTANCIA_HSC_UNIT = 1000000;
const CONSTANCIA_HSC_MAX_UNITS = 999999999999999;

/** Keys are fixed by the caller. Both engines store canonical events as text. */
function constanciaHscCoinField(PDO $pdo, string $key): string {
    return constanciaIsPg($pdo) ? "(entry_json::jsonb ->> '$key')" : "json_extract(entry_json, '$.$key')";
}

function constanciaHscBalance(PDO $pdo, string $address): array {
    $event = constanciaHscCoinField($pdo, 'event');
    $from = constanciaHscCoinField($pdo, 'from');
    $to = constanciaHscCoinField($pdo, 'to');
    $units = constanciaHscCoinField($pdo, 'units');
    $st = $pdo->prepare("SELECT
        COALESCE(SUM(CASE WHEN $to = ? THEN CAST($units AS BIGINT) ELSE -CAST($units AS BIGINT) END), 0) AS units,
        MAX(CASE WHEN $from = ? THEN seq ELSE NULL END) AS last_out
        FROM ledger WHERE $event IN ('hsc-coin-minted','hsc-coin-paid') AND ($to = ? OR $from = ?)");
    $st->execute([$address, $address, $address, $address]);
    $row = $st->fetch(PDO::FETCH_ASSOC);
    $previous = str_repeat('0', 64);
    if ($row['last_out'] !== null) {
        $st = $pdo->prepare('SELECT entry_hash FROM ledger WHERE seq = ?');
        $st->execute([$row['last_out']]);
        $previous = (string)$st->fetchColumn();
    }
    return ['address' => $address, 'units' => (string)$row['units'], 'previous' => $previous];
}

function constanciaHscCoinMint(PDO $pdo, string $number): array {
    $st = $pdo->prepare('SELECT status, ledger_hash FROM constancias WHERE number = ?');
    $st->execute([$number]);
    $record = $st->fetch(PDO::FETCH_ASSOC);
    if (!$record) throw new InvalidArgumentException('Constancia no encontrada.', 404);
    if ($record['status'] !== 'vigente') throw new InvalidArgumentException('La constancia debe estar vigente.', 409);
    $owner = constanciaHscOwner($pdo, $number);
    if (!$owner) throw new InvalidArgumentException('Asigna primero la billetera titular del PSOT.', 409);
    $type = constanciaHscCoinField($pdo, 'event');
    $asset = constanciaHscCoinField($pdo, 'number');
    $st = $pdo->prepare("SELECT 1 FROM ledger WHERE $type = 'hsc-coin-minted' AND $asset = ? LIMIT 1");
    $st->execute([$number]);
    if ($st->fetchColumn()) throw new InvalidArgumentException('Este PSOT ya emitió 1 HSC.', 409);
    return ['event' => 'hsc-coin-minted', 'number' => $number, 'to' => $owner['address'],
        'issuanceHash' => $record['ledger_hash'], 'ownershipHash' => $owner['hash'], 'units' => CONSTANCIA_HSC_UNIT];
}

function constanciaHscCoinPayment(PDO $pdo, array $body, string $network): array {
    $from = $body['from'] ?? null;
    $to = $body['to'] ?? null;
    $units = $body['units'] ?? null;
    if (!constanciaHscAddress($from) || !constanciaHscAddress($to) || $from === $to
        || !is_string($units) || !preg_match('/\A[1-9][0-9]{0,14}\z/', $units)) {
        throw new InvalidArgumentException('Indica dos billeteras distintas y un importe válido.', 422);
    }
    $public = $body['publicKey'] ?? null;
    $signature = $body['signature'] ?? null;
    $previous = $body['previous'] ?? null;
    if (!is_string($previous) || !preg_match('/\A[a-f0-9]{64}\z/', $previous)
        || !is_string($public) || strlen($public) !== 44 || !is_string($signature) || strlen($signature) !== 88) {
        throw new InvalidArgumentException('Firma de pago inválida.', 422);
    }
    $key = base64_decode($public, true);
    $sig = base64_decode($signature, true);
    $message = implode("\n", ['hashcod-hsc-payment-v1', $network, $from, $to, $units, $previous]);
    if ($key === false || strlen($key) !== 32 || base64_encode($key) !== $public
        || $sig === false || strlen($sig) !== 64 || base64_encode($sig) !== $signature
        || !hash_equals($from, 'hsc1-' . hash('sha256', $key)) || !sodium_crypto_sign_verify_detached($sig, $message, $key)) {
        throw new InvalidArgumentException('La firma debe pertenecer a la billetera emisora.', 422);
    }
    $balance = constanciaHscBalance($pdo, $from);
    if (!hash_equals($balance['previous'], $previous)) throw new InvalidArgumentException('El saldo cambió. Consulta la billetera y firma otra vez.', 409);
    if ((int)$balance['units'] < (int)$units) throw new InvalidArgumentException('Saldo insuficiente.', 409);
    if ((int)constanciaHscBalance($pdo, $to)['units'] > CONSTANCIA_HSC_MAX_UNITS - (int)$units) {
        throw new InvalidArgumentException('La billetera receptora alcanzó el límite de saldo.', 409);
    }
    return ['event' => 'hsc-coin-paid', 'from' => $from, 'to' => $to, 'units' => (int)$units,
        'previousPayment' => $previous, 'publicKey' => $public, 'signature' => $signature];
}

function constanciaHscCoinCommit(PDO $pdo, array $body): array {
    $action = $body['action'] ?? null;
    $number = $body['number'] ?? null;
    if ($action !== 'pay' && ($action !== 'mint' || !is_string($number) || !preg_match('/\AHC-\d{4}-\d{6}\z/', $number))) {
        throw new InvalidArgumentException('Indica una operación y un número PSOT válidos.', 422);
    }
    require_once __DIR__ . '/constancia-hsc-consensus.php';
    $config = constanciaHscConsensusConfig();
    if ($config === null && array_key_exists('votes', $body)) {
        throw new InvalidArgumentException('El conjunto de validadores cambió.', 409);
    }
    $network = constanciaIssuerDid();
    constanciaBegin($pdo);
    try {
        $event = $action === 'mint' ? constanciaHscCoinMint($pdo, $number) : constanciaHscCoinPayment($pdo, $body, $network);
        if ($action === 'mint' && (int)constanciaHscBalance($pdo, $event['to'])['units'] > CONSTANCIA_HSC_MAX_UNITS - CONSTANCIA_HSC_UNIT) {
            throw new InvalidArgumentException('La billetera receptora alcanzó el límite de saldo.', 409);
        }
        $event['network'] = $network;
        if ($config !== null) {
            $proposal = constanciaHscConsensusProposal($pdo, $event, $config);
            if (!array_key_exists('votes', $body)) {
                require_once __DIR__ . '/constancia-hsc-network.php';
                $snapshot = constanciaHscNetworkSnapshot($pdo, $proposal, $event);
                $pdo->exec('ROLLBACK');
                return ['proposal' => $snapshot, 'threshold' => $config['threshold'], 'set' => $config['set']];
            }
            $event['consensus'] = constanciaHscConsensusVotes($proposal, $config, $body['votes']);
        }
        $event['at'] = gmdate('Y-m-d\TH:i:s\Z');
        $hash = constanciaLedgerAppend($pdo, $event);
        $pdo->exec('COMMIT');
        return ['hash' => $hash, 'event' => $event];
    } catch (Throwable $error) {
        $pdo->exec('ROLLBACK');
        throw $error;
    }
}
