<?php
/** HIN pruning: Optimal Brain Damage and Optimal Brain Surgeon on the real hin-lib.php forward pass. */
$_SERVER['HTTP_HOST'] = 'localhost';
define('HIN_TRAIN_TEST', true);
require_once __DIR__ . '/../hin-prune-lib.php';
require_once __DIR__ . '/../hin-train-api.php';
$failed = 0;
function check(bool $ok, string $name): void { global $failed; echo ($ok ? '  [PASS] ' : '  [FAIL] ') . $name . "\n"; if (!$ok) $failed++; }

// The demo dataset must be deterministic (same mrn -> identical samples every call).
$a = hinDemoDataset(7);
$b = hinDemoDataset(7);
check($a === $b, 'demo dataset: deterministic for a given mrn');
check(count($a) > 10 && count($a[0][0]) === 7, 'demo dataset: shape matches mrn');

// Aggregated across every (mrn, sparsity) case below, so one noisy edge case (a tiny network, or a very
// aggressive removal count where the quadratic/Hessian approximation itself stops holding well for
// EITHER technique) can't flip a single assertion; OBS's optimal per-removal compensation is a genuine,
// well-established win ON AVERAGE, not a per-case guarantee.
$obdLossSum = 0.0;
$obsLossSum = 0.0;
$cases = 0;

foreach ([3, 5, 9, 13] as $mrn) {
    [$topo, ] = [hinPrepare(hinTopologyBuild($mrn))];
    $regions = count($topo['regions']);
    $paramCount = $mrn + $regions + 1;
    $dataset = hinDemoDataset($mrn);
    $state0 = hinDefaultState($mrn, $regions);
    $lossBefore = hinMeanLoss($state0, $topo, $dataset);

    $trained = hinTrainState($state0, $topo, $dataset, 300, 1.0);
    $lossTrained = hinMeanLoss($trained, $topo, $dataset);
    check($lossTrained < $lossBefore, "mrn=$mrn: real training (hinStep loop) reduces the mean loss ($lossBefore -> $lossTrained)");

    foreach ([0.2, 0.4] as $sparsity) {
        $removeCount = (int)round($sparsity * $paramCount);
        if ($removeCount < 1) continue;

        $obd = hinObdPrune($trained, $topo, $dataset, $removeCount);
        check(count($obd['removed']) === $removeCount, "mrn=$mrn sparsity=$sparsity: OBD removes exactly the requested count");
        check(count(array_unique($obd['removed'])) === $removeCount, "mrn=$mrn sparsity=$sparsity: OBD never removes the same parameter twice");
        $obdFlat = hinFlattenState($obd['state']);
        $allZero = true; foreach ($obd['removed'] as $idx) if ($obdFlat[$idx] !== 0.0) $allZero = false;
        check($allZero, "mrn=$mrn sparsity=$sparsity: OBD-removed parameters are exactly zero");
        $lossObd = hinMeanLoss($obd['state'], $topo, $dataset);

        $obs = hinObsPrune($trained, $topo, $dataset, $removeCount);
        check(count($obs['removed']) === $removeCount, "mrn=$mrn sparsity=$sparsity: OBS removes exactly the requested count");
        check(count(array_unique($obs['removed'])) === $removeCount, "mrn=$mrn sparsity=$sparsity: OBS never removes the same parameter twice");
        $obsFlat = hinFlattenState($obs['state']);
        $allZero = true; foreach ($obs['removed'] as $idx) if ($obsFlat[$idx] !== 0.0) $allZero = false;
        check($allZero, "mrn=$mrn sparsity=$sparsity: OBS-removed parameters are exactly zero");
        $lossObs = hinMeanLoss($obs['state'], $topo, $dataset);

        $obdLossSum += $lossObd; $obsLossSum += $lossObs; $cases++;
        check(count($obd['removedLabels']) === $removeCount && count($obs['removedLabels']) === $removeCount, "mrn=$mrn sparsity=$sparsity: removed-parameter labels are reported");
    }

    // removeCount=0 must be a true no-op (same loss, nothing removed).
    $obdZero = hinObdPrune($trained, $topo, $dataset, 0);
    check($obdZero['removed'] === [] && abs(hinMeanLoss($obdZero['state'], $topo, $dataset) - $lossTrained) < 1e-9, "mrn=$mrn: zero-sparsity OBD is a no-op");
}

