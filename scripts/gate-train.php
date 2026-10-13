<?php
// Entrena la red neuronal de la puerta (desde cero, solo PHP).
//   php scripts/gate-train.php --synthetic [--arch=swiglu|gelu|relu] [--hidden=8] [--n=4000] [--epochs=200] [--out=config/abuse-gate-model.json]
//   php scripts/gate-train.php --from-log [--days=30]      (usa decisiones reales del registro; exige datos suficientes)
// --synthetic enseña a la red la forma de las reglas actuales (destilación): sirve para arrancar en modo sombra, no aporta información nueva.
if (PHP_SAPI !== 'cli') { http_response_code(404); exit; }
require __DIR__ . '/../security.php';
require __DIR__ . '/../abuse-gate-nn.php';
$o = []; foreach (array_slice($argv, 1) as $a) { if (preg_match('/^--([a-z-]+)(?:=(.*))?$/', $a, $m)) $o[$m[1]] = $m[2] ?? '1'; }
$arch = $o['arch'] ?? 'swiglu'; if (!in_array($arch, NN_ARCHS, true)) { fwrite(STDERR, "arch invalida\n"); exit(2); }
$hidden = max(1, min(64, (int)($o['hidden'] ?? 8))); $epochs = max(1, min(2000, (int)($o['epochs'] ?? 200)));
$out = $o['out'] ?? (__DIR__ . '/../config/abuse-gate-model.json');
if (isset($o['from-log'])) {
    $samples = [];
    foreach (gateRecentDecisions(1000, (int)($o['days'] ?? 30) * 86400) as $r) {
        foreach ((array)($r['reasons'] ?? []) as $x) if (($x['id'] ?? '') === 'neural_score' && isset($x['value']['x']) && count($x['value']['x']) === NN_FEATURES)
            $samples[] = ['x' => array_map('floatval', $x['value']['x']), 'y' => $r['action'] === 'block' ? 1.0 : ($r['action'] === 'challenge' ? 0.5 : 0.0)];
    }
    $pos = count(array_filter($samples, fn($s) => $s['y'] > 0));
    if (count($samples) < 200 || $pos < 20) { fwrite(STDERR, "Datos insuficientes en el registro (" . count($samples) . " muestras, $pos marcadas; se piden >= 200 y >= 20). Sigue en observe o usa --synthetic.\n"); exit(1); }
} else {
    $samples = nnSyntheticSamples((int)($o['n'] ?? 4000));
}
$res = nnTrain($samples, $arch, $hidden, $epochs);
if (!nnSaveModel($res['model'], $out)) { fwrite(STDERR, "modelo invalido, no se guarda\n"); exit(1); }
printf("Modelo %s (%d ocultas) entrenado con %d muestras, perdida %.4f -> %s\n", $arch, $hidden, count($samples), $res['loss'], $out);
