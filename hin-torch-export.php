<?php
declare(strict_types=1);

/**
 * Exports a HIN network for PyTorch: a real torch.nn.Module class definition (the exact two-layer
 * architecture from hin-export-lib.php) plus its weights as plain JSON -- loaded by the user with their
 * own PyTorch install via model.load_state_dict({k: torch.tensor(v) for k, v in weights.items()}).
 *
 * Deliberately NOT a pickled .pt/.pth file: torch.save()'s format is tied to the torch version that wrote
 * it, so a .pt pickled by whatever torch happens to be on this server could fail to load for a user on a
 * different torch version. Plain JSON weights + the .py module source is both "real PyTorch" (the module
 * class is actual nn.Module code, not a reimplementation) and future-proof, and needs no torch installed
 * server-side at all.
 */
require_once __DIR__ . '/hin-export-lib.php';

/** @return array{moduleSource: string, weightsJson: string} */
function hinExportTorch(int $mrn, float $y, array $meta = []): array {
    [$topo, $state] = hinExportPrepare($mrn, $y);
    $lf = hinLinearForm($topo, $state);
    $n = $lf['n'];
    $regions = $lf['regions'];

    $steps = isset($meta['steps']) ? (int)$meta['steps'] : 0;
    $status = hinExportSafeStatus(isset($meta['status']) && is_string($meta['status']) ? $meta['status'] : 'sin entrenar');
    $name = hinName($mrn, $y);

    // nn.Linear's weight is [out_features, in_features] (y = x @ weight.T + bias) -- that is exactly
    // hinLinearForm()'s A matrix [regions, nodes] already, no transpose needed (unlike the tfjs export).
    $weights = [
        'hin_regions.weight' => ['shape' => [$regions, $n], 'data' => $lf['A']],
        'hin_output.weight' => ['shape' => [1, $regions], 'data' => [$lf['v']]],
        'hin_output.bias' => ['shape' => [1], 'data' => [$lf['b']]],
    ];

    $className = 'HIN' . $mrn . 'mrn';
    $source = <<<PY
"""{$name} -- exported HIN mini neural network (Hashcod Codespace, hin-lib.php).
mrn (nodes) = {$mrn}, regions = {$regions}, training steps = {$steps}, status = {$status}

Usage:
    import json, torch
    model = {$className}()
    with open("weights.json") as f:
        weights = json.load(f)
    model.load_state_dict({k: torch.tensor(v["data"], dtype=torch.float32) for k, v in weights.items()})
    model.eval()
    p = model(torch.tensor([[...]], dtype=torch.float32))  # shape (batch, {$n})

This network is UNTRAINED (freshly initialized parameters): w=1.0 per node, v=0.1 per region, b=0.
Re-export after training to ship the trained weights instead.
"""
import torch
import torch.nn as nn


class {$className}(nn.Module):
    """Two-layer form of the HIN forward pass: identical maths to hinForward() in hin-lib.php
    (see hin-export-lib.php for why the region/edge sum reduces exactly to a Linear layer)."""

    def __init__(self):
        super().__init__()
        self.hin_regions = nn.Linear({$n}, {$regions}, bias=False)
        self.hin_output = nn.Linear({$regions}, 1, bias=True)

    def forward(self, x):
        z = torch.tanh(self.hin_regions(x))
        return torch.sigmoid(self.hin_output(z))

PY;

    return ['moduleSource' => $source, 'weightsJson' => (string)json_encode($weights, JSON_UNESCAPED_SLASHES)];
}
