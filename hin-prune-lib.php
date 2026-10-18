<?php
declare(strict_types=1);

/**
 * Real second-order pruning for HIN networks: Optimal Brain Damage (LeCun, Denker & Solla 1990) and
 * Optimal Brain Surgeon (Hassibi, Stork & Wolff 1993). Both rank/remove PARAMETERS (not just weights --
 * w, v and b are all candidates) by how little removing them would raise the loss, using the Hessian of
 * the loss with respect to the flattened parameter vector theta = [w(0..n-1), v(0..regions-1), b].
 *
 * The Hessian is the standard Gauss-Newton / Fisher approximation used by both the OBD and OBS papers for
 * this exact loss (sigmoid output + cross-entropy): for each sample, contribute p*(1-p) * g g^T, where
 * g = d(logit)/d(theta) (the same per-edge accumulation hinStep() already does for the loss gradient,
 * reused here for the OUTPUT gradient instead). This is not a hand-wave: the network is small enough
 * (<=35 parameters at mrn=13) that an exact, explicitly-inverted Hessian is cheap, so neither technique
 * needs a diagonal-only shortcut beyond what OBD itself specifies.
 *
 *   OBD: saliency_q = 0.5 * H_qq * theta_q^2            (diagonal only), prune the lowest-saliency batch.
 *   OBS: saliency_q = theta_q^2 / (2 * [H^-1]_qq)        (full inverse Hessian), remove the single lowest
 *        each round, then apply the OBS compensation delta = -(theta_q/[H^-1]_qq) * H^-1[:,q] to every
 *        surviving parameter, and recompute H on the new weights before the next round -- this is the
 *        real greedy OBS loop, not an approximation of it.
 */
require_once __DIR__ . '/hin-lib.php';

const HIN_PRUNE_RIDGE = 1e-3;     // Tikhonov regularization so H stays invertible with a small dataset.
const HIN_PRUNE_MAX_STEPS = 4000;
const HIN_PRUNE_MAX_SPARSITY = 0.85;

/** A small, deterministic, genuinely learnable synthetic dataset (same mrn -> same data every call, so
 *  repeated requests for the same network are comparable). Not real platform telemetry: this builder is a
 *  demo/preview tool, not a training pipeline, so there is no live labeled dataset to train on. */
function hinDemoDataset(int $mrn, int $size = 48): array {
    $seed = 1000003 * $mrn + 7;
    mt_srand($seed);
    $data = [];
    for ($i = 0; $i < $size; $i++) {
        $x = [];
        for ($j = 0; $j < $mrn; $j++) $x[] = mt_rand(0, 1000) / 1000.0;
        $mean = array_sum($x) / $mrn;
        $y = $mean > 0.5 ? 1.0 : 0.0;
        $data[] = [$x, $y];
    }
    mt_srand(); // never leave the global PRNG seeded for anything else running in this request.
    return $data;
}

function hinFlattenState(array $state): array { return array_merge($state['w'], $state['v'], [(float)$state['b']]); }

function hinUnflattenState(array $theta, int $n, int $regions, array $meta = []): array {
    return [
        'w' => array_slice($theta, 0, $n),
        'v' => array_slice($theta, $n, $regions),
        'b' => $theta[$n + $regions],
        'steps' => $meta['steps'] ?? 0, 'clean' => $meta['clean'] ?? 0, 'dropped' => $meta['dropped'] ?? 0,
        'loss_ema' => $meta['loss_ema'] ?? null,
    ];
}

function hinParamLabel(int $idx, int $n, int $regions): string {
    if ($idx < $n) return 'w[' . $idx . ']';
    if ($idx < $n + $regions) return 'v[' . ($idx - $n) . ']';
    return 'b';
}

/** Mean cross-entropy loss over the dataset, for reporting before/after. */
function hinMeanLoss(array $state, array $topo, array $dataset): float {
    $sum = 0.0;
    foreach ($dataset as [$x, $y]) {
        $p = hinForward($state, $x, $topo)['p'];
        $pp = min(1 - 1e-9, max(1e-9, $p));
        $sum += -($y * log($pp) + (1 - $y) * log(1 - $pp));
    }
    return $sum / max(1, count($dataset));
}

/** Runs real SGD steps (hinStep(), hin-lib.php) over the dataset, cycling it. Mutates nothing by reference
 *  from the caller's view -- takes and returns plain state arrays, like the rest of this codebase. */
function hinTrainState(array $state, array $topo, array $dataset, int $steps, float $speed): array {
    $m = count($dataset);
    if ($m === 0) return $state;
    for ($i = 0; $i < $steps; $i++) {
        [$x, $y] = $dataset[$i % $m];
        hinStep($state, $x, $y, $topo, $speed);
    }
    return $state;
}

