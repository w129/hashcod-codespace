<?php
// Mini neural net (9 nodes / 16 edges / 8 regions): topology, maths (numeric gradient check), learning, session pulses, HTTP handler, signed webhook, storage, isolation.
$root = dirname(__DIR__, 2); $n = 0;
function check($ok, string $name): void { global $n; if (!$ok) throw new RuntimeException('FAIL: ' . $name); $n++; }
define('NEURAL_TEST', 1);
$tmp = sys_get_temp_dir() . '/neural-test-' . bin2hex(random_bytes(4)); mkdir($tmp, 0700);
putenv('L8_NEURAL_DIR=' . $tmp); putenv('HASHCOD_STATE_DATABASE_URL'); putenv('HASHCOD_SEAL_DATABASE_URL');
require $root . '/hashcod-neural.php';

// 1. topology = the drawing: a planar graph whose inner faces are the 8 integrals
$t = neuralTopology();
check(count($t['nodes']) === 9 && count($t['edges']) === 16 && count($t['regions']) === 8, '9 nodos, 16 aristas, 8 regiones');
check(9 - 16 + (8 + 1) === 2, 'Euler: V - E + F = 2 (8 caras interiores + la exterior)');
$cover = []; foreach ($t['regions'] as $r) foreach ($r['edges'] as [$a, $b]) { $k = min($a, $b) . '-' . max($a, $b); $cover[$k] = ($cover[$k] ?? 0) + 1; }
$edgeSet = array_map(fn($e) => min($e) . '-' . max($e), $t['edges']);
check(count($cover) === 16 && !array_diff(array_keys($cover), $edgeSet) && max($cover) === 2 && count(array_filter($cover, fn($c) => $c === 1)) === 7 && array_sum($cover) === 25, 'cada arista esta en 2 regiones (o en 1 si es del borde exterior de 7 aristas)');
foreach ($t['regions'] as $r) { $sum = array_sum(array_column($r['edges'], 2)); check(abs($sum - 1.0) < 1e-9 && min(array_column($r['edges'], 2)) > 0.05, "{$r['key']}: los pesos de arista son la fraccion del perimetro (suman 1)"); }

// 2. maths: hand-computed region value and output
$st = neuralDefaultState(); $x = array_fill(0, 9, 0.0); $x[0] = 1.0; $x[1] = 1.0; $x[3] = 1.0;   // region I1 = triangle 1-0-3, all three nodes at 1
$f = neuralForward($st, $x, $t); $L = array_sum(array_column($t['regions'][0]['edges'], 2));
check(abs($L - 1.0) < 1e-9 && abs($f['z'][0] - 1.0) < 1e-9 && abs($f['s'][0] - tanh(1.0)) < 1e-9, 'integral de linea (trapecio) de la region I1 con todos los nodos en 1 = valor medio a lo largo de la frontera = 1');
$expectLogit = 0.0; foreach ($t['regions'] as $k => $r) { $z = 0.0; foreach ($r['edges'] as [$a, $b, $l]) $z += 0.5 * ($x[$a] + $x[$b]) * $l; $expectLogit += 0.1 * tanh($z); }
check(abs($f['logit'] - $expectLogit) < 1e-9 && abs($f['p'] - 1 / (1 + exp(-$expectLogit))) < 1e-9, 'logit y probabilidad coinciden con el calculo a mano');
check(abs(neuralForward($st, array_fill(0, 9, 0.0), $t)['p'] - 0.5) < 1e-12, 'sin actividad y sin sesgo: p = 0.5');

