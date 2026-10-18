<?php
declare(strict_types=1);

/**
 * Exports a HIN network for PyTorch, two ways:
 *   - hinExportTorchScript(): a real, self-contained TorchScript .pt (scripts/hin_export_torch.py, via
 *     the real `torch` library in /opt/l8-hin-py) -- `torch.jit.load("model.pt")` alone reproduces the
 *     exact module and weights, no separate class definition needed. This is what the "PyTorch" export
 *     button/API now ships.
 *   - hinExportTorch(): a torch.nn.Module class definition (.py, the exact architecture from
 *     hin-export-lib.php) plus its weights as plain JSON, needing no torch installed server-side at all
 *     and no pickle-version concerns -- kept for anyone who wants an inspectable, non-binary artifact.
 */
require_once __DIR__ . '/hin-export-lib.php';

function hinTorchExportPython(): string {
    // requirements-hin-export.txt (torch) installs into its own venv, separate from /opt/l8-py's
    // numpy<2 pin (requirements-streamlit.txt) -- see the Dockerfile for why.
    return is_executable('/opt/l8-hin-py/bin/python') ? '/opt/l8-hin-py/bin/python' : 'python3';
}

/** @return string raw .pt (TorchScript) bytes */
function hinExportTorchScript(int $mrn, float $y): string {
    [$topo, $state] = hinExportPrepare($mrn, $y);
    $lf = hinLinearForm($topo, $state);

    $req = (string)json_encode(['n' => $lf['n'], 'regions' => $lf['regions'], 'A' => $lf['A'], 'v' => $lf['v'], 'b' => $lf['b']], JSON_UNESCAPED_SLASHES);

    $cmd = [hinTorchExportPython(), __DIR__ . '/scripts/hin_export_torch.py'];
    $proc = @proc_open($cmd, [0 => ['pipe', 'r'], 1 => ['pipe', 'w'], 2 => ['pipe', 'w']], $pipes, __DIR__);
    if (!is_resource($proc)) throw new RuntimeException('hin_torch_spawn_failed');
    fwrite($pipes[0], $req);
    fclose($pipes[0]);
    $out = (string)stream_get_contents($pipes[1]);
    stream_get_contents($pipes[2]);
    fclose($pipes[1]);
    fclose($pipes[2]);
    @proc_close($proc);

    $result = json_decode(trim($out), true);
    if (!is_array($result) || empty($result['ok']) || !is_string($result['pt_b64'] ?? null)) {
        throw new RuntimeException('hin_torch_export_failed');
    }
    $bytes = base64_decode($result['pt_b64'], true);
    if (!is_string($bytes) || $bytes === '') throw new RuntimeException('hin_torch_decode_failed');
    return $bytes;
}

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
