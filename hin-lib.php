<?php
declare(strict_types=1);

/**
 * HIN (Hashcod Integral Net): builds and checks mini neural networks of 3 to 13 nodes, named "HIN <mrn>mrn <Y>Ymrn".
 *   mrn  = number of nodes (3..13).   Ymrn = capacity to learn AND to express (0.1..2, default 1):
 *     learn   = learning-rate multiplier          lr = Y * lr_base(steps)
 *     express = range the weights may reach       |parameter| <= 5 * Y, never above 7.5
 * Same maths as neural-net.php (region integrals over the inner faces of a planar graph, tanh, then a sigmoid), for any size. A network is DATA
 * (topology, input schema, weights): loading one never runs anything, and the evaluator below is fixed. See docs/NEURAL_ROADMAP.md.
 */

const HIN_MIN_N = 3;
const HIN_MAX_N = 13;
const HIN_MIN_Y = 0.1;
const HIN_MAX_Y = 2.0;
const HIN_BASE_LR = 0.6;
const HIN_LR_FLOOR = 0.005;
const HIN_BASE_CLIP = 5.0;
const HIN_CLIP_CEILING = 7.5;

/* ------------------------------------------------------------------ name ------------------------------------------------------------------ */

function hinNumber(float $v): string { return rtrim(rtrim(number_format($v, 2, '.', ''), '0'), '.'); }
function hinName(int $n, float $y): string { return 'HIN ' . $n . 'mrn ' . hinNumber($y) . 'Ymrn'; }
function hinFileName(int $n, float $y): string { return 'HIN-' . $n . 'mrn-' . hinNumber($y) . 'Ymrn'; }

/** "HIN 6mrn 0.9Ymrn" (or with dashes) -> [n, Y], or null when it is not a valid name. */
function hinParseName(string $name): ?array {
    if (preg_match('/^HIN[ -](\d{1,2})mrn[ -](\d(?:\.\d{1,2})?)Ymrn$/D', $name, $m) !== 1) return null;
    $n = (int)$m[1]; $y = (float)$m[2];
    return hinRangesOk($n, $y) ? [$n, $y] : null;
}

function hinRangesOk($n, $y): bool {
    return is_int($n) && $n >= HIN_MIN_N && $n <= HIN_MAX_N && (is_int($y) || is_float($y)) && is_finite((float)$y) && $y >= HIN_MIN_Y - 1e-9 && $y <= HIN_MAX_Y + 1e-9;
}

/** The band the owner defined for the speed: 0.1-0.5 slow and stable, 1-1.5 fast, close to 2 aggressive (0.5-1 and 1.5-2 are the stretches between). */
function hinBand(float $y): string { return $y <= 0.5 ? 'lento y estable' : ($y < 1.0 ? 'moderado' : ($y <= 1.5 ? 'rápido' : 'agresivo')); }

/** How far a weight may go: 5 * Y, with a safety ceiling of 7.5 until there is real data. */
function hinClip(float $y): float { return HIN_BASE_CLIP * min($y, HIN_CLIP_CEILING / HIN_BASE_CLIP); }

/** Learning rate of the next step: the base rate decays as 1/sqrt(1 + steps/50) (floor 0.005) and is multiplied by Y. */
function hinLr(int $steps, float $y): float { return max(HIN_LR_FLOOR, HIN_BASE_LR / sqrt(1.0 + $steps / 50.0)) * $y; }

/* ------------------------------------------------------------------ topology ------------------------------------------------------------------ */

/**
 * A planar triangulation with $n nodes, built by inserting each new node into an inner triangle (so it is planar by construction):
 * 3n-6 edges and 2n-5 inner faces (the "regions"). Deterministic. Node coordinates are the new node's place inside its face.
 * @return array{nodes:array,edges:array,regions:array}
 */