// 3. numeric gradient check on every parameter family
$x = [0.3, 1.0, 0.5, 0.8, 0.2, 0.6, 0.1, 0.4, 0.0]; $y = 1.0;
$st = neuralDefaultState(); foreach ($st['w'] as $i => $_) $st['w'][$i] = 0.6 + 0.1 * $i; foreach ($st['v'] as $k => $_) $st['v'][$k] = (($k % 2) ? -0.5 : 0.7) + 0.05 * $k; $st['b'] = 0.2;
$loss = function (array $m) use ($x, $y, $t) { $p = neuralForward($m, $x, $t)['p']; return -($y * log($p) + (1 - $y) * log(1 - $p)); };
$after = $st; neuralStep($after, $x, $y, $t, 1e-7);
foreach ([['w', 3], ['w', 6], ['w', 0], ['v', 2], ['v', 7], ['b', null]] as [$fam, $i]) {
    $get = fn($m) => $i === null ? $m[$fam] : $m[$fam][$i];
    $set = function (array $m, float $val) use ($fam, $i) { if ($i === null) $m[$fam] = $val; else $m[$fam][$i] = $val; return $m; };
    $e = 1e-6; $w0 = $get($st); $num = ($loss($set($st, $w0 + $e)) - $loss($set($st, $w0 - $e))) / (2 * $e); $ana = ($w0 - $get($after)) / 1e-7;
    check(abs($num - $ana) <= 1e-3 * max(1.0, abs($num)), "gradiente analitico = numerico ($fam" . ($i === null ? '' : "[$i]") . "): " . round($ana, 5) . ' vs ' . round($num, 5));
}

// 4. it learns: sessions with low errors/latency end cleanly, error-heavy slow ones drop
mt_srand(5); $st = neuralDefaultState(); $mk = function () { $err = mt_rand(0, 100) / 100; $lat = mt_rand(0, 100) / 100; $x = [mt_rand(0, 100) / 100, 1.0, 0.5, mt_rand(0, 100) / 100, mt_rand(0, 100) / 100, mt_rand(0, 100) / 100, $err, $lat, 0.0]; return [$x, ($err + $lat) < 0.9 ? 1.0 : 0.0]; };
$first = 0; $last = 0; for ($i = 0; $i < 4000; $i++) { [$xx, $yy] = $mk(); $l = neuralStep($st, $xx, $yy, $t, 0.05); if ($i < 200) $first += $l; if ($i >= 3800) $last += $l; }
$ok = 0; for ($i = 0; $i < 500; $i++) { [$xx, $yy] = $mk(); $ok += (neuralForward($st, $xx, $t)['p'] >= 0.5) === ($yy > 0.5) ? 1 : 0; }
check($last < $first * 0.85 && $ok / 500 >= 0.85, 'aprende: perdida ' . round($first / 200, 3) . ' -> ' . round($last / 200, 3) . ', acierto ' . round(100 * $ok / 500) . '%');
check($st['steps'] === 4000 && max(array_map('abs', array_merge($st['w'], $st['v'], [$st['b']]))) <= NEURAL_CLIP, 'contadores y parametros acotados (clip)');


// 4b. end-to-end convergence in the simulated world (scripts/neural-sim.php): better than "always predict the majority" in AUC and log-loss
$simOut = shell_exec('php ' . escapeshellarg($root . '/scripts/neural-sim.php') . ' 2000 1 2>&1'); preg_match_all('/^2000\s+\S+\s+(\S+)\s+(\S+)/m', (string)$simOut, $mm2); preg_match('/perdida ([0-9.]+), AUC/', (string)$simOut, $bl);
check(isset($mm2[1][0], $bl[1]) && (float)$mm2[2][0] > 0.68 && (float)$mm2[1][0] < (float)$bl[1] - 0.01, 'simulacion (2000 sesiones): AUC ' . ($mm2[2][0] ?? '?') . ' > 0.68 y perdida ' . ($mm2[1][0] ?? '?') . ' < linea base ' . ($bl[1] ?? '?'));

// 5. features: clamped, N8 is the output node
$f = neuralFeatures(['acciones' => 1e12, 'ejecuciones' => -5, 'errores' => 1e9, 'latencia_ms' => 1e9, 'periodo_activo' => true, 'periodo_dias' => 9999], ['pushes_24h' => 1e6, 'minutos_desde_deploy' => -10]);
check(count($f) === 9 && min($f) >= 0.0 && max($f) <= 1.0 && $f[8] === 0.0 && $f[4] === 0.0, 'features acotadas a [0,1] con entradas absurdas; N8 = 0 (es la salida)');
check(neuralFeatures([], ['minutos_desde_deploy' => null])[5] === 0.0 && neuralFeatures([], ['minutos_desde_deploy' => 0.0])[5] === 1.0, 'N5: 1 recien desplegado, decae con el tiempo');
check(neuralValidState(neuralDefaultState()) && !neuralValidState(['w' => [1]]) && !neuralValidState(array_merge(neuralDefaultState(), ['b' => NAN])) && !neuralValidState(array_merge(neuralDefaultState(), ['w' => array_fill(0, 9, 1e9)])), 'validacion de estado: forma, NaN y valores enormes');

