<?php
// Entry-gate neural net: activations, gradients (numeric check), training, model validation, shadow/active semantics, safety caps, cost.
$root = dirname(__DIR__, 2); $n = 0;
function check($ok, string $name): void { global $n; if (!$ok) throw new RuntimeException('FAIL: ' . $name); $n++; }
function near(float $a, float $b, float $eps = 1e-4): bool { return abs($a - $b) <= $eps; }
putenv('L8_ABUSE_GATE_KEY=k'); putenv('L8_ABUSE_GATE=enforce');
require $root . '/abuse-gate-nn.php';

// 1. activations (known values) and numerical stability
check(nnRelu(-2.0) === 0.0 && nnRelu(3.0) === 3.0, 'ReLU');
check(near(nnGelu(1.0), 0.8412) && near(nnGelu(-1.0), -0.1588) && nnGelu(0.0) === 0.0, 'GELU (aproximacion tanh) en 1, -1 y 0');
check(near(nnSwish(1.0), 0.7311) && near(nnSigmoid(0.0), 0.5), 'swish y sigmoide');
check(nnSigmoid(800.0) === 1.0 && nnSigmoid(-800.0) === 0.0 && !is_nan(nnSigmoid(-800.0)), 'sigmoide estable con valores extremos');

// 2. features
$f = nnFeatures(['hit' => 5000, 'api' => 9999, 'page' => 0, 'notfound' => 999, 'rate_limited' => 99, 'entry_fail' => 99, 'honeypot' => 5, 'paths' => 99, 'uas' => 99]);
check(count($f) === NN_FEATURES && min($f) >= 0.0 && max($f) <= 1.0, 'features acotadas a [0,1] aunque los contadores se disparen');
check(nnFeatures([]) === array_fill(0, NN_FEATURES, 0.0), 'sin actividad: vector de ceros');

// 3. gradient check: analytic update == numeric derivative, for every architecture and parameter family
$x = [0.3, 0.8, 0.1, 0.9, 0.2, 0.0, 0.5, 0.0, 0.4, 0.1]; $y = 0.7;
$loss = function (array $m) use ($x, $y) { $p = min(1 - 1e-12, max(1e-12, nnForward($m, $x))); return -($y * log($p) + (1 - $y) * log(1 - $p)); };
foreach (NN_ARCHS as $arch) {
    $base = nnInit($arch, 4, 5); $lr = 1e-6;
    $after = $base; nnStep($after, $x, $y, $lr);
    $params = [['W1', 1, 3], ['b1', 2, null], ['w3', 1, null], ['b3', null, null]] + ($arch === 'swiglu' ? [4 => ['W2', 2, 5], 5 => ['b2', 3, null]] : []);
    foreach ($params as [$name, $i, $j]) {
        $get = fn($m) => $j !== null ? $m[$name][$i][$j] : ($i !== null ? $m[$name][$i] : $m[$name]);
        $set = function (array $m, float $v) use ($name, $i, $j) { if ($j !== null) $m[$name][$i][$j] = $v; elseif ($i !== null) $m[$name][$i] = $v; else $m[$name] = $v; return $m; };
        $eps = 1e-5; $w = $get($base);
        $num = ($loss($set($base, $w + $eps)) - $loss($set($base, $w - $eps))) / (2 * $eps);
        $ana = ($w - $get($after)) / $lr;
        check(abs($num - $ana) <= 1e-3 * max(1.0, abs($num)), "gradiente analitico = numerico ($arch.$name): $ana vs $num");
    }
}

// 4. training learns (loss falls, separates), for each architecture
$toy = []; mt_srand(3);
for ($i = 0; $i < 300; $i++) { $pos = $i % 2; $v = array_map(fn() => mt_rand() / mt_getrandmax() * 0.3 + ($pos ? 0.5 : 0.0), range(1, NN_FEATURES)); $toy[] = ['x' => $v, 'y' => (float)$pos]; }
foreach (NN_ARCHS as $arch) {
    $before = 0; $m0 = nnInit($arch, 6, 1); foreach ($toy as $s) { $p = nnForward($m0, $s['x']); $before += -($s['y'] * log($p) + (1 - $s['y']) * log(1 - $p)); } $before /= count($toy);
    $r = nnTrain($toy, $arch, 6, 60, 0.1, 1); $ok = 0; foreach ($toy as $s) $ok += (nnForward($r['model'], $s['x']) >= 0.5) === ($s['y'] > 0.5) ? 1 : 0;
    check($r['loss'] < $before * 0.5 && $ok / count($toy) >= 0.95, "entrenamiento $arch: perdida " . round($before, 3) . ' -> ' . round($r['loss'], 3) . ', acierto ' . round(100 * $ok / count($toy)) . '%');
    check(nnValidModel($r['model']), "modelo entrenado $arch es valido");
}
check(nnTrain($toy, 'gelu', 6, 5, 0.1, 9)['model'] === nnTrain($toy, 'gelu', 6, 5, 0.1, 9)['model'], 'entrenamiento reproducible con la misma semilla');

