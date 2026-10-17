<?php
// HIN (hin-lib.php): name, topology for every size 3..13, the maths against the production net, Y (learn + express), validation of foreign packages.
$root = dirname(__DIR__, 2); $count = 0;
function check($ok, string $name): void { global $count; if (!$ok) throw new RuntimeException('FAIL: ' . $name); $count++; }
define('NEURAL_TEST', 1);
$tmp = sys_get_temp_dir() . '/hin-test-' . bin2hex(random_bytes(4)); mkdir($tmp, 0700); putenv('L8_NEURAL_DIR=' . $tmp); putenv('HASHCOD_STATE_DATABASE_URL'); putenv('HASHCOD_SEAL_DATABASE_URL');
require $root . '/hashcod-neural.php';
require $root . '/hin-lib.php';

// 1. name: format, round trip, ranges
check(hinName(2 + 4, 1.0) === 'HIN 6mrn 1Ymrn' && hinName(13, 0.9) === 'HIN 13mrn 0.9Ymrn' && hinName(3, 0.1) === 'HIN 3mrn 0.1Ymrn' && hinFileName(6, 2.0) === 'HIN-6mrn-2Ymrn', 'nombre HIN <mrn>mrn <Y>Ymrn y forma de archivo');
check(hinParseName('HIN 6mrn 0.9Ymrn') === [6, 0.9] && hinParseName('HIN-13mrn-2Ymrn') === [13, 2.0], 'el nombre se lee (con espacios o guiones)');
foreach (['HIN 2mrn 1Ymrn', 'HIN 14mrn 1Ymrn', 'HIN 6mrn 0.05Ymrn', 'HIN 6mrn 2.1Ymrn', 'HIN 6mrn 1ymrn', 'hin 6mrn 1Ymrn', 'HIN 6mrn 1Ymrn ', 'HIN 06mrn 1Ymrn;', 'HIN N10 0.8mrn 2Ymrn'] as $bad) check(hinParseName($bad) === null, "nombre no válido rechazado: $bad");
check(hinBand(0.3) === 'lento y estable' && hinBand(0.5) === 'lento y estable' && hinBand(1.0) === 'rápido' && hinBand(1.5) === 'rápido' && hinBand(1.9) === 'agresivo', 'bandas del propietario');

// 2. topology for every size: planar triangulation, Euler, 3n-6 edges, 2n-5 regions
for ($n = HIN_MIN_N; $n <= HIN_MAX_N; $n++) {
    $t = hinTopologyBuild($n); $E = count($t['edges']); $F = count($t['regions']);
    check(count($t['nodes']) === $n && $E === 3 * $n - 6 && $F === 2 * $n - 5, "n=$n: $E aristas y $F regiones");
    check($n - $E + ($F + 1) === 2, "n=$n: Euler V - E + F = 2");
    $uses = []; foreach ($t['regions'] as $r) { check(count($r['cycle']) === 3, "n=$n: cada región es un triángulo"); for ($i = 0; $i < 3; $i++) { $a = $r['cycle'][$i]; $b = $r['cycle'][($i + 1) % 3]; $k = min($a, $b) . '-' . max($a, $b); $uses[$k] = ($uses[$k] ?? 0) + 1; } }
    check(count($uses) === $E && max($uses) <= 2 && array_sum($uses) === 3 * $F, "n=$n: cada arista en una o dos regiones");
    $p = hinPrepare($t); foreach ($p['regions'] as $r) check(abs(array_sum(array_column($r['edges'], 2)) - 1.0) < 1e-9, "n=$n: las partes del perímetro suman 1");
}
try { hinTopologyBuild(2); check(false, 'n=2 debe fallar'); } catch (InvalidArgumentException $e) { check(true, 'n=2 rechazado'); }
try { hinTopologyBuild(14); check(false, 'n=14 debe fallar'); } catch (InvalidArgumentException $e) { check(true, 'n=14 rechazado'); }
check(hinTopologyBuild(9) === hinTopologyBuild(9), 'la construcción es determinista');

