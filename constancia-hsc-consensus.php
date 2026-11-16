<?php
declare(strict_types=1);

/** A versioned, pinned validator set. A malformed configured set must fail closed. */
function constanciaHscConsensusConfig(): ?array {
    $raw = constanciaEnv('HASHCOD_HSC_VALIDATORS_JSON');
    if ($raw === '') return null;
    $keys = json_decode($raw, true, 8);
    if (!is_array($keys) || !array_is_list($keys) || count($keys) < 3 || count($keys) > 15) {
        throw new RuntimeException('Invalid HSC validator set');
    }
    $public = [];
    foreach ($keys as $key) {
        $binary = is_string($key) && strlen($key) === 44 ? base64_decode($key, true) : false;
        if ($binary === false || strlen($binary) !== 32 || base64_encode($binary) !== $key
            || isset($public[$key])) {
            throw new RuntimeException('Invalid HSC validator key');
        }
        $public[$key] = $binary;
    }
    sort($keys, SORT_STRING);
    $threshold = intdiv(2 * count($keys), 3) + 1;
    return ['keys' => $public, 'threshold' => $threshold,
        'set' => hash('sha256', implode("\n", ['hashcod-hsc-set-v1', (string)$threshold, ...$keys]))];
}

function constanciaHscConsensusProposal(PDO $pdo, array $event, array $config): array {
    $type = constanciaHscCoinField($pdo, 'event');
    $parent = $pdo->query("SELECT entry_hash FROM ledger WHERE $type IN ('hsc-coin-minted','hsc-coin-paid') ORDER BY seq DESC LIMIT 1")->fetchColumn();
    require_once __DIR__ . '/constancia-hsc-network.php';
    $candidate = constanciaHscNetworkEvent($event, '');
    unset($candidate['id']);
    return ['network' => $event['network'], 'set' => $config['set'], 'parent' => $parent ?: str_repeat('0', 64),
        'candidate' => hash('sha256', constanciaJcs($candidate))];
}

function constanciaHscConsensusVotes(array $proposal, array $config, mixed $votes): array {
    if (!is_array($votes) || !array_is_list($votes) || count($votes) > count($config['keys'])) {
        throw new InvalidArgumentException('Votos HSC inválidos.', 422);
    }
    $message = implode("\n", ['hashcod-hsc-consensus-v1', $proposal['network'], $proposal['set'], $proposal['parent'], $proposal['candidate']]);
    $valid = [];
    foreach ($votes as $vote) {
        if (!is_array($vote)) throw new InvalidArgumentException('Voto HSC inválido.', 422);
        $key = $vote['publicKey'] ?? null;
        $text = $vote['signature'] ?? null;
        $signature = is_string($text) && strlen($text) === 88 ? base64_decode($text, true) : false;
        if (!is_string($key) || !isset($config['keys'][$key]) || isset($valid[$key]) || $signature === false
            || strlen($signature) !== 64 || base64_encode($signature) !== $text
            || !sodium_crypto_sign_verify_detached($signature, $message, $config['keys'][$key])) {
            throw new InvalidArgumentException('Un voto HSC es inválido o la propuesta ya cambió.', 409);
        }
        $valid[$key] = $text;
    }
    if (count($valid) < $config['threshold']) throw new InvalidArgumentException('Faltan firmas de validadores HSC.', 409);
    ksort($valid, SORT_STRING);
    $keys = array_keys($config['keys']);
    sort($keys, SORT_STRING);
    return $proposal + ['threshold' => $config['threshold'], 'validators' => $keys, 'votes' => $valid];
}