// 5. model validation rejects malformed files
$good = nnInit('swiglu', 3, 1);
$bad = [];
$bad['arch desconocida'] = ['arch' => 'tanh'] + $good; $m = $good; $m['W1'][0] = [1.0]; $bad['forma de W1'] = $m;
$m = $good; $m['w3'][0] = '0.5'; $bad['numero como texto'] = $m; $m = $good; $m['b3'] = 5000.0; $bad['valor enorme'] = $m;
$m = $good; unset($m['W2']); $bad['swiglu sin W2'] = $m; $m = $good; $m['hidden'] = 500; $bad['demasiadas ocultas'] = $m; $m = $good; $m['in'] = 9; $bad['entradas distintas'] = $m;
$m = $good; $m['W1'][0][0] = NAN; $bad['NaN'] = $m;
foreach ($bad as $name => $mdl) check(!nnValidModel($mdl), "modelo invalido rechazado: $name");
check(nnValidModel($good), 'control: el modelo correcto se acepta');

// 6. points: only adds, capped, monotone
check(nnPoints(0.3, 0.6, 30) === 0 && nnPoints(0.6, 0.6, 30) === 0 && nnPoints(1.0, 0.6, 30) === 30 && nnPoints(0.8, 0.6, 30) === 15, 'puntos: 0 bajo el umbral, tope en p=1');
$prev = -1; $mono = true; for ($p = 0.0; $p <= 1.0; $p += 0.05) { $q = nnPoints($p, 0.6, 30); if ($q < $prev || $q < 0 || $q > 30) $mono = false; $prev = $q; }
check($mono, 'puntos: monotonos, nunca negativos, nunca sobre el tope');

// 7. integration in the gate: shadow does not change the decision; active adds but cannot block alone; model problems are ignored
$cfg = $root . '/config'; $always = $cfg . '/abuse-gate-model-test.json';
$mk = function (float $b3) use ($always) { $m = nnInit('relu', 2, 1); foreach ($m['W1'] as &$row) $row = array_fill(0, NN_FEATURES, 0.0); $m['w3'] = [0.0, 0.0]; $m['b3'] = $b3; nnSaveModel($m, $always); };
$rules = gateRules(); $rules['rules'] = array_values(array_filter($rules['rules'], fn($r) => $r['type'] !== 'neural'));
$rule = ['id' => 'neural_score', 'type' => 'neural', 'label' => 't', 'model' => 'config/abuse-gate-model-test.json', 'shadow' => true, 'min_prob' => 0.6, 'max_points' => 30];
$withRule = fn(array $o) => ['rules' => array_merge($rules['rules'], [$o + $rule])] + $rules;
$ip = '8.66.77.88'; $mk(20.0);   // model that says p ~ 1 for everyone
$withoutNn = gateEvaluate($ip, 'x', $rules)['score'];
$dec = gateEvaluate($ip, 'x', $withRule([]));
$nr = array_values(array_filter($dec['reasons'], fn($r) => $r['id'] === 'neural_score'))[0] ?? null;
check($nr && $nr['points'] === 0 && $nr['value']['shadow'] === true && $nr['value']['p'] > 0.99 && count($nr['value']['x']) === NN_FEATURES, 'sombra: se calcula y se registra (p, features) con 0 puntos');
check($dec['score'] === $withoutNn && $dec['action'] === gateEvaluate($ip, 'x', $rules)['action'], 'sombra: la puntuacion y la accion no cambian');
$dec = gateEvaluate($ip, 'x', $withRule(['shadow' => false]));
check($dec['score'] === $withoutNn + 30, 'activo: suma como maximo max_points');
check($dec['action'] !== 'block', 'activo: aunque el modelo diga p=1, no bloquea por si solo');
$mk(-20.0); check(gateEvaluate($ip, 'x', $withRule(['shadow' => false]))['score'] === $withoutNn, 'activo: p~0 no resta ni suma');
check(!gateValidRules($withRule(['max_points' => 85])), 'reglas: un max_points que alcance el umbral de bloqueo se rechaza');
check(!gateValidRules($withRule(['model' => '../../etc/passwd'])) && !gateValidRules($withRule(['model' => '/etc/passwd'])), 'reglas: la ruta del modelo solo puede ser config/*.json');
check(!gateValidRules($withRule(['min_prob' => 1.5])) && !gateValidRules($withRule(['min_prob' => 0])), 'reglas: min_prob fuera de (0,1) se rechaza');
file_put_contents($always, 'not json'); touch($always, time() + 3);
$dec = gateEvaluate($ip, 'x', $withRule(['shadow' => false])); check($dec['score'] === $withoutNn && !in_array('neural_score', array_column($dec['reasons'], 'id'), true), 'modelo corrupto: se ignora (falla abierta)');
@unlink($always); $dec = gateEvaluate($ip, 'x', $withRule(['shadow' => false])); check($dec['score'] === $withoutNn, 'modelo ausente: sin efecto');

