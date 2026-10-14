<?php
// Simulación local (no toca datos reales): N sesiones sintéticas + despliegues -> ¿converge la mini red?
//   php scripts/neural-sim.php [sesiones=100] [semilla=1]
// Regla oculta del mundo simulado (la red NO la conoce): una sesión se cae con más probabilidad si empezó cerca de un despliegue (N5 alto),
// si tuvo muchos errores o mucha latencia; la actividad de editor/ejecuciones la protege un poco. Los resultados solo demuestran que el aprendizaje funciona.
if (PHP_SAPI !== 'cli') { http_response_code(404); exit; }
$tmp = sys_get_temp_dir() . '/neural-sim-' . bin2hex(random_bytes(3)); mkdir($tmp, 0700); putenv('L8_NEURAL_DIR=' . $tmp); putenv('HASHCOD_STATE_DATABASE_URL'); putenv('HASHCOD_SEAL_DATABASE_URL');
define('NEURAL_TEST', 1); require __DIR__ . '/../hashcod-neural.php';
$n = max(10, (int)($argv[1] ?? 100)); mt_srand((int)($argv[2] ?? 1)); $u = fn() => mt_rand() / mt_getrandmax(); $t = neuralTopology();
$world = function () use ($u) { $dep = $u() < 0.25 ? $u() * 30 : 60 + $u() * 600; $err = (int)($u() ** 2 * 40); $lat = (int)($u() * 4000); $acc = (int)($u() * 800); $run = (int)($u() * 20);
    $risk = 2.2 * exp(-$dep / 60) + 0.06 * $err + 0.00035 * $lat - 0.0008 * $acc - 0.04 * $run - 0.4; $y = $u() < 1 / (1 + exp($risk)) ? 1.0 : 0.0;
    return [['acciones' => $acc, 'ejecuciones' => $run, 'errores' => $err, 'latencia_ms' => $lat, 'periodo_activo' => true, 'periodo_dias' => [10, 20, 30, 60][mt_rand(0, 3)]], $dep, $y]; };
$ctxFor = fn($dep) => ['pushes_24h' => 3, 'minutos_desde_deploy' => $dep];
$test = []; for ($i = 0; $i < 400; $i++) { [$in, $dep, $y] = $world(); $test[] = [neuralFeatures($in, $ctxFor($dep)), $y]; }
$auc = function (array $ps, array $ys) { $pos = []; $neg = []; foreach ($ps as $i => $p) { if ($ys[$i] > 0.5) $pos[] = $p; else $neg[] = $p; } $w = 0.0; foreach ($pos as $a) foreach ($neg as $b) $w += $a > $b ? 1 : ($a == $b ? 0.5 : 0); return $w / max(1, count($pos) * count($neg)); };
$eval = function (array $st) use ($test, $t, $auc) { $ok = 0; $loss = 0.0; $ps = []; $ys = []; foreach ($test as [$x, $y]) { $p = neuralForward($st, $x, $t)['p']; $ps[] = $p; $ys[] = $y; $ok += ($p >= 0.5) === ($y > 0.5) ? 1 : 0; $pp = min(1 - 1e-9, max(1e-9, $p)); $loss += -($y * log($pp) + (1 - $y) * log(1 - $pp)); } return [$ok / count($test), $loss / count($test), $auc($ps, $ys)]; };
$st = neuralDefaultState(); [$a0, $l0, $c0] = $eval($st); printf("%-9s %-10s %-9s %-6s\n", 'sesiones', 'acierto', 'perdida', 'AUC'); printf("%-9d %-10.3f %-9.3f %-6.3f\n", 0, $a0, $l0, $c0);
for ($i = 1; $i <= $n; $i++) {
    [$in, $dep, $y] = $world(); neuralNoteRepoEvent(time());
    $x = neuralFeatures($in, $ctxFor($dep)); neuralStep($st, $x, $y, $t, neuralLr((int)$st['steps']));
    if ($i % max(1, intdiv($n, 5)) === 0 || $i === $n) { [$a, $l, $c] = $eval($st); printf("%-9d %-10.3f %-9.3f %-6.3f\n", $i, $a, $l, $c); }
}
$base = array_sum(array_map(fn($r) => $r[1], $test)) / count($test); printf("\nlinea base (predecir siempre la clase mayoritaria): acierto %.3f, perdida %.3f, AUC 0.500\n", max($base, 1 - $base), -($base * log($base) + (1 - $base) * log(1 - $base)));
printf("pesos de nodos N0..N8: %s\n", implode(' ', array_map(fn($w) => sprintf('%+.2f', $w), $st['w'])));
printf("pesos de las 8 integrales: %s   sesgo %+.2f\n", implode(' ', array_map(fn($w) => sprintf('%+.2f', $w), $st['v'])), $st['b']);
shell_exec('rm -rf ' . escapeshellarg($tmp));
