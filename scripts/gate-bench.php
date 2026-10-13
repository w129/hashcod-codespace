<?php
// Mide el sobrecoste real de la puerta por petición y lo compara con el SLO del archivo de reglas.
// php scripts/gate-bench.php [peticiones=3000]   (usa Redis si hay REDIS_URL; si no, la caché local)
if (PHP_SAPI !== 'cli') { http_response_code(404); exit; }
putenv('L8_ABUSE_GATE=observe'); putenv('L8_ABUSE_GATE_KEY=bench');
require __DIR__ . '/../abuse-gate.php';
$n = max(200, (int)($argv[1] ?? 3000)); $t = [];
$ips = []; for ($i = 0; $i < 60; $i++) $ips[] = '8.' . (10 + intdiv($i, 20)) . '.' . (100 + $i) . '.7';
for ($i = 0; $i < $n; $i++) {
    $ip = $ips[$i % 60]; $t0 = hrtime(true);
    gateEnter($ip, $i % 5 ? '/api/x' : '/', $i % 5 ? 'api' : 'web', 'Mozilla/5.0 bench');
    $t[] = (hrtime(true) - $t0) / 1e6;
}
sort($t); $q = fn(float $p) => $t[(int)floor((count($t) - 1) * $p)];
$slo = (float)(gateRules()['slo']['entry_overhead_p99_ms'] ?? 5);
$res = ['requests' => $n, 'backend' => sharedStateConfigured() ? 'redis' : 'local', 'mean_ms' => round(array_sum($t) / $n, 3), 'p50_ms' => round($q(.5), 3), 'p99_ms' => round($q(.99), 3), 'max_ms' => round(end($t), 3), 'slo_p99_ms' => $slo];
$res['slo_met'] = $res['p99_ms'] <= $slo;
echo json_encode($res, JSON_PRETTY_PRINT) . "\n"; exit($res['slo_met'] ? 0 : 1);