function hinTopologyBuild(int $n): array {
    if ($n < HIN_MIN_N || $n > HIN_MAX_N) throw new InvalidArgumentException('hin_nodes_out_of_range');
    $pos = [[200.0, 20.0], [40.0, 260.0], [360.0, 260.0]]; $faces = [[0, 1, 2]]; $edges = [[0, 1], [0, 2], [1, 2]];
    for ($k = 3; $k < $n; $k++) {
        $f = ($k * 5 + 1) % count($faces); [$a, $b, $c] = $faces[$f];
        $pos[$k] = [($pos[$a][0] + $pos[$b][0] + $pos[$c][0]) / 3, ($pos[$a][1] + $pos[$b][1] + $pos[$c][1]) / 3];
        $faces[$f] = [$a, $b, $k]; $faces[] = [$b, $c, $k]; $faces[] = [$c, $a, $k];
        array_push($edges, [$a, $k], [$b, $k], [$c, $k]);
    }
    $nodes = []; foreach ($pos as $i => $p) $nodes[] = ['id' => $i, 'x' => round($p[0], 1), 'y' => round($p[1], 1), 'code' => 'N' . $i, 'label' => 'N' . $i];
    $regions = []; foreach ($faces as $i => $cycle) {
        $regions[] = ['key' => 'R' . ($i + 1), 'cycle' => $cycle, 'cx' => round(array_sum(array_map(fn($v) => $pos[$v][0], $cycle)) / count($cycle), 1), 'cy' => round(array_sum(array_map(fn($v) => $pos[$v][1], $cycle)) / count($cycle), 1)];
    }
    return ['nodes' => $nodes, 'edges' => $edges, 'regions' => $regions];
}

/** Adds each region's boundary edges with their share of the perimeter (so the integral is the mean along the boundary). Throws on a degenerate shape. */
function hinPrepare(array $topo): array {
    $pos = []; foreach ($topo['nodes'] as $nd) $pos[$nd['id']] = [(float)$nd['x'], (float)$nd['y']];
    foreach ($topo['regions'] as &$r) {
        $r['edges'] = []; $c = $r['cycle'];
        for ($i = 0, $m = count($c); $i < $m; $i++) { [$a, $b] = [$c[$i], $c[($i + 1) % $m]]; $r['edges'][] = [$a, $b, hypot($pos[$a][0] - $pos[$b][0], $pos[$a][1] - $pos[$b][1])]; }
        $per = array_sum(array_column($r['edges'], 2)); if ($per <= 0) throw new RuntimeException('hin_degenerate_region');
        foreach ($r['edges'] as &$e) $e[2] /= $per; unset($e);
    } unset($r);
    return $topo;
}

/* ------------------------------------------------------------------ input schema ------------------------------------------------------------------ */

/** What the platform can measure, in the order the nodes take it. Anything beyond is a free input (0) until a profile supplies it. */
const HIN_PLATFORM_INPUTS = [
    ['key' => 'errores', 'label' => 'Errores', 'kind' => 'ln01', 'cap' => 50],
    ['key' => 'latencia_ms', 'label' => 'Latencia', 'kind' => 'div', 'cap' => 5000],
    ['key' => 'acciones', 'label' => 'Editor', 'kind' => 'ln01', 'cap' => 2000],
    ['key' => 'ejecuciones', 'label' => 'Ejecuciones', 'kind' => 'ln01', 'cap' => 50],
    ['key' => 'minutos_desde_deploy', 'label' => 'Despliegue', 'kind' => 'recency', 'cap' => 60],
    ['key' => 'periodo_activo', 'label' => 'Periodo', 'kind' => 'bool', 'cap' => 1],
    ['key' => 'pushes_24h', 'label' => 'Repo', 'kind' => 'ln01', 'cap' => 20],
    ['key' => 'periodo_dias', 'label' => 'Duración', 'kind' => 'div', 'cap' => 60],
];

/** The n-1 input nodes (the last node is the "Cierre" readout, whose input is always 0). */
function hinInputsFor(int $n): array {
    $out = [];
    for ($i = 0; $i < $n - 1; $i++) $out[] = HIN_PLATFORM_INPUTS[$i] ?? ['key' => null, 'label' => 'Libre', 'kind' => 'free', 'cap' => 1];
    return $out;
}

function hinClamp01(float $v): float { return is_finite($v) ? max(0.0, min(1.0, $v)) : 0.0; }

