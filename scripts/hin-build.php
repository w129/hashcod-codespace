<?php
// Builds a HIN network package:   php scripts/hin-build.php <mrn 3-13> <Ymrn 0.1-2> [sessions=1500] [seed=1] [outdir=packages/hin]
// With sessions > 0 the network is trained on the SYNTHETIC world of scripts/neural-sim.php (invented sessions, never real data) and the package
// says so. Use sessions = 0 for an untrained network. Evaluation numbers are on a separate synthetic test set.
if (PHP_SAPI !== 'cli') { http_response_code(404); exit; }
require __DIR__ . '/../hin-lib.php';
$n = (int)($argv[1] ?? 0); $y = (float)($argv[2] ?? 0); $sessions = max(0, (int)($argv[3] ?? 1500)); $seed = (int)($argv[4] ?? 1); $out = $argv[5] ?? __DIR__ . '/../packages/hin';
if (!hinRangesOk($n, round($y, 2))) { fwrite(STDERR, "uso: php scripts/hin-build.php <mrn " . HIN_MIN_N . "-" . HIN_MAX_N . "> <Ymrn " . HIN_MIN_Y . "-" . HIN_MAX_Y . "> [sesiones] [semilla] [carpeta]\n"); exit(2); }
$y = round($y, 2); $pkg = hinPackage($n, $y); $topo = hinPrepare($pkg['topology']); $inputs = $pkg['inputs']; $state = hinDefaultState($n, count($topo['regions']));

mt_srand($seed); $u = fn() => mt_rand() / mt_getrandmax();
$world = function () use ($u) { $dep = $u() < 0.25 ? $u() * 30 : 60 + $u() * 600; $err = (int)($u() ** 2 * 40); $lat = (int)($u() * 4000); $acc = (int)($u() * 800); $run = (int)($u() * 20);
    $risk = 2.2 * exp(-$dep / 60) + 0.06 * $err + 0.00035 * $lat - 0.0008 * $acc - 0.04 * $run - 0.4; $yy = $u() < 1 / (1 + exp($risk)) ? 1.0 : 0.0;
    return [['errores' => $err, 'latencia_ms' => $lat, 'acciones' => $acc, 'ejecuciones' => $run, 'minutos_desde_deploy' => $dep, 'periodo_activo' => true, 'pushes_24h' => 3, 'periodo_dias' => [10, 20, 30, 60][mt_rand(0, 3)]], $yy]; };
$test = []; for ($i = 0; $i < 600; $i++) { [$raw, $yy] = $world(); $test[] = [hinFeatures($inputs, $raw), $yy]; }
$score = function (array $st) use ($test, $topo) {
    $ps = []; $ys = []; $loss = 0.0; foreach ($test as [$x, $yy]) { $p = min(1 - 1e-9, max(1e-9, hinForward($st, $x, $topo)['p'])); $ps[] = $p; $ys[] = $yy; $loss -= $yy * log($p) + (1 - $yy) * log(1 - $p); }
    $pos = $neg = []; foreach ($ps as $i => $p) { if ($ys[$i] > 0.5) $pos[] = $p; else $neg[] = $p; } $w = 0.0; foreach ($pos as $a) foreach ($neg as $b) $w += $a > $b ? 1 : ($a == $b ? 0.5 : 0);
    return [$loss / count($test), $w / max(1, count($pos) * count($neg))];
};
[$l0, $a0] = $score($state);
for ($i = 0; $i < $sessions; $i++) { [$raw, $yy] = $world(); hinStep($state, hinFeatures($inputs, $raw), $yy, $topo, $y); }
[$l1, $a1] = $score($state);
$training = $sessions > 0 ? ['source' => 'sintético: sesiones inventadas de scripts/neural-sim.php, no datos reales', 'sessions' => $sessions, 'seed' => $seed,
    'eval_synthetic' => ['test_sessions' => count($test), 'loss_before' => round($l0, 4), 'loss_after' => round($l1, 4), 'auc_before' => round($a0, 3), 'auc_after' => round($a1, 3)]] : ['source' => 'sin entrenar'];
$pkg = hinPackage($n, $y, $state, $training); $problem = hinValidate($pkg);
if ($problem !== null) { fwrite(STDERR, "paquete no válido: $problem\n"); exit(1); }
if (!is_dir($out)) mkdir($out, 0775, true);
$file = rtrim($out, '/') . '/' . $pkg['file'] . '.hin.json'; file_put_contents($file, json_encode($pkg, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_PRETTY_PRINT) . "\n");
printf("%s  (%s)\n  nodos %d · aristas %d · regiones %d · parámetros %d (%d útiles)\n  aprende x%s · expresa ±%s\n", $pkg['name'], $pkg['band'], $n, $pkg['capacity']['edges'], $pkg['capacity']['regions'], $pkg['capacity']['params_total'], $pkg['capacity']['params_used'], hinNumber($y), hinNumber(hinClip($y)));
if ($sessions > 0) printf("  entrenada con %d sesiones SINTÉTICAS: pérdida de prueba %.3f -> %.3f · AUC %.3f -> %.3f\n", $sessions, $l0, $l1, $a0, $a1);
echo "  archivo: $file (sin firmar)\n";