/** g = d(logit)/d(theta) for one sample (NOT d(loss)/d(theta) -- that's g times the loss-side scalar,
 *  applied by the caller). Reuses hinForward()'s s[]/z[] and the exact same edge accumulation hinStep()
 *  uses for its own gradient, just without the (p-y) loss factor. */
function hinSampleOutputGrad(array $state, array $x, array $topo): array {
    $n = count($state['w']);
    $f = hinForward($state, $x, $topo);
    $gw = array_fill(0, $n, 0.0);
    $gv = [];
    foreach ($topo['regions'] as $k => $r) {
        $dsdz = 1 - $f['s'][$k] ** 2;
        $gv[$k] = $f['s'][$k];
        foreach ($r['edges'] as [$a, $b, $L]) {
            $gw[$a] += $state['v'][$k] * $dsdz * 0.5 * $x[$a] * $L;
            $gw[$b] += $state['v'][$k] * $dsdz * 0.5 * $x[$b] * $L;
        }
    }
    return ['g' => array_merge($gw, $gv, [1.0]), 'p' => $f['p']];
}

/** Gauss-Newton/Fisher Hessian approximation of the mean loss w.r.t. theta: H = mean_i p_i(1-p_i) g_i g_i^T. */
function hinGaussNewtonHessian(array $state, array $topo, array $dataset): array {
    $P = count(hinFlattenState($state));
    $H = array_fill(0, $P, null);
    for ($i = 0; $i < $P; $i++) $H[$i] = array_fill(0, $P, 0.0);
    $m = max(1, count($dataset));
    foreach ($dataset as [$x, $y]) {
        $sg = hinSampleOutputGrad($state, $x, $topo);
        $g = $sg['g'];
        $w = max(1e-6, $sg['p'] * (1 - $sg['p']));
        for ($i = 0; $i < $P; $i++) {
            if ($g[$i] === 0.0) continue;
            $wi = $w * $g[$i];
            for ($j = $i; $j < $P; $j++) {
                if ($g[$j] === 0.0) continue;
                $v = $wi * $g[$j] / $m;
                $H[$i][$j] += $v;
                if ($j !== $i) $H[$j][$i] += $v;
            }
        }
    }
    return $H;
}

/** Gauss-Jordan inverse of a square matrix with partial pivoting. Throws on a singular matrix (the
 *  caller always adds a ridge term first, so this should only fire on a genuinely degenerate dataset). */
function hinMatInvert(array $M): array {
    $n = count($M);
    $A = $M;
    $I = [];
    for ($i = 0; $i < $n; $i++) { $I[$i] = array_fill(0, $n, 0.0); $I[$i][$i] = 1.0; }
    for ($col = 0; $col < $n; $col++) {
        $piv = $col;
        $max = abs($A[$col][$col]);
        for ($r = $col + 1; $r < $n; $r++) if (abs($A[$r][$col]) > $max) { $max = abs($A[$r][$col]); $piv = $r; }
        if ($max < 1e-12) throw new RuntimeException('hin_prune_singular_hessian');
        if ($piv !== $col) { [$A[$col], $A[$piv]] = [$A[$piv], $A[$col]]; [$I[$col], $I[$piv]] = [$I[$piv], $I[$col]]; }
        $d = $A[$col][$col];
        for ($j = 0; $j < $n; $j++) { $A[$col][$j] /= $d; $I[$col][$j] /= $d; }
        for ($r = 0; $r < $n; $r++) {
            if ($r === $col) continue;
            $f = $A[$r][$col];
            if ($f === 0.0) continue;
            for ($j = 0; $j < $n; $j++) { $A[$r][$j] -= $f * $A[$col][$j]; $I[$r][$j] -= $f * $I[$col][$j]; }
        }
    }
    return $I;
}

function hinRidge(array $H, float $ridge): array {
    $n = count($H);
    for ($i = 0; $i < $n; $i++) $H[$i][$i] += $ridge;
    return $H;
}

/**
 * Optimal Brain Damage: one batch removal, diagonal Hessian only.
 * @return array{state: array, removed: int[], removedLabels: string[], saliency: float[]}
 */
function hinObdPrune(array $state, array $topo, array $dataset, int $removeCount): array {
    $n = count($state['w']);
    $regions = count($topo['regions']);
    $theta = hinFlattenState($state);
    $P = count($theta);
    $removeCount = max(0, min($removeCount, $P - 1));

    $H = hinRidge(hinGaussNewtonHessian($state, $topo, $dataset), HIN_PRUNE_RIDGE);
    $saliency = [];
    for ($i = 0; $i < $P; $i++) $saliency[$i] = 0.5 * $H[$i][$i] * $theta[$i] ** 2;
    $order = array_keys($saliency);
    usort($order, fn($a, $b) => $saliency[$a] <=> $saliency[$b]);

    $removed = array_slice($order, 0, $removeCount);
    foreach ($removed as $idx) $theta[$idx] = 0.0;

    return [
        'state' => hinUnflattenState($theta, $n, $regions, $state),
        'removed' => $removed,
        'removedLabels' => array_map(fn($i) => hinParamLabel($i, $n, $regions), $removed),
        'saliency' => $saliency,
    ];
}