/** Raw values -> one number in [0,1] per node (the last one is 0). Every value is clamped whatever the caller sent. */
function hinFeatures(array $inputs, array $raw): array {
    $x = [];
    foreach ($inputs as $in) {
        $v = $in['key'] !== null && isset($raw[$in['key']]) && is_numeric($raw[$in['key']]) ? (float)$raw[$in['key']] : null;
        $x[] = $v === null ? 0.0 : match ($in['kind']) {
            'ln01' => hinClamp01(log(1 + max(0.0, $v)) / log(1 + $in['cap'])),
            'div' => hinClamp01($v / $in['cap']),
            'bool' => $v != 0 ? 1.0 : 0.0,
            'recency' => hinClamp01(exp(-max(0.0, $v) / $in['cap'])),
            default => 0.0,
        };
    }
    $x[] = 0.0;
    return $x;
}

/* ------------------------------------------------------------------ the maths ------------------------------------------------------------------ */

function hinSigmoid(float $z): float { return $z >= 0 ? 1.0 / (1.0 + exp(-$z)) : exp($z) / (1.0 + exp($z)); }

function hinDefaultState(int $n, int $regions): array {
    return ['w' => array_fill(0, $n, 1.0), 'v' => array_fill(0, $regions, 0.1), 'b' => 0.0, 'steps' => 0, 'clean' => 0, 'dropped' => 0, 'loss_ema' => null];
}

/** @return array{z:float[],s:float[],logit:float,p:float} */
function hinForward(array $st, array $x, array $topo): array {
    $z = []; $s = []; $logit = (float)$st['b'];
    foreach ($topo['regions'] as $k => $r) {
        $zk = 0.0; foreach ($r['edges'] as [$a, $b, $L]) $zk += 0.5 * ($st['w'][$a] * $x[$a] + $st['w'][$b] * $x[$b]) * $L;
        $z[$k] = $zk; $s[$k] = tanh($zk); $logit += $st['v'][$k] * $s[$k];
    }
    return ['z' => $z, 's' => $s, 'logit' => $logit, 'p' => hinSigmoid($logit)];
}

/** One SGD step on (x, y in {0,1}); the rate is lr(steps) * Y and every parameter stays inside +-clip(Y). Returns the sample's cross-entropy loss. */
function hinStep(array &$st, array $x, float $y, array $topo, float $speed): float {
    $f = hinForward($st, $x, $topo); $dz0 = $f['p'] - $y; $lr = hinLr((int)$st['steps'], $speed); $clipTo = hinClip($speed);
    $dw = array_fill(0, count($st['w']), 0.0); $dv = [];
    foreach ($topo['regions'] as $k => $r) {
        $dv[$k] = $dz0 * $f['s'][$k]; $dzk = $dz0 * $st['v'][$k] * (1 - $f['s'][$k] ** 2);
        foreach ($r['edges'] as [$a, $b, $L]) { $dw[$a] += $dzk * 0.5 * $x[$a] * $L; $dw[$b] += $dzk * 0.5 * $x[$b] * $L; }
    }
    $clip = fn($v) => max(-$clipTo, min($clipTo, $v));
    foreach ($dw as $i => $g) $st['w'][$i] = $clip($st['w'][$i] - $lr * $g);
    foreach ($dv as $k => $g) $st['v'][$k] = $clip($st['v'][$k] - $lr * $g);
    $st['b'] = $clip($st['b'] - $lr * $dz0); $st['steps']++; $y > 0.5 ? $st['clean']++ : $st['dropped']++;
    $pp = min(1 - 1e-9, max(1e-9, $f['p'])); $loss = -($y * log($pp) + (1 - $y) * log(1 - $pp));
    $st['loss_ema'] = $st['loss_ema'] === null ? $loss : 0.95 * $st['loss_ema'] + 0.05 * $loss;
    return $loss;
}

/* ------------------------------------------------------------------ package ------------------------------------------------------------------ */

/** A network package: plain data, unsigned (signing with the owner's ML-DSA-87 key comes later). */
function hinPackage(int $n, float $y, ?array $state = null, array $training = []): array {
    $topo = hinTopologyBuild($n); $inputs = hinInputsFor($n);
    foreach ($inputs as $i => $in) $topo['nodes'][$i]['label'] = $in['label'];
    $topo['nodes'][$n - 1]['label'] = 'Cierre';
    $F = count($topo['regions']); $state = $state ?? hinDefaultState($n, $F);
    $y = round($y, 2);
    return ['format' => 'hin-1', 'name' => hinName($n, $y), 'file' => hinFileName($n, $y), 'mrn' => $n, 'Ymrn' => $y, 'band' => hinBand($y),
        'capacity' => ['learns' => $y, 'expresses' => hinClip($y), 'nodes' => $n, 'edges' => count($topo['edges']), 'regions' => $F, 'params_total' => $n + $F + 1, 'params_used' => $n - 1 + $F + 1],
        'topology' => $topo, 'inputs' => $inputs,
        'params' => ['w' => array_map(fn($v) => round($v, 6), $state['w']), 'v' => array_map(fn($v) => round($v, 6), $state['v']), 'b' => round($state['b'], 6)],
        'training' => $training + ['steps' => (int)$state['steps']], 'signature' => null];
}