// 3. maths = the production net (same topology, same weights, same input -> same output and same step at Y=1)
$prod = neuralTopology(); mt_srand(11);
$st = neuralDefaultState(); foreach ($st['w'] as $i => $_) $st['w'][$i] = (mt_rand(-200, 400) / 100); foreach ($st['v'] as $k => $_) $st['v'][$k] = (mt_rand(-300, 300) / 100); $st['b'] = 0.37;
$x = array_map(fn() => mt_rand(0, 100) / 100, range(0, 8)); $x[8] = 0.0;
$a = neuralForward($st, $x, $prod); $b = hinForward($st, $x, $prod);
check(abs($a['logit'] - $b['logit']) < 1e-12 && abs($a['p'] - $b['p']) < 1e-12, 'hinForward = neuralForward en la red de producción');
$s1 = $st; $s1['steps'] = 40; $s2 = $s1; $l1 = neuralStep($s1, $x, 1.0, $prod, neuralLr(40)); $l2 = hinStep($s2, $x, 1.0, $prod, 1.0);
check(abs($l1 - $l2) < 1e-12 && $s1['w'] === $s2['w'] && $s1['v'] === $s2['v'] && $s1['b'] === $s2['b'], 'hinStep con Y=1 = neuralStep (pesos idénticos)');

// 4. numeric gradient check on a 7-node network
$t7 = hinPrepare(hinTopologyBuild(7)); $x7 = [0.3, 1.0, 0.5, 0.8, 0.2, 0.6, 0.0]; $st7 = hinDefaultState(7, count($t7['regions']));
foreach ($st7['w'] as $i => $_) $st7['w'][$i] = 0.1 + 0.05 * $i; foreach ($st7['v'] as $k => $_) $st7['v'][$k] = (($k % 2) ? -0.3 : 0.35) + 0.02 * $k; $st7['b'] = 0.2; $st7['steps'] = 1000000000;   // all inside the +-0.5 range of Y=0.1; lr = floor * Y = 0.0005
$loss = function (array $m) use ($x7, $t7) { $p = hinForward($m, $x7, $t7)['p']; return -log($p); };
$after = $st7; hinStep($after, $x7, 1.0, $t7, 0.1); $lrUsed = HIN_LR_FLOOR * 0.1;
foreach ([['w', 2], ['w', 5], ['v', 0], ['v', 6], ['b', null]] as [$fam, $i]) {
    $get = fn($m) => $i === null ? $m[$fam] : $m[$fam][$i]; $set = function (array $m, float $val) use ($fam, $i) { if ($i === null) $m[$fam] = $val; else $m[$fam][$i] = $val; return $m; };
    $e = 1e-6; $w0 = $get($st7); $num = ($loss($set($st7, $w0 + $e)) - $loss($set($st7, $w0 - $e))) / (2 * $e); $ana = ($w0 - $get($after)) / $lrUsed;
    check(abs($num - $ana) <= 5e-3 * max(1.0, abs($num)), "gradiente analítico = numérico (7 nodos, $fam" . ($i === null ? '' : "[$i]") . ')');
}

// 5. Y: learns (lr * Y) and expresses (range 5*Y, ceiling 7.5)
check(abs(hinLr(0, 2.0) - 2 * hinLr(0, 1.0)) < 1e-12 && abs(hinLr(0, 0.1) - 0.06) < 1e-12 && hinLr(10 ** 9, 1.0) === HIN_LR_FLOOR, 'la tasa se multiplica por Y y tiene suelo');
check(hinClip(0.1) === 0.5 && hinClip(1.0) === 5.0 && hinClip(1.5) === 7.5 && hinClip(2.0) === 7.5, 'rango de expresión 5·Y con techo de 7,5');
$big = hinDefaultState(7, count($t7['regions'])); $big['w'] = array_fill(0, 7, 4.9); for ($i = 0; $i < 400; $i++) hinStep($big, [1, 1, 1, 1, 1, 1, 0.0], 0.0, $t7, 0.1);
check(max(array_map('abs', array_merge($big['w'], $big['v'], [$big['b']]))) <= 0.5 + 1e-12, 'con Y=0,1 ningún parámetro pasa de ±0,5 (expresa poco)');
$fast = hinDefaultState(7, count($t7['regions'])); $slow = $fast; hinStep($fast, $x7, 1.0, $t7, 2.0); hinStep($slow, $x7, 1.0, $t7, 0.1);
check(abs($fast['b'] - 0.0) > 15 * abs($slow['b'] - 0.0), 'con Y=2 el sesgo se mueve 20 veces más que con Y=0,1 en el primer paso');

