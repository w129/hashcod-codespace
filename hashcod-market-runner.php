<?php
declare(strict_types=1);

/** The runner is a separate, administrator-configured service. Never execute uploads on the PHP host. */
function hashcodMarketRunnerStart(string $symbol, mixed $recipe): array {
    if (!is_string($recipe) || trim($recipe) === '') throw new HashcodMarketInputError('El archivo .py está vacío o no es válido.', 422);
    if (!preg_match('/^[A-Z0-9_-]{1,24}$/D', $symbol)) throw new HashcodMarketInputError('El runner admite letras, números, guion y guion bajo en el símbolo.', 422);
    $base = rtrim((string)getenv('HASHCOD_MARKET_RUNNER_URL'), '/');
    $token = (string)getenv('HASHCOD_MARKET_RUNNER_TOKEN');
    if (!preg_match('~^https://[^/?#@]+(?:/[^?#]*)?$~D', $base) || strlen($token) < 32) {
        throw new HashcodMarketInputError('El ejecutor Python aislado no está configurado. Contacta al administrador de infraestructura.', 503);
    }
    $tmp = tempnam(sys_get_temp_dir(), 'hc-market-');
    if ($tmp === false) throw new RuntimeException('market_temp_failed');
    try {
        if (file_put_contents($tmp, $recipe) !== strlen($recipe)) throw new RuntimeException('market_temp_write_failed');
        $ch = curl_init($base . '/admin/indices/' . rawurlencode($symbol) . '/algorithm');
        curl_setopt_array($ch, [
            CURLOPT_POST=>true, CURLOPT_RETURNTRANSFER=>true, CURLOPT_FOLLOWLOCATION=>false,
            CURLOPT_CONNECTTIMEOUT=>5, CURLOPT_TIMEOUT=>60, CURLOPT_PROTOCOLS=>CURLPROTO_HTTPS,
            CURLOPT_HTTPHEADER=>['Authorization: Bearer ' . $token, 'Accept: application/json'],
            CURLOPT_POSTFIELDS=>['file'=>new CURLFile($tmp, 'text/x-python', $symbol . '.py'), 'interval'=>'1', 'tick_ms'=>'100', 'mode'=>'live'],
        ]);
        $raw = curl_exec($ch);
        $status = curl_getinfo($ch, CURLINFO_RESPONSE_CODE);
        curl_close($ch);
        if ($status === 413) throw new HashcodMarketInputError('El ejecutor rechazó el tamaño del archivo. Amplía la capacidad de carga del runner.', 413);
        if ($status === 422) throw new HashcodMarketInputError('El ejecutor rechazó el algoritmo Python o sus parámetros.', 422);
        $result = is_string($raw) ? json_decode($raw, true) : null;
        if ($status !== 202 || !is_array($result) || ($result['symbol'] ?? '') !== $symbol || ($result['mode'] ?? '') !== 'live' || !in_array($result['state'] ?? null, ['starting','running'], true)) {
            throw new HashcodMarketInputError('No se pudo iniciar el ejecutor Python aislado.', 502);
        }
        return ['state'=>$result['state'], 'runId'=>$result['run_id'] ?? null];
    } finally { @unlink($tmp); }
}
