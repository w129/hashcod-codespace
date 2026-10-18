#!/usr/bin/env python3
"""Builds a real, self-contained TorchScript (.pt) file for a HIN mini neural network (Hashcod Codespace,
hin-lib.php), using the actual `torch` library.

Reads {"n": N, "regions": R, "A": [[..]], "v": [..], "b": float} as JSON on stdin (the reduced two-layer
form from hin-export-lib.php: Linear(N->R, no bias) -> tanh -> Linear(R->1, bias) -> sigmoid) and writes
{"ok": true, "pt_b64": "...", "bytes": N} to stdout.

TorchScript (torch.jit.script + torch.jit.save), not a plain state_dict pickle: the saved .pt is
self-contained -- torch.jit.load("model.pt") alone reproduces the exact module and weights, no separate
class definition needed, and TorchScript's serialization is far more stable across torch versions than
raw pickle.
"""
import base64
import io
import json
import sys

import torch
import torch.nn as nn


class HinNet(nn.Module):
    def __init__(self, n: int, regions: int):
        super().__init__()
        self.hin_regions = nn.Linear(n, regions, bias=False)
        self.hin_output = nn.Linear(regions, 1, bias=True)

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        z = torch.tanh(self.hin_regions(x))
        return torch.sigmoid(self.hin_output(z))


def build_and_save(n, regions, a, v, b):
    model = HinNet(n, regions)
    with torch.no_grad():
        model.hin_regions.weight.copy_(torch.tensor(a, dtype=torch.float32))      # [regions, n], same orientation as nn.Linear.weight
        model.hin_output.weight.copy_(torch.tensor([v], dtype=torch.float32))     # [1, regions]
        model.hin_output.bias.copy_(torch.tensor([b], dtype=torch.float32))       # [1]
    model.eval()
    scripted = torch.jit.script(model)
    buf = io.BytesIO()
    torch.jit.save(scripted, buf)
    return buf.getvalue()


def main():
    try:
        req = json.loads(sys.stdin.read())
        data = build_and_save(req["n"], req["regions"], req["A"], req["v"], req["b"])
        print(json.dumps({"ok": True, "pt_b64": base64.b64encode(data).decode("ascii"), "bytes": len(data)}))
        return 0
    except Exception as e:
        print(json.dumps({"ok": False, "error": type(e).__name__ + ": " + str(e)}))
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