// 6. session pulses: hb keeps counters, bye trains once, prev trains label 0 only if the server knows it
$sid = bin2hex(random_bytes(8)); $now = 1800000000;
neuralPulse($sid, 'hb', ['acciones' => 50, 'errores' => 1, 'latencia_ms' => 80, 'periodo_activo' => true, 'periodo_dias' => 30], $now);
check(neuralLoadState()['steps'] === 0, 'un latido no entrena');
$r = neuralPulse($sid, 'bye', ['acciones' => 120, 'errores' => 1, 'latencia_ms' => 80, 'periodo_activo' => true, 'periodo_dias' => 30], $now + 600);
check($r !== null && $r['y'] === 1.0 && neuralLoadState()['steps'] === 1 && neuralLoadState()['clean'] === 1, 'cierre normal: un paso con etiqueta 1');
check(neuralPulse($sid, 'bye', ['acciones' => 999], $now + 700) === null && neuralPulse($sid, 'hb', [], $now + 700) === null && neuralLoadState()['steps'] === 1, 'una sesion entrena una sola vez (repeticiones ignoradas)');
check(neuralPulse('nothex!', 'bye', []) === null && neuralPulse($sid, 'otro', []) === null && neuralDropped('ffffffffffffffff') === null && neuralLoadState()['steps'] === 1, 'ids invalidos o sesiones desconocidas no entrenan');
$dead = bin2hex(random_bytes(8)); neuralPulse($dead, 'hb', ['acciones' => 5, 'errores' => 30, 'latencia_ms' => 4000, 'periodo_activo' => true, 'periodo_dias' => 10], $now);
$r = neuralDropped($dead, $now + 4000); check($r !== null && $r['y'] === 0.0 && neuralLoadState()['dropped'] === 1, 'sesion que no cerro (la reporta el navegador): un paso con etiqueta 0');
check(neuralDropped($dead, $now + 5000) === null && neuralLoadState()['steps'] === 2, 'y no se puede reportar dos veces');
$closed = bin2hex(random_bytes(8)); neuralPulse($closed, 'bye', [], $now); check(neuralDropped($closed) === null, 'una sesion ya cerrada no puede marcarse como caida');