// 8. the shipped configuration: valid, shadow by default, and the model discriminates
$real = json_decode(file_get_contents($cfg . '/abuse-gate-rules.json'), true);
$nrule = array_values(array_filter($real['rules'], fn($r) => $r['type'] === 'neural'))[0] ?? null;
check($nrule !== null && $nrule['shadow'] === true && gateValidRules($real), 'configuracion real: regla neuronal presente, valida y en modo sombra');
$shipped = nnLoadModel($cfg . '/abuse-gate-model.json'); check($shipped !== null, 'el modelo incluido se carga');
$pNormal = nnForward($shipped, nnFeatures(['hit' => 6, 'api' => 20, 'page' => 8, 'notfound' => 0, 'uas' => 1]));
$pTrap = nnForward($shipped, nnFeatures(['hit' => 40, 'honeypot' => 1, 'notfound' => 12, 'paths' => 10]));
$pFlood = nnForward($shipped, nnFeatures(['hit' => 1400, 'api' => 1200, 'page' => 200, 'uas' => 1]));
check($pNormal < 0.2 && $pTrap > 0.8 && $pFlood > 0.5, sprintf('el modelo incluido discrimina: normal %.2f, trampa %.2f, inundacion %.2f', $pNormal, $pTrap, $pFlood));
$dead = $shipped; $dead['w3'] = array_fill(0, $dead['hidden'], 0.0); $dead['b3'] = 0.0;
check(abs(nnForward($dead, nnFeatures(['hit' => 40, 'honeypot' => 1])) - 0.5) < 1e-9, 'mutacion: sin pesos de salida el modelo no discrimina (la prueba lo detectaria)');

// 9. training script: refuses to train from a thin log, trains and writes a valid model otherwise
$out = sys_get_temp_dir() . '/gate-model-' . bin2hex(random_bytes(3)) . '.json';
exec('php ' . escapeshellarg($root . '/scripts/gate-train.php') . ' --synthetic --n=300 --epochs=3 --hidden=4 --arch=gelu --out=' . escapeshellarg($out) . ' 2>&1', $o, $code);
check($code === 0 && nnValidModel(json_decode((string)file_get_contents($out), true)), 'script de entrenamiento: genera un modelo valido');
@unlink($out);
exec('php ' . escapeshellarg($root . '/scripts/gate-train.php') . ' --from-log --out=' . escapeshellarg($out) . ' 2>&1', $o2, $code2);
check($code2 === 1 && !is_file($out), 'script de entrenamiento: sin datos reales suficientes se niega (no inventa un modelo)');

// 10. cost
$t0 = hrtime(true); for ($i = 0; $i < 2000; $i++) nnForward($shipped, $f); $us = (hrtime(true) - $t0) / 1e3 / 2000;
check($us < 500, 'coste por inferencia ' . round($us, 1) . ' us');

echo "OK abuse-gate-nn: $n checks\n";
