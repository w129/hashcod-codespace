<?php
/**
 * Small neural network for the entry gate (pure PHP, no dependencies): a feed-forward net over the per-IP counters with a ReLU, GELU or SwiGLU
 * hidden layer, producing p(abuse) in [0,1]. Inference is a few hundred flops (negligible next to a cache read); training is offline
 * (scripts/gate-train.php).
 *
 * Safety design: the net is a *signal*, never the decision. In the rules file it runs in "shadow" mode (computed and logged, 0 points) until a
 * person turns it on, and even then it can only ADD up to max_points (default 30 < the block threshold), so it cannot block an IP by itself and
 * cannot lower a score. A missing or invalid model file means no signal at all (fail-open).
 */
require_once __DIR__ . '/abuse-gate.php';

const NN_FEATURES = 10;
const NN_ARCHS = ['relu', 'gelu', 'swiglu'];

function nnSigmoid(float $z): float { return $z >= 0 ? 1.0 / (1.0 + exp(-$z)) : exp($z) / (1.0 + exp($z)); }
function nnRelu(float $a): float { return $a > 0 ? $a : 0.0; }
function nnGelu(float $a): float { return 0.5 * $a * (1.0 + tanh(0.7978845608028654 * ($a + 0.044715 * $a * $a * $a))); }
function nnSwish(float $a): float { return $a * nnSigmoid($a); }

/** Feature vector (all in ~[0,1]) from raw counts: log-scaled volumes, API share, honeypot flag, probed paths, distinct browsers. */
function nnFeatures(array $c): array {
    $ln = fn($v, $cap) => min(1.0, log(1 + max(0.0, (float)$v)) / log(1 + $cap));
    $api = (float)($c['api'] ?? 0); $page = (float)($c['page'] ?? 0);
    return [
        $ln($c['hit'] ?? 0, 1500), $ln($api, 3000), $ln($page, 3000), $api / ($api + $page + 1.0),
        $ln($c['notfound'] ?? 0, 60), $ln($c['rate_limited'] ?? 0, 20), $ln($c['entry_fail'] ?? 0, 20),
        min(1.0, (float)($c['honeypot'] ?? 0)), min(1.0, (float)($c['paths'] ?? 0) / 30.0), min(1.0, (float)($c['uas'] ?? 0) / 10.0),
    ];
}

/** Raw counts for one visitor hash from the gate's own counters (same windows the rules use). */
function nnCountsFromCache(string $h): array {
    return ['hit' => gateCount('hit', $h, 60), 'api' => gateCount('api', $h, 600), 'page' => gateCount('page', $h, 600), 'notfound' => gateCount('notfound', $h, 600),
        'rate_limited' => gateCount('rate_limited', $h, 600), 'entry_fail' => gateCount('entry_fail', $h, 600), 'honeypot' => gateCount('honeypot', $h, 86400),
        'paths' => gateDistinctPaths($h, 600), 'uas' => gateDistinctUas($h)];
}

function nnValidModel($m): bool {
    if (!is_array($m) || !in_array($m['arch'] ?? '', NN_ARCHS, true) || ($m['in'] ?? 0) !== NN_FEATURES) return false;
    $h = $m['hidden'] ?? 0; if (!is_int($h) || $h < 1 || $h > 64) return false;
    $mat = function ($x, $r, $c) { if (!is_array($x) || count($x) !== $r) return false; foreach ($x as $row) { if (!is_array($row) || count($row) !== $c) return false; foreach ($row as $v) if ((!is_int($v) && !is_float($v)) || !is_finite((float)$v) || abs($v) > 1000) return false; } return true; };
    $vec = fn($x, $n) => $mat([$x ?? null], 1, $n);
    if (!$mat($m['W1'] ?? null, $h, NN_FEATURES) || !$vec($m['b1'] ?? null, $h) || !$vec($m['w3'] ?? null, $h) || !is_numeric($m['b3'] ?? null) || !is_finite((float)$m['b3']) || abs((float)$m['b3']) > 1000) return false;
    if ($m['arch'] === 'swiglu' && (!$mat($m['W2'] ?? null, $h, NN_FEATURES) || !$vec($m['b2'] ?? null, $h))) return false;
    return true;
}

function nnLoadModel(?string $file = null): ?array {
    static $cache = [];
    $file = $file ?? (__DIR__ . '/config/abuse-gate-model.json');
    clearstatcache(true, $file); $mt = @filemtime($file); if ($mt === false) { unset($cache[$file]); return null; }
    $mt .= ':' . (int)@filesize($file);   // seconds-resolution mtime alone would miss a same-second rewrite
    if (isset($cache[$file]) && $cache[$file][0] === $mt) return $cache[$file][1];
    $m = json_decode((string)@file_get_contents($file), true);
    if (!nnValidModel($m)) { error_log('abuse gate nn: invalid model file, ignored'); $m = null; }
    $cache[$file] = [$mt, $m];
    return $m;
}

