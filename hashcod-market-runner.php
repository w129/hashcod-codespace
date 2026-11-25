<?php
declare(strict_types=1);

/** Unix socket is inaccessible from the browser and no external runner configuration is needed. */
function hashcodMarketRunnerKey(array $instrument, string $recipe): string {
    return hash('sha256', $instrument['provider'] . "\0" . ($instrument['runnerMode'] ?? 'live') . "\0" . $recipe);
}

function hashcodMarketRunnerCall(string $route, array $body): array {
    $ch = curl_init('http://localhost/' . $route);
    curl_setopt_array($ch, [
        CURLOPT_UNIX_SOCKET_PATH=>'/opt/hashcod-market-jail/run/runner.sock',
        CURLOPT_POST=>true, CURLOPT_RETURNTRANSFER=>true,
        CURLOPT_CONNECTTIMEOUT=>1, CURLOPT_TIMEOUT=>8,
        CURLOPT_HTTPHEADER=>['Content-Type: application/json'],
        CURLOPT_POSTFIELDS=>json_encode($body, JSON_THROW_ON_ERROR | JSON_UNESCAPED_UNICODE),
    ]);
    $raw = curl_exec($ch);
    $status = curl_getinfo($ch, CURLINFO_RESPONSE_CODE);
    curl_close($ch);
    $result = is_string($raw) ? json_decode($raw, true) : null;
    if ($status === 404 && is_array($result)) return $result;
    if ($status === 422 && is_array($result)) throw new HashcodMarketInputError((string)($result['error'] ?? 'Algoritmo no válido.'), 422);
    if ($status !== 200 || !is_array($result)) throw new HashcodMarketInputError('El ejecutor interno no está disponible. El algoritmo puede guardarse y reintentarse.', 503);
    return $result;
}

function hashcodMarketRunnerStart(array $instrument, string $recipe, bool $restart = false): array {
    // resume: el último cierre guardado, para que el algoritmo continúe desde ahí tras un reinicio (MARKET_LAST_CLOSE).
    return hashcodMarketRunnerCall('start', ['symbol'=>$instrument['symbol'], 'key'=>hashcodMarketRunnerKey($instrument, $recipe), 'source'=>$recipe,
        'mode'=>$instrument['runnerMode'] ?? 'live', 'restart'=>$restart, 'resume'=>hashcodMarketLastClose($instrument)]);
}

function hashcodMarketRunnerStatus(array $instrument, bool $restore = true): array {
    if (!isset($instrument['recipe']) || ($instrument['recipeMode'] ?? '') !== 'runner') return ['state'=>'not_started'];
    $result = hashcodMarketRunnerCall('status', ['symbol'=>$instrument['symbol'], 'key'=>hashcodMarketRunnerKey($instrument, $instrument['recipe'])]);
    if ($restore && ($result['state'] ?? '') === 'not_started') return hashcodMarketRunnerStart($instrument, $instrument['recipe']);
    return $result;
}

function hashcodMarketRunnerTick(array $instrument, mixed $tick): array {
    $state = hashcodMarketRunnerStatus($instrument);
    if (($state['state'] ?? '') !== 'running') throw new HashcodMarketInputError('El algoritmo no está ejecutándose todavía.', 409);
    return hashcodMarketRunnerCall('tick', ['symbol'=>$instrument['symbol'], 'key'=>hashcodMarketRunnerKey($instrument, $instrument['recipe']), 'tick'=>$tick]);
}