/**
 * Optimal Brain Surgeon: greedy, one parameter at a time, with the exact OBS compensation update and a
 * fresh Hessian each round (so later rounds see the true current weights, not a stale linearization).
 * @return array{state: array, removed: int[], removedLabels: string[]}
 */
function hinObsPrune(array $state, array $topo, array $dataset, int $removeCount): array {
    $n = count($state['w']);
    $regions = count($topo['regions']);
    $theta = hinFlattenState($state);
    $P = count($theta);
    $removeCount = max(0, min($removeCount, $P - 1));

    $alive = array_fill(0, $P, true);
    $removed = [];
    for ($round = 0; $round < $removeCount; $round++) {
        $curState = hinUnflattenState($theta, $n, $regions, $state);
        $H = hinRidge(hinGaussNewtonHessian($curState, $topo, $dataset), HIN_PRUNE_RIDGE);
        $Hinv = hinMatInvert($H);

        $bestQ = null;
        $bestSal = INF;
        for ($q = 0; $q < $P; $q++) {
            if (!$alive[$q]) continue;
            $hqq = $Hinv[$q][$q];
            if ($hqq < 1e-9) continue;
            $sal = ($theta[$q] ** 2) / (2 * $hqq);
            if ($sal < $bestSal) { $bestSal = $sal; $bestQ = $q; }
        }
        if ($bestQ === null) break;

        $hqq = $Hinv[$bestQ][$bestQ];
        $factor = $theta[$bestQ] / $hqq;
        for ($i = 0; $i < $P; $i++) {
            if (!$alive[$i] || $i === $bestQ) continue;
            $theta[$i] -= $factor * $Hinv[$i][$bestQ];
        }
        $theta[$bestQ] = 0.0;
        $alive[$bestQ] = false;
        $removed[] = $bestQ;
    }

    return [
        'state' => hinUnflattenState($theta, $n, $regions, $state),
        'removed' => $removed,
        'removedLabels' => array_map(fn($i) => hinParamLabel($i, $n, $regions), $removed),
    ];
}

/**
 * Full pipeline used by the API: train on the demo dataset, then prune with the chosen technique (or
 * none), reporting loss before training, after training and after pruning, and the achieved sparsity.
 */
function hinTrainAndPrune(int $mrn, float $y, int $steps, string $technique, float $sparsity): array {
    if (!hinRangesOk($mrn, $y)) throw new InvalidArgumentException('hin_out_of_range');
    $steps = max(0, min(HIN_PRUNE_MAX_STEPS, $steps));
    $sparsity = max(0.0, min(HIN_PRUNE_MAX_SPARSITY, $sparsity));
    if (!in_array($technique, ['none', 'obd', 'obs'], true)) throw new InvalidArgumentException('hin_prune_technique_invalid');

    $topo = hinPrepare(hinTopologyBuild($mrn));
    $regions = count($topo['regions']);
    $dataset = hinDemoDataset($mrn);
    $state = hinDefaultState($mrn, $regions);

    $lossBefore = hinMeanLoss($state, $topo, $dataset);
    $state = hinTrainState($state, $topo, $dataset, $steps, $y);
    $lossTrained = hinMeanLoss($state, $topo, $dataset);

    $paramCount = $mrn + $regions + 1;
    $removeCount = (int)round($sparsity * $paramCount);

    $removed = [];
    $removedLabels = [];
    if ($technique === 'obd' && $removeCount > 0) {
        $r = hinObdPrune($state, $topo, $dataset, $removeCount);
        $state = $r['state']; $removed = $r['removed']; $removedLabels = $r['removedLabels'];
    } elseif ($technique === 'obs' && $removeCount > 0) {
        $r = hinObsPrune($state, $topo, $dataset, $removeCount);
        $state = $r['state']; $removed = $r['removed']; $removedLabels = $r['removedLabels'];
    }
    $lossPruned = hinMeanLoss($state, $topo, $dataset);

    return [
        'mrn' => $mrn, 'Ymrn' => $y, 'regions' => $regions, 'paramCount' => $paramCount,
        'technique' => $technique, 'steps' => $steps,
        'lossBefore' => $lossBefore, 'lossTrained' => $lossTrained, 'lossPruned' => $lossPruned,
        'removedCount' => count($removed), 'removedLabels' => $removedLabels,
        'sparsity' => $paramCount > 0 ? count($removed) / $paramCount : 0.0,
        'state' => $state,
    ];
}