/** Forward pass: p(abuse) in [0,1]. */
function nnForward(array $m, array $x): float {
    $z = (float)$m['b3'];
    for ($j = 0; $j < $m['hidden']; $j++) {
        $a = $m['b1'][$j]; foreach ($x as $i => $v) $a += $m['W1'][$j][$i] * $v;
        if ($m['arch'] === 'relu') $h = nnRelu($a);
        elseif ($m['arch'] === 'gelu') $h = nnGelu($a);
        else { $g = $m['b2'][$j]; foreach ($x as $i => $v) $g += $m['W2'][$j][$i] * $v; $h = nnSwish($a) * $g; }
        $z += $m['w3'][$j] * $h;
    }
    return nnSigmoid($z);
}

/** Points the net adds to a score: 0 below min_prob, growing linearly up to max_points at p = 1. Never negative. */
function nnPoints(float $p, float $minProb, int $maxPoints): int {
    if ($p <= $minProb || $minProb >= 1.0) return 0;
    return (int)round(max(0, min(1.0, ($p - $minProb) / (1.0 - $minProb))) * max(0, $maxPoints));
}

/* ------------------------------------------------------------ offline training (SGD with analytic gradients) ------------------------------------------------------------ */

function nnInit(string $arch, int $hidden, int $seed = 7): array {
    mt_srand($seed); $r = fn() => (mt_rand() / mt_getrandmax() - 0.5) * 0.6;
    $mat = function ($rows, $cols) use ($r) { $o = []; for ($i = 0; $i < $rows; $i++) { $row = []; for ($j = 0; $j < $cols; $j++) $row[] = $r(); $o[] = $row; } return $o; };
    $m = ['version' => 1, 'arch' => $arch, 'in' => NN_FEATURES, 'hidden' => $hidden, 'W1' => $mat($hidden, NN_FEATURES), 'b1' => array_fill(0, $hidden, 0.0), 'w3' => $mat(1, $hidden)[0], 'b3' => 0.0];
    if ($arch === 'swiglu') { $m['W2'] = $mat($hidden, NN_FEATURES); $m['b2'] = array_fill(0, $hidden, 1.0); }
    return $m;
}

/** One SGD step on (x, y); returns the sample's BCE loss. y may be soft in [0,1]. */
function nnStep(array &$m, array $x, float $y, float $lr): float {
    $H = $m['hidden']; $a = $g = $h = []; $z = (float)$m['b3'];
    for ($j = 0; $j < $H; $j++) {
        $aj = $m['b1'][$j]; foreach ($x as $i => $v) $aj += $m['W1'][$j][$i] * $v; $a[$j] = $aj;
        if ($m['arch'] === 'relu') $h[$j] = nnRelu($aj);
        elseif ($m['arch'] === 'gelu') $h[$j] = nnGelu($aj);
        else { $gj = $m['b2'][$j]; foreach ($x as $i => $v) $gj += $m['W2'][$j][$i] * $v; $g[$j] = $gj; $h[$j] = nnSwish($aj) * $gj; }
        $z += $m['w3'][$j] * $h[$j];
    }
    $p = nnSigmoid($z); $dz = $p - $y;
    for ($j = 0; $j < $H; $j++) {
        $dh = $dz * $m['w3'][$j]; $m['w3'][$j] -= $lr * $dz * $h[$j];
        if ($m['arch'] === 'relu') { $da = $a[$j] > 0 ? $dh : 0.0; }
        elseif ($m['arch'] === 'gelu') { $t = tanh(0.7978845608028654 * ($a[$j] + 0.044715 * $a[$j] ** 3)); $da = $dh * (0.5 * (1 + $t) + 0.5 * $a[$j] * (1 - $t * $t) * 0.7978845608028654 * (1 + 3 * 0.044715 * $a[$j] ** 2)); }
        else { $s = nnSigmoid($a[$j]); $da = $dh * $g[$j] * ($s + $a[$j] * $s * (1 - $s)); $dg = $dh * nnSwish($a[$j]); foreach ($x as $i => $v) $m['W2'][$j][$i] -= $lr * $dg * $v; $m['b2'][$j] -= $lr * $dg; }
        foreach ($x as $i => $v) $m['W1'][$j][$i] -= $lr * $da * $v; $m['b1'][$j] -= $lr * $da;
    }
    $m['b3'] -= $lr * $dz; $pp = min(1 - 1e-9, max(1e-9, $p));
    return -($y * log($pp) + (1 - $y) * log(1 - $pp));
}