// 7. HTTP handler
$allow = fn() => true; $deny = fn() => false;
$base = ['method' => 'POST', 'route' => 'sesion', 'headers' => ['origin' => 'https://hashcodcodespace.dev', 'host' => 'hashcodcodespace.dev', 'sec-fetch-site' => 'same-origin'], 'period' => ['active' => false, 'days' => 0]];
$sid2 = bin2hex(random_bytes(8)); $body = fn(array $o) => json_encode($o + ['sid' => $sid2, 'tipo' => 'hb']);
[$c] = neuralHandle($base + ['body' => $body([])], $allow); check($c === 200, 'pulso valido: 200');
[$c] = neuralHandle(['headers' => ['origin' => 'https://evil.example', 'host' => 'hashcodcodespace.dev']] + $base + ['body' => $body([])], $allow); check($c === 403, 'origen cruzado: 403');
[$c] = neuralHandle(['headers' => ['sec-fetch-site' => 'cross-site', 'host' => 'hashcodcodespace.dev']] + $base + ['body' => $body([])], $allow); check($c === 403, 'Sec-Fetch-Site cross-site: 403');
[$c] = neuralHandle($base + ['body' => str_repeat('a', 5000)], $allow); check($c === 413, 'cuerpo grande: 413');
[$c] = neuralHandle($base + ['body' => $body([])], $deny); check($c === 429, 'limite de tasa: 429');
[$c] = neuralHandle($base + ['body' => '{no'], $allow); [$c2] = neuralHandle($base + ['body' => json_encode(['sid' => 'x', 'tipo' => 'hb'])], $allow); check($c === 400 && $c2 === 400, 'JSON roto o id invalido: 400');
[$c] = neuralHandle(['method' => 'GET'] + $base + ['body' => ''], $allow); check($c === 405, 'metodo incorrecto: 405');
// the period is taken from the server's verified cookie, never from the body
$s3 = bin2hex(random_bytes(8)); neuralHandle($base + ['body' => json_encode(['sid' => $s3, 'tipo' => 'hb', 'periodo_activo' => true, 'periodo_dias' => 60])], $allow);
$stored = neuralRead('neural-sess', $s3); check($stored && $stored['in']['periodo_activo'] === false && $stored['in']['periodo_dias'] === 0, 'el periodo sale de la cookie verificada del servidor, no de lo que diga el cuerpo');
// training budget: with the hourly training limit exhausted a "bye" keeps data but does not train
$calls = []; $limit = function (string $b) use (&$calls) { $calls[] = $b; return $b !== 'neural_train'; };
$s4 = bin2hex(random_bytes(8)); $before = neuralLoadState()['steps'];
[$c, $p] = neuralHandle($base + ['body' => json_encode(['sid' => $s4, 'tipo' => 'bye'])], $limit);
check($c === 200 && $p['learned'] === false && neuralLoadState()['steps'] === $before && in_array('neural_train', $calls, true), 'sin presupuesto de entrenamiento: se acepta pero no entrena');
$s5 = bin2hex(random_bytes(8)); [$c, $p] = neuralHandle($base + ['body' => json_encode(['sid' => $s5, 'tipo' => 'bye'])], $allow); check($p['learned'] === true && neuralLoadState()['steps'] === $before + 1, 'con presupuesto: entrena');
// prev: a client cannot make the server train on a session it never saw
$before = neuralLoadState()['steps']; neuralHandle($base + ['body' => json_encode(['sid' => bin2hex(random_bytes(8)), 'tipo' => 'hb', 'prev' => bin2hex(random_bytes(8))])], $allow);
check(neuralLoadState()['steps'] === $before, 'prev desconocido para el servidor: no entrena');
// status
[$c, $p] = neuralHandle(['method' => 'GET', 'route' => 'estado', 'headers' => []], $allow);
check($c === 200 && count($p['pesos_nodos']) === 9 && count($p['evaluacion_actual']['desglose_secuencia_grupos']) === 8 && isset($p['evaluacion_actual']['prediccion_global'], $p['pasos_entrenados']), 'estado: pesos de 9 nodos, 8 integrales y prediccion global');
$viewer = file_get_contents($root . '/components/neural-topology-viewer.js'); preg_match_all("/\['(I\d_[A-Za-z_]+)'/", $viewer, $mm);
check($mm[1] === array_keys($p['evaluacion_actual']['desglose_secuencia_grupos']), 'las 8 claves del visor coinciden con las del backend');
check(strpos(json_encode($p), $sid) === false, 'el estado no expone ids de sesion');
putenv('L8_NEURAL=off'); [$c] = neuralHandle($base + ['body' => $body([])], $allow); putenv('L8_NEURAL'); check($c === 404, 'L8_NEURAL=off desactiva todo');