/** Checks a package that came from anywhere (a file, a purchase). Returns null when it is sound, or the reason it is refused. Never executes anything. */
function hinValidate($p): ?string {
    if (!is_array($p) || ($p['format'] ?? null) !== 'hin-1') return 'formato desconocido';
    $n = $p['mrn'] ?? null; $y = $p['Ymrn'] ?? null;
    if (!hinRangesOk($n, $y)) return 'mrn debe ser un entero de ' . HIN_MIN_N . ' a ' . HIN_MAX_N . ' e Ymrn un número de ' . HIN_MIN_Y . ' a ' . HIN_MAX_Y;
    if (!is_string($p['name'] ?? null) || $p['name'] !== hinName($n, (float)$y) || hinParseName($p['name']) === null) return 'el nombre no coincide con el contenido';
    $t = $p['topology'] ?? null;
    if (!is_array($t) || !is_array($t['nodes'] ?? null) || !is_array($t['edges'] ?? null) || !is_array($t['regions'] ?? null)) return 'topología incompleta';
    if (count($t['nodes']) !== $n) return 'el número de nodos no coincide con mrn';
    foreach (array_values($t['nodes']) as $i => $nd) if (!is_array($nd) || ($nd['id'] ?? null) !== $i || !is_numeric($nd['x'] ?? null) || !is_numeric($nd['y'] ?? null)) return 'nodos mal formados';
    $E = count($t['edges']); if ($E < $n - 1 || $E > 3 * $n - 6) return 'un grafo plano de ' . $n . ' nodos no puede tener ' . $E . ' aristas';
    $set = [];
    foreach ($t['edges'] as $e) {
        if (!is_array($e) || count($e) !== 2 || !is_int($e[0]) || !is_int($e[1]) || $e[0] === $e[1] || $e[0] < 0 || $e[1] < 0 || $e[0] >= $n || $e[1] >= $n) return 'arista no válida';
        $k = min($e) . '-' . max($e); if (isset($set[$k])) return 'arista repetida'; $set[$k] = 0;
    }
    $F = count($t['regions']); if ($n - $E + ($F + 1) !== 2) return 'no cumple la fórmula de Euler (V - E + F = 2)';
    foreach ($t['regions'] as $r) {
        $c = $r['cycle'] ?? null; if (!is_array($c) || count($c) < 3 || count(array_unique($c)) !== count($c)) return 'región sin ciclo válido';
        for ($i = 0, $m = count($c); $i < $m; $i++) {
            if (!is_int($c[$i]) || !is_int($c[($i + 1) % $m])) return 'región sin ciclo válido';
            $k = min($c[$i], $c[($i + 1) % $m]) . '-' . max($c[$i], $c[($i + 1) % $m]); if (!isset($set[$k])) return 'una región usa una arista que no existe'; $set[$k]++;
        }
    }
    foreach ($set as $uses) if ($uses < 1 || $uses > 2) return 'cada arista debe pertenecer a una o dos regiones';
    $par = $p['params'] ?? null; $clip = hinClip((float)$y) + 1e-6;
    if (!is_array($par) || !is_array($par['w'] ?? null) || count($par['w']) !== $n || !is_array($par['v'] ?? null) || count($par['v']) !== $F) return 'parámetros con tamaño incorrecto';
    foreach (array_merge($par['w'], $par['v'], [$par['b'] ?? null]) as $x) if ((!is_int($x) && !is_float($x)) || !is_finite((float)$x) || abs($x) > $clip) return 'un parámetro sale del rango de expresión (±' . hinNumber(hinClip((float)$y)) . ')';
    if (!is_array($p['inputs'] ?? null) || count($p['inputs']) !== $n - 1) return 'el esquema de entradas debe tener mrn - 1 entradas';
    return null;
}
