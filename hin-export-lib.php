<?php
declare(strict_types=1);

/**
 * Reduces a HIN network's region/edge forward pass (hin-lib.php) to a plain two-layer dense form, so it
 * maps natively onto any standard ML framework -- TensorFlow.js, PyTorch, ONNX, TensorFlow Lite -- as two
 * ordinary Dense/Linear/Gemm/FULLY_CONNECTED layers instead of a custom op:
 *
 *   z = A @ (w ⊙ x)      Dense/Linear(nodes -> regions), no bias, then tanh
 *   s = tanh(z)
 *   logit = b + v . s     Dense/Linear(regions -> 1), bias = b, then sigmoid
 *   p = sigmoid(logit)
 *
 * This is possible because hinTopologyBuild() only ever subdivides faces into triangles (every region has
 * exactly 3 edges over 3 nodes), so each region's weighted sum over its edges is linear in x and can be
 * folded into one [regions x nodes] matrix A, computed once per export (A also folds in the current node
 * weights w, so re-export after training to carry fresh weights). Every exporter in hin-*-export.php reads
 * this SAME matrix, so hinLinearFormSelfCheck() is what every one of them is really trusting.
 */
require_once __DIR__ . '/hin-lib.php';

/** @return array{A: float[][], v: float[], b: float, n: int, regions: int} */
function hinLinearForm(array $topo, array $state): array {
    $n = count($topo['nodes']);
    $regions = count($topo['regions']);
    $w = $state['w'];
    $A = array_fill(0, $regions, array_fill(0, $n, 0.0));
    foreach ($topo['regions'] as $k => $r) {
        foreach ($r['edges'] as [$a, $b, $L]) {
            $A[$k][$a] += 0.5 * $L * $w[$a];
            $A[$k][$b] += 0.5 * $L * $w[$b];
        }
    }
    return ['A' => $A, 'v' => $state['v'], 'b' => (float)$state['b'], 'n' => $n, 'regions' => $regions];
}

/** Proves A@x -> tanh -> .v -> +b -> sigmoid reproduces hinForward() exactly, for a given input. */
function hinLinearFormSelfCheck(array $topo, array $state, array $x): bool {
    $lf = hinLinearForm($topo, $state);
    $z = [];
    foreach ($lf['A'] as $row) {
        $s = 0.0;
        foreach ($row as $i => $aij) $s += $aij * $x[$i];
        $z[] = $s;
    }
    $logit = $lf['b'];
    foreach ($z as $k => $zk) $logit += $lf['v'][$k] * tanh($zk);
    $p = hinSigmoid($logit);
    $ref = hinForward($state, $x, $topo)['p'];
    return abs($p - $ref) < 1e-9;
}

/** Shared prep: validated mrn/Y -> topology + default (untrained) state, used by every hin-*-export.php. */
function hinExportPrepare(int $mrn, float $y): array {
    if (!hinRangesOk($mrn, $y)) throw new InvalidArgumentException('hin_out_of_range');
    $topo = hinPrepare(hinTopologyBuild($mrn));
    $state = hinDefaultState($mrn, count($topo['regions']));
    return [$topo, $state];
}

function hinExportSafeStatus(string $status): string {
    return in_array($status, ['activo', 'entrenando', 'sin entrenar'], true) ? $status : 'sin entrenar';
}