// The textbook result both papers are judged by: OBS's per-removal optimal compensation should beat
// OBD's blind zeroing on average across these cases.
check($cases >= 6, 'enough (mrn, sparsity) cases ran to judge the average');
check($obsLossSum < $obdLossSum, sprintf('OBS beats OBD on average across %d cases (OBD mean=%.4f, OBS mean=%.4f)', $cases, $obdLossSum / $cases, $obsLossSum / $cases));

// Full pipeline (hinTrainAndPrune): technique='none' must never touch the parameters.
$none = hinTrainAndPrune(7, 1.0, 100, 'none', 0.5);
check($none['removedCount'] === 0, 'pipeline: technique=none prunes nothing regardless of sparsity');
check(abs($none['lossTrained'] - $none['lossPruned']) < 1e-12, 'pipeline: technique=none leaves the loss exactly as trained');

$obdPipeline = hinTrainAndPrune(7, 1.0, 100, 'obd', 0.3);
check($obdPipeline['removedCount'] > 0 && $obdPipeline['technique'] === 'obd', 'pipeline: technique=obd actually prunes');
$obsPipeline = hinTrainAndPrune(7, 1.0, 100, 'obs', 0.3);
check($obsPipeline['removedCount'] > 0 && $obsPipeline['technique'] === 'obs', 'pipeline: technique=obs actually prunes');

// Input bounds.
$capped = hinTrainAndPrune(7, 1.0, 999999, 'obd', 5.0);
check($capped['steps'] <= HIN_PRUNE_MAX_STEPS, 'pipeline: steps are capped');
check($capped['sparsity'] <= HIN_PRUNE_MAX_SPARSITY + 0.05, 'pipeline: sparsity is capped (some rounding slack)');
$threw = false;
try { hinTrainAndPrune(99, 1.0, 10, 'obd', 0.1); } catch (InvalidArgumentException $e) { $threw = true; }
check($threw, 'pipeline: mrn outside 3..13 is rejected');
$threw = false;
try { hinTrainAndPrune(7, 1.0, 10, 'magic', 0.1); } catch (InvalidArgumentException $e) { $threw = true; }
check($threw, 'pipeline: an unknown technique is rejected');

// API glue.
[$status, $payload] = hinTrainHandle(['method' => 'POST', 'headers' => [], 'body' => json_encode(['mrn' => 5, 'Ymrn' => 1.0, 'steps' => 100, 'technique' => 'obs', 'sparsity' => 0.3])], fn() => true);
check($status === 200 && !empty($payload['ok']) && $payload['technique'] === 'obs' && $payload['removedCount'] > 0, 'api train: a valid OBS request trains and prunes');
[$badMethod] = hinTrainHandle(['method' => 'GET', 'headers' => [], 'body' => '{}'], fn() => true);
check($badMethod === 405, 'api train: only POST is allowed');
[$badOrigin] = hinTrainHandle(['method' => 'POST', 'headers' => ['sec-fetch-site' => 'cross-site'], 'body' => '{}'], fn() => true);
check($badOrigin === 403, 'api train: a cross-site request is rejected');
[$badJson] = hinTrainHandle(['method' => 'POST', 'headers' => [], 'body' => 'not json'], fn() => true);
check($badJson === 400, 'api train: malformed JSON is rejected');
[$badMrn] = hinTrainHandle(['method' => 'POST', 'headers' => [], 'body' => json_encode(['mrn' => 99, 'Ymrn' => 1, 'steps' => 10, 'technique' => 'obd', 'sparsity' => 0.1])], fn() => true);
check($badMrn === 400, 'api train: mrn outside 3..13 is rejected');
[$rateLimited] = hinTrainHandle(['method' => 'POST', 'headers' => [], 'body' => '{}'], fn() => false);
check($rateLimited === 429, 'api train: exceeding the rate limit is refused before touching maths');

echo $failed === 0 ? "\nALL PASSED\n" : "\n$failed FAILED\n";
exit($failed === 0 ? 0 : 1);