// 8. signed webhook
$secret = 'webhook-secret-for-tests'; $ts = time(); $wb = json_encode(['event' => 'push', 'ref' => 'refs/heads/main', 'merged' => false]);
$sign = fn(string $b, int $t, string $s = null) => 'sha256=' . hash_hmac('sha256', $t . '.' . $b, $s ?? $secret);
$wh = fn(string $b, array $h, string $sec = null) => neuralHandle(['method' => 'POST', 'route' => 'webhook', 'body' => $b, 'headers' => $h, 'secret' => $sec ?? $secret], $allow);
$hdr = fn(string $b, int $t, string $d) => ['x-neural-timestamp' => (string)$t, 'x-neural-delivery' => $d, 'x-neural-signature' => $sign($b, $t)];
[$c] = $wh($wb, ['x-neural-timestamp' => (string)$ts, 'x-neural-delivery' => 'd0', 'x-neural-signature' => 'sha256=' . str_repeat('0', 64)]); check($c === 401, 'firma incorrecta: 401');
[$c] = $wh($wb, ['x-neural-timestamp' => (string)$ts, 'x-neural-delivery' => 'd0']); check($c === 401, 'sin firma: 401');
[$c] = $wh($wb, $hdr($wb, $ts - 3600, 'd0')); check($c === 401, 'marca de tiempo vieja (replay diferido): 401');
[$c] = $wh($wb, $hdr($wb, $ts, 'd0'), ''); check($c === 404, 'sin secreto configurado el endpoint esta desactivado: 404');
[$c] = $wh($wb . ' ', $hdr($wb, $ts, 'd0')); check($c === 401, 'cuerpo alterado: 401');
$ctx0 = neuralContext(); [$c, $p] = $wh($wb, $hdr($wb, $ts, 'delivery-1')); check($c === 200 && $p['counted'] === true && neuralContext()['pushes_24h'] === $ctx0['pushes_24h'] + 1, 'push firmado a main: cuenta');
check(neuralContext()['minutos_desde_deploy'] !== null && neuralContext()['minutos_desde_deploy'] < 1, 'N5: recien desplegado');
[$c, $p] = $wh($wb, $hdr($wb, $ts, 'delivery-1')); check($c === 200 && !empty($p['duplicate']) && neuralContext()['pushes_24h'] === $ctx0['pushes_24h'] + 1, 'reenvio de la misma entrega: no cuenta dos veces');
$other = json_encode(['event' => 'push', 'ref' => 'refs/heads/feature', 'merged' => false]); [$c, $p] = $wh($other, $hdr($other, $ts, 'delivery-2')); check($p['counted'] === false, 'push a otra rama: no cuenta');
$pr = json_encode(['event' => 'pull_request', 'ref' => 'refs/pull/1/merge', 'merged' => true]); [$c, $p] = $wh($pr, $hdr($pr, $ts, 'delivery-3')); check($p['counted'] === true, 'PR fusionado: cuenta');
$pr2 = json_encode(['event' => 'pull_request', 'ref' => 'refs/pull/2/merge', 'merged' => false]); [$c, $p] = $wh($pr2, $hdr($pr2, $ts, 'delivery-4')); check($p['counted'] === false, 'PR cerrado sin fusionar: no cuenta');
check(neuralVerifyWebhook($wb, $sign($wb, $ts), $secret, $ts) && !neuralVerifyWebhook($wb, $sign($wb, $ts, 'otra'), $secret, $ts), 'verificacion de firma (HMAC sobre timestamp.cuerpo)');

// 9. concurrency on the file store: many processes finishing different sessions lose no update; one session raced trains once
$bye = fn($sidv) => "putenv('L8_NEURAL_DIR=$tmp'); define('NEURAL_TEST',1); require '$root/hashcod-neural.php'; neuralPulse('$sidv','hb',['acciones'=>10],1); echo neuralPulse('$sidv','bye',['acciones'=>10],2) ? 'T' : 'F';";
$spawn = function (array $codes) { $pr = []; $pp = []; foreach ($codes as $i => $c) { $f = tempnam(sys_get_temp_dir(), 'nn'); file_put_contents($f, "<?php\n$c"); $pp[$i] = []; $pr[$i] = proc_open(['php', $f], [1 => ['pipe', 'w'], 2 => ['file', '/dev/null', 'w']], $pp[$i]); } $out = []; foreach ($pr as $i => $p) { $out[] = trim(stream_get_contents($pp[$i][1])); proc_close($p); } return $out; };
$before = neuralLoadState()['steps'];
$out = $spawn(array_map(fn() => $bye(bin2hex(random_bytes(8))), range(1, 8))); check(count(array_filter($out, fn($o) => $o === 'T')) === 8 && neuralLoadState()['steps'] === $before + 8, '8 procesos cierran 8 sesiones a la vez: 8 pasos, ninguna actualizacion perdida');
$same = bin2hex(random_bytes(8)); $before = neuralLoadState()['steps']; $out = $spawn(array_fill(0, 6, $bye($same)));
check(count(array_filter($out, fn($o) => $o === 'T')) === 1 && neuralLoadState()['steps'] === $before + 1, 'la misma sesion cerrada por 6 procesos a la vez entrena una sola vez');