// 6. it learns (synthetic rule: errors/latency end sessions) and a package validates, round-trips, and foreign ones are refused
mt_srand(5); $in6 = hinInputsFor(6); $t6 = hinPrepare(hinTopologyBuild(6)); $s6 = hinDefaultState(6, count($t6['regions']));
$mk = function () { $err = mt_rand(0, 100); $lat = mt_rand(0, 4000); $clean = (0.02 * $err + $lat / 4000 + mt_rand(-30, 30) / 100) < 0.9 ? 1.0 : 0.0; return [['errores' => $err / 2, 'latencia_ms' => $lat, 'acciones' => mt_rand(0, 500), 'ejecuciones' => mt_rand(0, 20), 'minutos_desde_deploy' => mt_rand(0, 600)], $clean]; };
$evalLoss = function (array $m) use ($mk, $in6, $t6) { mt_srand(99); $s = 0.0; for ($i = 0; $i < 300; $i++) { [$raw, $y] = $mk(); $p = min(1 - 1e-9, max(1e-9, hinForward($m, hinFeatures($in6, $raw), $t6)['p'])); $s -= $y * log($p) + (1 - $y) * log(1 - $p); } return $s / 300; };
$before = $evalLoss($s6); for ($i = 0; $i < 1500; $i++) { [$raw, $y] = $mk(); hinStep($s6, hinFeatures($in6, $raw), $y, $t6, 1.0); } mt_srand(5);
check($evalLoss($s6) < $before - 0.1, 'aprende: la pérdida de prueba baja con 1500 sesiones (' . round($before, 3) . ' -> ' . round($evalLoss($s6), 3) . ')');
$pkg = hinPackage(6, 1.0, $s6, ['source' => 'prueba']);
check(hinValidate($pkg) === null && hinValidate(json_decode(json_encode($pkg), true)) === null, 'un paquete propio es válido y sobrevive a JSON');
check($pkg['capacity']['regions'] === 7 && $pkg['capacity']['params_total'] === 14 && $pkg['capacity']['params_used'] === 13 && $pkg['signature'] === null, 'capacidad declarada: 6 nodos, 7 regiones, 14 parámetros (13 útiles), sin firmar');
$cases = [
    'nombre falso' => fn($p) => ['name' => 'HIN 9mrn 1Ymrn'] + $p, 'mrn fuera de rango' => fn($p) => ['mrn' => 14] + $p, 'mrn no entero' => fn($p) => ['mrn' => '6'] + $p, 'Y fuera de rango' => fn($p) => ['Ymrn' => 2.5] + $p,
    'formato' => fn($p) => ['format' => 'hin-2'] + $p, 'menos nodos que mrn' => function ($p) { array_pop($p['topology']['nodes']); return $p; },
    'arista repetida' => function ($p) { $p['topology']['edges'][1] = $p['topology']['edges'][0]; return $p; }, 'arista inexistente en una región' => function ($p) { $p['topology']['regions'][0]['cycle'] = [0, 1, 5]; return $p; },
    'Euler roto' => function ($p) { array_pop($p['topology']['regions']); return $p; }, 'demasiadas aristas' => function ($p) { $p['topology']['edges'][] = [0, 5]; $p['topology']['edges'][] = [1, 4]; $p['topology']['edges'][] = [2, 5]; return $p; },
    'peso NaN' => function ($p) { $p['params']['w'][0] = NAN; return $p; }, 'peso fuera del rango de expresión' => function ($p) { $p['params']['w'][0] = 5.5; return $p; }, 'peso de texto' => function ($p) { $p['params']['w'][0] = '1'; return $p; },
    'pesos de menos' => function ($p) { array_pop($p['params']['v']); return $p; }, 'entradas de menos' => function ($p) { array_pop($p['inputs']); return $p; }, 'no es un array' => fn($p) => 'x',
];
foreach ($cases as $name => $mut) check(hinValidate($mut($pkg)) !== null, "paquete ajeno rechazado: $name");
$p2 = hinPackage(6, 0.2, null); $p2['params']['w'][0] = 1.0;
check(hinValidate($p2) === null, 'con Y=0,2 el rango es ±1: un peso de 1,0 cabe justo');
$p3 = hinPackage(6, 0.2, null); $p3['params']['w'][0] = 1.5; check(hinValidate($p3) !== null, 'un peso de 1,5 con Y=0,2 se rechaza');
// the inputs of every size: n-1 inputs, extra ones free, always clamped
for ($n = HIN_MIN_N; $n <= HIN_MAX_N; $n++) { $in = hinInputsFor($n); $x = hinFeatures($in, ['errores' => 1e12, 'latencia_ms' => -5, 'acciones' => NAN, 'ejecuciones' => 'x', 'minutos_desde_deploy' => null]); check(count($in) === $n - 1 && count($x) === $n && $x[$n - 1] === 0.0 && min($x) >= 0.0 && max($x) <= 1.0, "n=$n: entradas acotadas a [0,1] y salida en 0"); }
foreach (glob($root . '/packages/hin/*.hin.json') ?: [] as $f) check(hinValidate(json_decode(file_get_contents($f), true)) === null, 'paquete del repositorio válido: ' . basename($f));
shell_exec('rm -rf ' . escapeshellarg($tmp));
echo "OK hin: $count checks\n";