/** @param array[] $samples each ['x' => float[NN_FEATURES], 'y' => float] @return array{model:array,loss:float} */
function nnTrain(array $samples, string $arch = 'swiglu', int $hidden = 8, int $epochs = 200, float $lr = 0.05, int $seed = 7): array {
    $m = nnInit($arch, $hidden, $seed); mt_srand($seed + 1); $loss = INF; $n = count($samples);
    for ($e = 0; $e < $epochs; $e++) {
        $order = range(0, $n - 1); shuffle($order); $sum = 0.0;
        foreach ($order as $k) $sum += nnStep($m, $samples[$k]['x'], (float)$samples[$k]['y'], $lr * (1.0 - 0.8 * $e / max(1, $epochs)));
        $loss = $sum / max(1, $n);
    }
    return ['model' => $m, 'loss' => $loss];
}

/** Bootstrap data: random visitors labelled by the CURRENT rules (distillation). It teaches the net the rules' shape, nothing new — retrain on real logs when you have them. */
function nnSyntheticSamples(int $n, ?array $rules = null, int $seed = 11): array {
    $rules = $rules ?? gateRules(); mt_srand($seed); $out = [];
    $u = fn() => mt_rand() / mt_getrandmax();
    for ($i = 0; $i < $n; $i++) {
        $kind = $u();   // mostly ordinary visitors, with floods, scanners and trap hitters mixed in
        $c = ['hit' => 0, 'api' => 0, 'page' => 0, 'notfound' => 0, 'rate_limited' => 0, 'entry_fail' => 0, 'honeypot' => 0, 'paths' => 0, 'uas' => 1 + (int)($u() * 2)];
        if ($kind < 0.55) { $c['page'] = (int)($u() * 80); $c['api'] = (int)($u() * 120); $c['hit'] = (int)($u() * 40); $c['notfound'] = (int)($u() * 4); }
        elseif ($kind < 0.70) { $c['hit'] = (int)($u() * 1800); $c['page'] = (int)($u() * 400); $c['api'] = (int)($c['hit'] * $u()); $c['uas'] = 1 + (int)($u() * 9); }
        elseif ($kind < 0.82) { $c['api'] = (int)(60 + $u() * 2500); $c['hit'] = (int)($c['api'] / 8 + $u() * 200); $c['page'] = (int)($u() * 4); }
        elseif ($kind < 0.93) { $c['notfound'] = (int)($u() * 50); $c['paths'] = (int)($u() * 30); $c['hit'] = (int)($u() * 300); $c['rate_limited'] = (int)($u() * 10); }
        else { $c['honeypot'] = $u() < 0.7 ? 1 : 0; $c['entry_fail'] = (int)($u() * 12); $c['hit'] = (int)($u() * 200); $c['notfound'] = (int)($u() * 20); }
        $score = nnRuleScoreFromCounts($c, $rules);
        $out[] = ['x' => nnFeatures($c), 'y' => max(0.0, min(1.0, $score / max(1, $rules['thresholds']['block'])))];
    }
    return $out;
}

/** What the count/ratio/distinct-path/shared-network rules would add for these raw counts (labelling only; the real evaluator reads the live counters). */
function nnRuleScoreFromCounts(array $c, array $rules): int {
    $score = 0; $ids = [];
    foreach ($rules['rules'] as $r) {
        $pts = 0;
        if ($r['type'] === 'count') $pts = gateTierPoints($r['tiers'], (float)($c[$r['kind']] ?? 0));
        elseif ($r['type'] === 'ratio') { $num = (float)($c[$r['numerator']] ?? 0); $den = (float)($c[$r['denominator']] ?? 0); if ($num >= $r['min_numerator'] && $den <= $num * $r['max_ratio_denominator']) $pts = (int)$r['points']; }
        elseif ($r['type'] === 'distinct_paths') $pts = gateTierPoints($r['tiers'], (float)$c['paths']);
        elseif ($r['type'] === 'shared_network' && !array_intersect($ids, (array)($r['unless'] ?? [])) && $c['uas'] >= ($r['min_user_agents'] ?? 4)) $pts = (int)$r['points'];
        if ($pts !== 0) { $score += $pts; $ids[] = $r['id']; }
    }
    return max(0, $score);
}

function nnSaveModel(array $m, string $file): bool {
    if (!nnValidModel($m)) return false;
    return @file_put_contents($file, json_encode($m, JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES) . "\n", LOCK_EX) !== false;
}