// 10. shared PostgreSQL store (replicas)
$pg = getenv('CONSTANCIA_TEST_PG');
if (is_string($pg) && $pg !== '' && extension_loaded('pdo_pgsql')) {
    $c = constanciaPgParse($pg); (new PDO($c['dsn'], $c['user'], $c['pass'], [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION]))->exec('DROP SCHEMA public CASCADE; CREATE SCHEMA public');
    $bye = fn($sidv) => "putenv('HASHCOD_STATE_DATABASE_URL=$pg'); putenv('L8_NEURAL_DIR=/nonexistent'); define('NEURAL_TEST',1); require '$root/hashcod-neural.php'; neuralPulse('$sidv','hb',['acciones'=>10],1); echo neuralPulse('$sidv','bye',['acciones'=>10],2) ? 'T' : 'F';";
    $out = $spawn(array_map(fn() => $bye(bin2hex(random_bytes(8))), range(1, 8)));
    putenv('HASHCOD_STATE_DATABASE_URL=' . $pg); $s = neuralLoadState(); putenv('HASHCOD_STATE_DATABASE_URL');
    check(count(array_filter($out, fn($o) => $o === 'T')) === 8 && $s['steps'] === 8, 'PostgreSQL: 8 replicas entrenan a la vez sobre el mismo modelo (8 pasos)');
    $same = bin2hex(random_bytes(8)); $out = $spawn(array_fill(0, 6, $bye($same))); putenv('HASHCOD_STATE_DATABASE_URL=' . $pg); $s = neuralLoadState(); putenv('HASHCOD_STATE_DATABASE_URL');
    check(count(array_filter($out, fn($o) => $o === 'T')) === 1 && $s['steps'] === 9, 'PostgreSQL: la misma sesion en 6 replicas entrena una vez');
} else echo "SKIP PostgreSQL (set CONSTANCIA_TEST_PG)\n";

// 11. wiring and isolation
$router = file_get_contents($root . '/router.php');
check(strpos($router, "\$bootstrapSyncPath === '/api/neural/webhook'") !== false && strpos($router, "\$bootstrapSyncPath === '/api/neural/estado'") !== false && strpos($router, "'/api/hashcod-review', '/api/hashcod-comments', '/api/neural/sesion'") !== false && strpos($router, 'hashcod-neural.php') !== false, 'router: webhook y estado sin periodo en absoluto (el admin los lee sin "Entrar Gratis"); sesion exige periodo pero no Pro');
foreach (['abuse-gate.php', 'abuse-gate-nn.php', 'security.php', 'threat-intel.php'] as $f) check(stripos(file_get_contents($root . '/' . $f), 'neural-net.php') === false && strpos(file_get_contents($root . '/' . $f), 'neuralForward') === false, "aislamiento: $f no lee la mini red (datos del navegador no deciden seguridad)");
$trk = file_get_contents($root . '/components/neural-auto-tracker.js');
check(strpos($trk, 'doNotTrack') !== false && strpos($trk, 'hashcod_neural_optout') !== false && strpos($trk, 'temporary_session_expiry') === false, 'tracker: respeta Do Not Track y opt-out; no lee claves de sessionStorage inexistentes');
$yml = file_get_contents($root . '/.github/workflows/neural-railway-sync.yml');
check(strpos($yml, 'X-Neural-Signature') !== false && strpos($yml, 'openssl dgst -sha256 -hmac') !== false && strpos($yml, '-z "$NEURAL_WEBHOOK_SECRET"') !== false, 'workflow: firma HMAC y no envia nada sin secreto');

shell_exec('rm -rf ' . escapeshellarg($tmp));
echo "OK neural-net: $n checks\n";
